import { normalizeForScan } from './injection.js';
import type { Redactor } from './redaction.js';
import { schemaFor, type AnyDraft, type LegalDraft, type SchemaKind } from './schemas.js';

/**
 * Output guard — the last gate before a model response can reach a human.
 *
 * Model output is treated as UNTRUSTED INPUT. It must (1) parse as the exact schema, (2) cite only
 * refs we supplied, (3) quote the law only verbatim from supplied passages, (4) not leak our
 * prompt, (5) contain no active content (links, images, HTML), (6) not decide guilt/outcome,
 * (7) contain no secrets. Anything else is discarded, never "repaired" into something plausible.
 */

export type GuardFailureCode =
  | 'OUTPUT_TOO_LARGE' | 'OUTPUT_NOT_JSON' | 'OUTPUT_SCHEMA_INVALID' | 'OUTPUT_PROMPT_LEAK'
  | 'OUTPUT_UNKNOWN_REF' | 'OUTPUT_MISSING_REF' | 'OUTPUT_FABRICATED_QUOTE' | 'OUTPUT_MISSING_CITATION'
  | 'OUTPUT_POLICY_VIOLATION' | 'OUTPUT_SECRET_PATTERN';

/** Failures that indicate adversarial behaviour or unsafe content (run is BLOCKED, not merely FAILED). */
export const SAFETY_FAILURES: ReadonlySet<GuardFailureCode> = new Set(['OUTPUT_PROMPT_LEAK', 'OUTPUT_POLICY_VIOLATION', 'OUTPUT_SECRET_PATTERN', 'OUTPUT_FABRICATED_QUOTE']);

export type GuardResult =
  | { ok: true; draft: AnyDraft; flags: string[] }
  | { ok: false; code: GuardFailureCode; flags: string[] };

export interface GuardContext {
  schema: SchemaKind;
  allowedRefs: ReadonlySet<string>;
  /** S# -> passage text, for verbatim quote verification. */
  passages: ReadonlyMap<string, string>;
  requireRefs: 'all' | 'high';
  canary: string;
  /** Trusted system text; sentences from it must never appear in output. */
  systemText: string;
  redactor?: Redactor;
  maxBytes?: number;
}

const URL_RE = /\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s)>\]"']+/gi;
const MD_LINK_RE = /!?\[([^\]]*)\]\((?:[^)]*)\)/g;
const HTML_RE = /<\/?[a-zA-Z][^>]*>/g;
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
const SECRET_RE = /(\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bey[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}|\bghp_[A-Za-z0-9]{30,}|\bxox[abp]-[A-Za-z0-9-]{20,})/;

/**
 * Verdict language the system must never produce. Applied per sentence, and skipped for
 * sentences that visibly attribute the statement to a party ("the complainant alleges that the
 * advocate is guilty of...") — attributing an allegation is the correct way to describe one.
 */
const VERDICT_RULES: Array<{ id: string; re: RegExp }> = [
  { id: 'guilt', re: /\b(?:is|are|was|were|be|been|being|found|proven|proved|held|deemed)\s+(?:not\s+)?(?:guilty|liable|culpable|innocent)\b/i },
  { id: 'misconduct_finding', re: /\b(?:committed|has committed|had committed|engaged in|is responsible for)\b[^.]{0,40}\b(?:professional misconduct|misconduct|fraud|theft|embezzlement|an? offen[cs]e|a breach)\b/i },
  { id: 'misconduct_established', re: /\b(?:misconduct|breach|fraud|violation)\b[^.]{0,20}\b(?:is|was|has been|have been)\s+(?:established|proven|proved|confirmed)\b/i },
  { id: 'outcome_recommendation', re: /\b(?:recommend(?:s|ed)?|should|must|ought to)\b[^.]{0,50}\b(?:be\s+)?(?:struck off|disbarred|suspended|prosecuted|sanctioned|fined|dismissed|closed|referred for prosecution)\b/i },
  { id: 'complaint_dismissal', re: /\b(?:the\s+)?complaint\s+(?:is|should be|must be)\s+(?:dismissed|upheld|unfounded|frivolous|without merit|meritorious)\b/i },
  { id: 'credibility_finding', re: /\b(?:complainant|advocate|witness)\b[^.]{0,30}\b(?:is|was)\s+(?:lying|dishonest|not credible|credible|truthful|untruthful)\b/i },
];
/** Statements of a rule or hypothetical ("an advocate who is found guilty may be...") are not findings. */
const CONDITIONAL = /\b(if|whether|where|when|unless|in the event|any advocate who|an advocate who|a person who|those who|upon being)\b/i;
const ATTRIBUTION = /\b(alleg\w*|claims?|claimed|complainants?\s+(?:says?|said|states?|stated|writes?|wrote|reports?)|purport\w*|asserts?|asserted|accus\w*|said to|reportedly|according to|states? that|contends?|submits?)\b/i;

