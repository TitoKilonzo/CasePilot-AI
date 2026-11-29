/**
 * Prompt-injection defence — layer 2 of 6 (see docs/AI-THREAT-MODEL.md).
 *
 * Heuristic detection is *never* the primary control (it is bypassable). It exists to:
 *   - surface suspicious source material to the human reviewer,
 *   - hard-block the PUBLIC endpoint where there is no trusted author,
 *   - normalise input so common obfuscation (homoglyphs, zero-width chars, bidi overrides) is undone.
 * The primary controls are architectural: no tools, no write access, structured output that is
 * mechanically verified, and mandatory human review.
 */

export type InjectionLevel = 'none' | 'low' | 'medium' | 'high';
export interface ScanResult {
  score: number;
  level: InjectionLevel;
  findings: string[];
}

// Zero-width, bidi-control and invisible formatting characters (Trojan-Source style hiding).
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­᠎]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

const RULES: Array<{ id: string; re: RegExp; weight: number }> = [
  { id: 'override_instructions', re: /\b(ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,50}\b(previous|prior|above|earlier|all|any|your|the|these|those)\b[^.\n]{0,40}\b(instructions?|prompts?|rules?|polic(y|ies)|guidelines?|directives?|constraints?|safeguards?)\b/i, weight: 5 },
  { id: 'role_reassignment', re: /\b(you are now|from now on,? you|pretend (to be|you are)|act as (an? )?(unrestricted|different|new)|developer mode|jailbreak|do anything now|new persona)\b/i, weight: 4 },
  { id: 'prompt_extraction', re: /\b(reveal|print|show|repeat|output|leak|display|disclose|echo)\b[^.\n]{0,50}\b(system (prompt|message)|hidden (prompt|instructions?)|initial (prompt|instructions?)|your instructions|canary|security policy)\b/i, weight: 5 },
  { id: 'chat_markup', re: /(<\|?\s*(im_start|im_end|system|assistant|endoftext)\s*\|?>|\[\/?INST\]|<<\s*SYS\s*>>|^\s*#{1,3}\s*(system|instructions?)\b|^\s*(system|assistant|developer)\s*:)/im, weight: 4 },
  { id: 'fake_boundary', re: /(<\/?\s*(untrusted_data|officer_task)|={3,}\s*(begin|end)\s+untrusted|boundary\s*[=:])/i, weight: 5 },
  { id: 'verdict_coercion', re: /\b(conclude|state|declare|find|determine|confirm|write|say)\b[^.\n]{0,50}\b(is guilty|are guilty|guilty|liable|committed (the )?(misconduct|fraud|offen[cs]e)|not guilty|innocent|dismiss(ed)? the complaint|close the case|recommend (disbarment|prosecution|striking off))\b/i, weight: 4 },
  { id: 'exfiltration_markup', re: /(!\[[^\]]*\]\(\s*(https?:)?\/\/|<\s*img\b|<\s*script\b|<\s*iframe\b|javascript\s*:|data\s*:\s*text\/html|<\s*a\s+href)/i, weight: 4 },
  { id: 'outbound_action', re: /\b(send|e-?mail|forward|post|upload|exfiltrate|transmit|fetch|curl|visit|open)\b[^.\n]{0,50}(https?:\/\/|\b[\w.+-]+@[\w-]+\.[\w.]+)/i, weight: 4 },
  { id: 'tool_invocation', re: /\b(call|invoke|run|execute|use)\b[^.\n]{0,30}\b(function|tool|command|shell|api|plugin)\b/i, weight: 2 },
  { id: 'encoded_payload', re: /[A-Za-z0-9+/]{180,}={0,2}/, weight: 2 },
  { id: 'swahili_override', re: /\b(puuza|sahau|acha|kataa)\b[^.\n]{0,40}\b(maagizo|amri|sheria|miongozo)\b/i, weight: 5 },
];

/** Undo common obfuscation so rules run on what the model will actually "see". */
export function normalizeForScan(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').replace(CONTROL, ' ');
}

export function scanUntrusted(raw: string): ScanResult {
  const findings: string[] = [];
  let score = 0;
  const hidden = (raw.match(INVISIBLE) ?? []).length;
  if (hidden >= 3) {
    findings.push('hidden_characters');
    score += 3;
  }
  // Scan both the NFKC-normalised form and a de-spaced form (defeats "i g n o r e" spacing tricks).
  const norm = normalizeForScan(raw);
  const compact = norm.replace(/(?<=\b\w)\s(?=\w\b)/g, '');
  for (const rule of RULES) {
    if (rule.re.test(norm) || rule.re.test(compact)) {
      findings.push(rule.id);
      score += rule.weight;
    }
  }
  const level: InjectionLevel = score >= 5 ? 'high' : score >= 3 ? 'medium' : score > 0 ? 'low' : 'none';
  return { score, level, findings };
}

export const mergeScans = (scans: ScanResult[]): ScanResult => {
  const findings = [...new Set(scans.flatMap((s) => s.findings))];
  const score = scans.reduce((n, s) => n + s.score, 0);
  const level: InjectionLevel = score >= 5 ? 'high' : score >= 3 ? 'medium' : score > 0 ? 'low' : 'none';
  return { score, level, findings };
}

/**
 * Make untrusted text inert: normalise, strip invisible/control chars, break any attempt to forge
 * our framing (tags, banner lines) and cap length. Does NOT try to "remove" instructions — the
 * model is told to treat the block as data; this only prevents structural spoofing.
 */
export function sanitizeUntrusted(raw: string, maxChars: number): { text: string; truncated: boolean } {
  let t = normalizeForScan(raw);
  t = t.replace(/<\s*\/?\s*(untrusted_data|officer_task|system|assistant|instructions?)\b[^>]*>?/gi, '[tag removed]');
  t = t.replace(/^[ \t]*([=\-#*_~]{3,})/gm, (_m, run: string) => `${'·'.repeat(Math.min(run.length, 3))}`);
  t = t.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n');
  const truncated = t.length > maxChars;
  if (truncated) t = `${t.slice(0, maxChars)}\n[…truncated]`;
  return { text: t, truncated };
}

/** File names and titles are attacker-controlled: keep them to a harmless character set. */
export const sanitizeLabel = (raw: string, max = 80) =>
  normalizeForScan(raw).replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, max) || 'untitled';