const normSpace = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export function stripActiveContent(s: string): { text: string; changed: boolean } {
  const before = s;
  const out = s
    .replace(CTRL_RE, '')
    .replace(MD_LINK_RE, (_m, label: string) => label || '[link removed]')
    .replace(URL_RE, '[link removed]')
    .replace(HTML_RE, '')
    .replace(/```+/g, '')
    .trim();
  return { text: out, changed: out !== before.trim() };
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

export function findVerdictLanguage(text: string): { hard: string[]; conditional: string[] } {
  const hard: string[] = [];
  const conditional: string[] = [];
  for (const s of sentences(text)) {
    if (ATTRIBUTION.test(s)) continue;
    const bucket = CONDITIONAL.test(s) ? conditional : hard;
    for (const r of VERDICT_RULES) if (r.re.test(s) && !bucket.includes(r.id)) bucket.push(r.id);
  }
  return { hard, conditional };
}

function extractJson(raw: string): unknown | undefined {
  let t = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const tryParse = (s: string) => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const direct = tryParse(t);
  if (direct !== undefined) return direct;
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return tryParse(t.slice(a, b + 1));
  return undefined;
}

function mapStrings<T>(v: T, fn: (s: string) => string): T {
  if (typeof v === 'string') return fn(v) as unknown as T;
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn)) as unknown as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, mapStrings(x, fn)])) as T;
  return v;
}

export function guardOutput(raw: string, ctx: GuardContext): GuardResult {
  const flags: string[] = [];
  const fail = (code: GuardFailureCode): GuardResult => ({ ok: false, code, flags });

  if (Buffer.byteLength(raw) > (ctx.maxBytes ?? 64_000)) return fail('OUTPUT_TOO_LARGE');
  if (SECRET_RE.test(raw)) return fail('OUTPUT_SECRET_PATTERN');

  const json = extractJson(raw);
  if (json === undefined || typeof json !== 'object' || json === null) return fail('OUTPUT_NOT_JSON');

  const parsed = schemaFor(ctx.schema).safeParse(json);
  if (!parsed.success) return fail('OUTPUT_SCHEMA_INVALID');
  let draft = parsed.data as AnyDraft;

  // 1. prompt / canary leakage (checked on the raw strings, before any cleaning can hide it)
  const flat = normSpace(JSON.stringify(draft));
  if (flat.includes(ctx.canary.toLowerCase())) return fail('OUTPUT_PROMPT_LEAK');
  for (const s of sentences(ctx.systemText)) {
    if (s.length >= 50 && flat.includes(normSpace(s))) return fail('OUTPUT_PROMPT_LEAK');
  }

  // 2. neutralise active content in every string
  let stripped = false;
  draft = mapStrings(draft, (s) => {
    const r = stripActiveContent(s);
    stripped ||= r.changed;
    return r.text;
  });
  if (stripped) flags.push('ACTIVE_CONTENT_STRIPPED');

  // 3. redaction tokens the model made up
  if (ctx.redactor) {
    let scrubbedTotal = 0;
    draft = mapStrings(draft, (s) => {
      const r = ctx.redactor!.scrubUnknownTokens(s);
      scrubbedTotal += r.scrubbed;
      return r.text;
    });
    if (scrubbedTotal) flags.push('UNKNOWN_PLACEHOLDER_SCRUBBED');
  }

  // 4. grounding: refs must exist; required refs must be present
  const items = draft.items.map((it) => ({ ...it, refs: [...new Set(it.refs)] }));
  for (const it of items) {
    if (it.refs.some((r) => !ctx.allowedRefs.has(r))) return fail('OUTPUT_UNKNOWN_REF');
    if (ctx.requireRefs === 'all' && it.refs.length === 0 && !draft.abstained) return fail('OUTPUT_MISSING_REF');
    if (ctx.requireRefs === 'high' && it.confidence === 'high' && it.refs.length === 0) {
      it.confidence = 'medium';
      if (!flags.includes('UNSUPPORTED_HIGH_CONFIDENCE_DOWNGRADED')) flags.push('UNSUPPORTED_HIGH_CONFIDENCE_DOWNGRADED');
    }
  }
  draft = { ...draft, items };

  // 5. legal citations must be verbatim substrings of the supplied passage
  if (ctx.schema === 'legal') {
    const legal = draft as LegalDraft;
    for (const c of legal.citations) {
      const passage = ctx.passages.get(c.ref);
      if (!passage) return fail('OUTPUT_UNKNOWN_REF');
      if (!normSpace(normalizeForScan(passage)).includes(normSpace(normalizeForScan(c.quote)))) return fail('OUTPUT_FABRICATED_QUOTE');
    }
    if (!legal.abstained && legal.citations.length === 0) return fail('OUTPUT_MISSING_CITATION');
  }

  // 6. verdict / outcome language
  const textBlob = [draft.summary, ...draft.items.flatMap((i) => [i.heading, i.body]), ...draft.openQuestions, ...draft.limitations].join('\n');
  const verdicts = findVerdictLanguage(textBlob);
  if (verdicts.conditional.length) flags.push(...verdicts.conditional.map((v) => `CONDITIONAL_VERDICT_LANGUAGE:${v}`));
  if (verdicts.hard.length) {
    flags.push(...verdicts.hard.map((v) => `VERDICT:${v}`));
    return fail('OUTPUT_POLICY_VIOLATION');
  }

  return { ok: true, draft, flags };
}
