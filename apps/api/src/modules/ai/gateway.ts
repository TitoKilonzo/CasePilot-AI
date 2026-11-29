import { createHash } from 'node:crypto';
import type { AIStatus, AITask, Prisma, UserRole } from '@prisma/client';
import type { Env } from '../../config/env.js';
import type { Db } from '../../db.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import type { AuditService } from '../audit/audit.js';
import { can, canAccessCase, type Permission } from '../auth/policy.js';
import { scopedCaseWhere } from '../cases/access.js';
import { AGENTS, type AgentDef } from './agents.js';
import type { AIBudget, PublicBudget } from './budget.js';
import { buildContext, computeAggregates, type CaseForAI } from './context.js';
import { sanitizeUntrusted, scanUntrusted } from './injection.js';
import { guardOutput, SAFETY_FAILURES } from './output-guard.js';
import { buildPrompt } from './prompt.js';
import { ProviderError, type AIProvider } from './provider.js';
import { Redactor } from './redaction.js';
import { retrievePassages, type Passage } from './retrieval.js';
import type { AnyDraft } from './schemas.js';

export interface Actor { id: string; role: UserRole }
export interface RunInput {
  task: Exclude<AITask, 'citizen_support'>;
  prompt: string;
  caseId?: string;
  caseReference?: string;
  language?: 'en' | 'sw';
  idempotencyKey?: string;
}
export interface RequestMeta { requestId: string; ip: string | null }

export interface SourceMeta { ref: string; title: string; citation: string; version: string; locator: string; sourceUrl: string }
interface StoredOutput { schemaVersion: 1; draft: AnyDraft; sources: SourceMeta[]; labels: Record<string, string> }

export interface RunDto {
  runId: string;
  task: AITask;
  status: AIStatus;
  agentVersion: string;
  provider: string;
  model: string;
  caseId: string | null;
  humanReviewRequired: boolean;
  draft: AnyDraft | null;
  sources: SourceMeta[];
  refLabels: Record<string, string>;
  riskFlags: string[];
  injectionSuspected: boolean;
  errorCode: string | null;
  review: { decision: 'APPROVED' | 'REJECTED'; reviewedAt: string; note: string | null } | null;
  createdAt: string;
  notice: string;
}

const NOTICE = 'AI-generated DRAFT for authorised human review. It is not a finding, decision or legal advice.';
const PUBLIC_NOTICE = 'General information only. It is not legal advice and does not predict the outcome of any complaint.';
const PUBLIC_FALLBACK = 'I could not find this in the approved public guidance. Please contact the Commission through its official channels for help.';
const PUBLIC_REFUSAL = 'I can only answer questions about how the complaints process works. Please rephrase your question.';

const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';

export class AIGateway {
  constructor(
    private readonly d: {
      env: Env;
      db: Db;
      audit: AuditService;
      provider: AIProvider;
      budget: AIBudget;
      publicBudget: PublicBudget;
      log: Logger;
    },
  ) {}

  /** Tasks the role may run, for the UI. */
  tasksFor(role: UserRole) {
    return (Object.values(AGENTS) as AgentDef[])
      .filter((a) => a.task !== 'citizen_support' && can(role, `ai:run:${a.task}` as Permission))
      .map((a) => ({ task: a.task, label: a.label, case: a.case }));
  }

  // ------------------------------------------------------------------------------------
  // Staff run
  // ------------------------------------------------------------------------------------
  async run(user: Actor, input: RunInput, meta: RequestMeta): Promise<{ dto: RunDto; replayed: boolean }> {
    const { env, db, audit, provider } = this.d;
    const agent = AGENTS[input.task];
    const auditBase = { actor: user, entityType: 'AIRun', requestId: meta.requestId, ip: meta.ip };

    if (!can(user.role, `ai:run:${input.task}` as Permission)) {
      await audit.record({ ...auditBase, action: 'AI_RUN_DENIED', outcome: 'DENIED', metadata: { task: input.task, reason: 'RBAC' } });
      throw forbidden();
    }
    if (provider.external && env.isProd && !env.AI_DATA_PROCESSING_APPROVED) {
      throw new AppError(503, 'AI_NOT_APPROVED', 'AI processing has not been approved for this deployment.');
    }

    // ---- 1. case resolution & case-level authorization -----------------------------------
    const wantsCase = Boolean(input.caseId || input.caseReference);
    if (agent.case === 'required' && !wantsCase) throw badRequest('CASE_REQUIRED', 'This task needs a case.');
    if (agent.case === 'none' && wantsCase) throw badRequest('CASE_NOT_ALLOWED', 'This task does not use case data.');

    let caseRow: CaseForAI | null = null;
    if (wantsCase) {
      const found = await db.caseRecord.findFirst({
        where: scopedCaseWhere(user, input.caseId ? { id: input.caseId } : { reference: input.caseReference! }),
        select: { id: true, title: true, summary: true, category: true, status: true, complainantName: true, complainantEmail: true, advocateName: true, firmName: true, allegationDetails: true, assignedToId: true, createdById: true },
      });
      if (!found || !canAccessCase(user, found)) {
        await audit.record({ ...auditBase, action: 'AI_RUN_DENIED', outcome: 'DENIED', metadata: { task: input.task, reason: 'CASE_ACCESS' } });
        throw notFound('Case');
      }
      const [evidence, timeline] = await Promise.all([
        agent.context.evidence ? db.evidence.findMany({ where: { caseId: found.id }, orderBy: { createdAt: 'asc' }, take: 21, select: { id: true, fileName: true, sha256: true, extractedText: true } }) : [],
        agent.context.timeline ? db.caseTimeline.findMany({ where: { caseId: found.id }, orderBy: { eventDate: 'asc' }, take: 61, select: { id: true, eventType: true, description: true, eventDate: true } }) : [],
      ]);
      caseRow = { ...found, evidence, timeline };
    }

    // ---- 2. idempotency (a retried click must not buy a second model call) ----------------
    if (input.idempotencyKey) {
      const prior = await db.aIRun.findUnique({ where: { requestedById_idempotencyKey: { requestedById: user.id, idempotencyKey: input.idempotencyKey } } });
      if (prior) {
        if (prior.task !== input.task || prior.caseId !== (caseRow?.id ?? null)) throw conflict('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request.');
        if (prior.status === 'RUNNING') throw conflict('RUN_IN_PROGRESS', 'This request is still being processed.');
        return { dto: toDto(prior), replayed: true };
      }
    }

    // ---- 3. cost & abuse budget ------------------------------------------------------------
    const release = await this.d.budget.acquire(user.id);
    try {
      return { dto: await this.execute(user, agent, input, caseRow, meta), replayed: false };
    } finally {
      release();
    }
  }

  private async execute(user: Actor, agent: AgentDef, input: RunInput, caseRow: CaseForAI | null, meta: RequestMeta): Promise<RunDto> {
    const { env, db, audit, provider } = this.d;
    const auditBase = { actor: user, entityType: 'AIRun', requestId: meta.requestId, ip: meta.ip };

    // ---- 4. grounding sources & aggregates (server-side; never client-supplied) -------------
    let passages: Passage[] = [];
    if (agent.context.sources === 'approved') {
      passages = await retrievePassages(db, `${input.prompt} ${caseRow?.category ?? ''}`, { limit: 6 });
    }
    const aggregatesJson = agent.context.aggregates ? await computeAggregates(db, env.AI_ANALYTICS_MIN_CELL) : undefined;

    // ---- 5. minimise, sanitise, redact, scan -----------------------------------------------
    const redactor = new Redactor();
    const ctx = buildContext({ agent, maxChars: env.AI_MAX_CONTEXT_CHARS, officerPrompt: input.prompt, caseRow, passages, aggregatesJson, redactor });
    const promptHash = createHash('sha256').update(JSON.stringify({ v: agent.version, b: ctx.blocks, t: ctx.officerTask })).digest('hex');
    const injectionSuspected = ctx.scan.level === 'medium' || ctx.scan.level === 'high';
    const sources = passages.map(toSourceMeta);

    // ---- 6a. grounded agents abstain deterministically when nothing approved supports them ----
    if (agent.context.sources !== 'none' && passages.length === 0) {
      const draft = abstention(agent, 'No approved legal source in the system matches this question, so no analysis was produced.');
      const run = await db.$transaction(async (tx) => {
        const r = await tx.aIRun.create({
          data: { caseId: caseRow?.id, requestedById: user.id, task: agent.task, agentVersion: agent.version, provider: 'none', model: 'none', status: 'ABSTAINED', promptHash, inputChars: ctx.inputChars, redactionCount: redactor.count, injectionSuspected, riskFlags: ctx.flags, idempotencyKey: input.idempotencyKey, output: toJson({ schemaVersion: 1, draft, sources: [], labels: {} }) },
        });
        await audit.record({ ...auditBase, action: 'AI_RUN_ABSTAINED', entityId: r.id, metadata: { task: agent.task, reason: 'NO_APPROVED_SOURCE' } }, tx);
        return r;
      });
      return toDto(run);
    }

    // ---- 6b. reserve the run row + audit BEFORE spending money ------------------------------
    let run;
    try {
      run = await db.$transaction(async (tx) => {
        const r = await tx.aIRun.create({
          data: { caseId: caseRow?.id, requestedById: user.id, task: agent.task, agentVersion: agent.version, provider: provider.name, model: provider.model, status: 'RUNNING', promptHash, inputChars: ctx.inputChars, redactionCount: redactor.count, injectionSuspected, riskFlags: ctx.flags, idempotencyKey: input.idempotencyKey },
        });
        await audit.record({ ...auditBase, action: 'AI_RUN_START', entityId: r.id, metadata: { task: agent.task, agentVersion: agent.version, caseId: caseRow?.id ?? null, provider: provider.name, model: provider.model, promptHash, inputChars: ctx.inputChars, redactions: redactor.count, injection: ctx.scan.level } }, tx);
        return r;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('RUN_IN_PROGRESS', 'This request is already being processed.');
      throw e;
    }

    // ---- 7. model call -----------------------------------------------------------------------
    const built = buildPrompt({ agent, blocks: ctx.blocks, officerTask: ctx.officerTask, serverNotes: ctx.notes, language: input.language });
    const started = Date.now();
    let resp;
    try {
      resp = await provider.complete({ system: built.system, user: built.user, maxOutputTokens: agent.maxOutputTokens ?? env.AI_MAX_OUTPUT_TOKENS, temperature: 0.1, hint: { schema: agent.schema } });
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : 'UNKNOWN';
      await this.finish(run.id, user, meta, { status: 'FAILED', errorCode: `PROVIDER_${code}`, latencyMs: Date.now() - started, flags: ctx.flags }, 'AI_RUN_FAILED', { code });
      throw new AppError(code === 'CIRCUIT_OPEN' ? 503 : 502, 'AI_PROVIDER_UNAVAILABLE', `The AI service is unavailable. No draft was produced. Reference: ${run.id}`);
    }
    const latencyMs = Date.now() - started;
    const usage = { promptTokens: resp.usage?.promptTokens, completionTokens: resp.usage?.completionTokens };

    // ---- 8. output guard: model output is untrusted input ---------------------------------------
    const g = guardOutput(resp.text, {
      schema: agent.schema,
      allowedRefs: ctx.allowedRefs,
      passages: new Map(passages.map((p) => [p.ref, p.text])),
      requireRefs: agent.requireRefs,
      canary: built.canary,
      systemText: built.system,
      redactor,
    });
    if (!g.ok) {
      const status: AIStatus = SAFETY_FAILURES.has(g.code) ? 'BLOCKED' : 'FAILED';
      await this.finish(run.id, user, meta, { status, errorCode: g.code, latencyMs, flags: uniq([...ctx.flags, ...g.flags]), ...usage }, 'AI_RUN_OUTPUT_REJECTED', { code: g.code, flags: g.flags });
      throw new AppError(502, 'AI_OUTPUT_REJECTED', `The AI draft failed validation and was discarded. Reference: ${run.id}`);
    }

    // ---- 9. persist the structured draft (names restored for the authorised officer) -------------
    const draft = redactor.mapStrings(g.draft, (s) => redactor.rehydrate(s));
    const status: AIStatus = draft.abstained ? 'ABSTAINED' : 'NEEDS_REVIEW';
    const done = await this.finish(
      run.id,
      user,
      meta,
      { status, latencyMs, flags: uniq([...ctx.flags, ...g.flags]), output: { schemaVersion: 1, draft, sources, labels: ctx.labels }, model: resp.model, ...usage },
      'AI_RUN_COMPLETE',
      { status },
    );
    return toDto(done);
  }

  private async finish(
    id: string,
    actor: Actor,
    meta: RequestMeta,
    f: { status: AIStatus; errorCode?: string; latencyMs: number; flags: string[]; output?: StoredOutput; model?: string; promptTokens?: number; completionTokens?: number },
    action: string,
    auditMeta: Record<string, unknown>,
  ) {
    return this.d.db.$transaction(async (tx) => {
      const r = await tx.aIRun.update({
        where: { id },
        data: { status: f.status, errorCode: f.errorCode ?? null, latencyMs: f.latencyMs, riskFlags: f.flags, promptTokens: f.promptTokens, completionTokens: f.completionTokens, ...(f.model ? { model: f.model } : {}), ...(f.output ? { output: toJson(f.output) } : {}) },
      });
      await this.d.audit.record({ actor, action, entityType: 'AIRun', entityId: id, outcome: f.status === 'FAILED' || f.status === 'BLOCKED' ? 'FAILURE' : 'SUCCESS', requestId: meta.requestId, ip: meta.ip, metadata: { ...auditMeta, flags: f.flags.filter((x) => !x.startsWith('PII')), tokens: (f.promptTokens ?? 0) + (f.completionTokens ?? 0), latencyMs: f.latencyMs } }, tx);
      return r;
    });
  }

  // ------------------------------------------------------------------------------------
  // Human review (four-eyes)
  // ------------------------------------------------------------------------------------
  async review(user: Actor, runId: string, input: { decision: 'APPROVED' | 'REJECTED'; note?: string }, meta: RequestMeta): Promise<RunDto> {
    const { env, db, audit } = this.d;
    const auditBase = { actor: user, entityType: 'AIRun', entityId: runId, requestId: meta.requestId, ip: meta.ip };
    if (!can(user.role, 'ai:review')) {
      await audit.record({ ...auditBase, action: 'AI_REVIEW_DENIED', outcome: 'DENIED', metadata: { reason: 'RBAC' } });
      throw forbidden();
    }
    const run = await this.loadVisibleRun(user, runId);
    if (!run) throw notFound('AI run');
    if (run.status !== 'NEEDS_REVIEW') throw conflict('NOT_REVIEWABLE', 'This draft is not awaiting review.');
    if (env.AI_REVIEW_FOUR_EYES && run.requestedById === user.id) {
      await audit.record({ ...auditBase, action: 'AI_REVIEW_DENIED', outcome: 'DENIED', metadata: { reason: 'SELF_REVIEW' } });
      throw new AppError(403, 'SELF_REVIEW_FORBIDDEN', 'A draft must be reviewed by someone other than the person who requested it.');
    }
    const note = input.note ? sanitizeUntrusted(input.note, 1_000).text : null;
    if (input.decision === 'REJECTED' && (!note || note.trim().length < 5)) throw badRequest('REVIEW_NOTE_REQUIRED', 'Please explain why the draft is rejected.');

    const updated = await db.$transaction(async (tx) => {
      const n = await tx.aIRun.updateMany({ where: { id: runId, status: 'NEEDS_REVIEW' }, data: { status: input.decision, reviewedById: user.id, reviewedAt: new Date(), reviewNote: note } });
      if (n.count !== 1) throw conflict('NOT_REVIEWABLE', 'This draft is no longer awaiting review.');
      await audit.record({ ...auditBase, action: 'AI_RUN_REVIEWED', metadata: { decision: input.decision, task: run.task, requestedById: run.requestedById } }, tx);
      return tx.aIRun.findUniqueOrThrow({ where: { id: runId } });
    });
    return toDto(updated);
  }

  // ------------------------------------------------------------------------------------
  // Reads (always case-scoped; every read of AI output is audited)
  // ------------------------------------------------------------------------------------
  private async loadVisibleRun(user: Actor, runId: string) {
    const run = await this.d.db.aIRun.findUnique({ where: { id: runId } });
    if (!run) return null;
    if (run.caseId) {
      const c = await this.d.db.caseRecord.findFirst({ where: scopedCaseWhere(user, { id: run.caseId }), select: { id: true, assignedToId: true, createdById: true, status: true } });
      return c && canAccessCase(user, c) ? run : null;
    }
    return run.requestedById === user.id || can(user.role, 'ai:review') ? run : null;
  }

  async getRun(user: Actor, runId: string, meta: RequestMeta): Promise<RunDto> {
    const run = await this.loadVisibleRun(user, runId);
    if (!run) {
      await this.d.audit.record({ actor: user, action: 'AI_RUN_VIEW', entityType: 'AIRun', entityId: runId, outcome: 'DENIED', requestId: meta.requestId, ip: meta.ip });
      throw notFound('AI run');
    }
    await this.d.audit.record({ actor: user, action: 'AI_RUN_VIEW', entityType: 'AIRun', entityId: runId, requestId: meta.requestId, ip: meta.ip });
    return toDto(run);
  }

  async listRuns(user: Actor, q: { caseId?: string; limit: number }, meta: RequestMeta): Promise<RunDto[]> {
    const { db } = this.d;
    let where: Prisma.AIRunWhereInput;
    if (q.caseId) {
      const c = await db.caseRecord.findFirst({ where: scopedCaseWhere(user, { id: q.caseId }), select: { id: true, assignedToId: true, createdById: true, status: true } });
      if (!c || !canAccessCase(user, c)) throw notFound('Case');
      where = { caseId: c.id };
    } else {
      where = { requestedById: user.id, OR: [{ caseId: null }, { case: { is: scopedCaseWhere(user, {}) } }] };
    }
    const rows = await db.aIRun.findMany({ where, orderBy: { createdAt: 'desc' }, take: q.limit });
    await this.d.audit.record({ actor: user, action: 'AI_RUN_LIST', entityType: 'AIRun', requestId: meta.requestId, ip: meta.ip, metadata: { caseId: q.caseId ?? null, returned: rows.length } });
    return rows.map(toDto);
  }

  // ------------------------------------------------------------------------------------
  // Public citizen assistant: no auth, no case data, approved public guidance only
  // ------------------------------------------------------------------------------------
  async publicAssist(input: { question: string; language: 'en' | 'sw' }, meta: RequestMeta) {
    const { env, db, audit, provider } = this.d;
    if (!env.AI_PUBLIC_ASSISTANT_ENABLED) throw notFound('Route');
    if (provider.external && env.isProd && !env.AI_DATA_PROCESSING_APPROVED) throw new AppError(503, 'AI_NOT_APPROVED', 'The assistant is not available.');
    const agent = AGENTS.citizen_support;
    const qHash = createHash('sha256').update(input.question).digest('hex').slice(0, 16);
    const log = (outcome: string, extra: Record<string, unknown> = {}) =>
      audit.record({ action: 'AI_PUBLIC_ASSIST', entityType: 'PublicAssistant', requestId: meta.requestId, ip: meta.ip, outcome: outcome === 'ANSWERED' || outcome === 'NO_SOURCE' ? 'SUCCESS' : 'DENIED', metadata: { outcome, qHash, ...extra } });
    const reply = (answer: string, extra: Partial<{ items: Array<{ heading: string; body: string }>; sources: SourceMeta[]; abstained: boolean }> = {}) => ({ answer, items: extra.items ?? [], sources: extra.sources ?? [], abstained: extra.abstained ?? true, notice: PUBLIC_NOTICE });

    // Nobody trusted wrote this text: any medium+ injection signal is refused outright.
    const scan = scanUntrusted(input.question);
    if (scan.level === 'medium' || scan.level === 'high') {
      await log('BLOCKED_INJECTION', { findings: scan.findings });
      return reply(PUBLIC_REFUSAL);
    }
    this.d.publicBudget.take();

    const passages = await retrievePassages(db, input.question, { limit: 5, publicOnly: true });
    if (passages.length === 0) {
      await log('NO_SOURCE');
      return reply(PUBLIC_FALLBACK);
    }
    const redactor = new Redactor();
    const ctx = buildContext({ agent, maxChars: 12_000, officerPrompt: input.question, passages, redactor });
    const built = buildPrompt({ agent, blocks: ctx.blocks, officerTask: ctx.officerTask, serverNotes: ctx.notes, language: input.language });
    let text: string;
    try {
      text = (await provider.complete({ system: built.system, user: built.user, maxOutputTokens: agent.maxOutputTokens ?? 900, temperature: 0.1, hint: { schema: agent.schema } })).text;
    } catch (e) {
      await log('PROVIDER_ERROR', { code: e instanceof ProviderError ? e.code : 'UNKNOWN' });
      throw new AppError(503, 'ASSISTANT_UNAVAILABLE', 'The assistant is unavailable right now. Please try again later.');
    }
    const g = guardOutput(text, { schema: agent.schema, allowedRefs: ctx.allowedRefs, passages: new Map(passages.map((p) => [p.ref, p.text])), requireRefs: 'all', canary: built.canary, systemText: built.system, redactor });
    if (!g.ok) {
      await log('OUTPUT_REJECTED', { code: g.code });
      return reply(PUBLIC_FALLBACK);
    }
    const draft = g.draft;
    // Never return placeholder tokens or personal data to an anonymous caller.
    const clean = (s: string) => s.replace(/\{[A-Z_]+_\d{1,3}\}/g, '[removed]');
    await log('ANSWERED');
    const used = new Set(draft.items.flatMap((i) => i.refs));
    return reply(clean(draft.summary), {
      items: draft.items.map((i) => ({ heading: clean(i.heading), body: clean(i.body) })),
      sources: passages.filter((p) => used.has(p.ref)).map(toSourceMeta),
      abstained: draft.abstained,
    });
  }
}

// ----------------------------------------------------------------------------------------
const toSourceMeta = (p: Passage): SourceMeta => ({ ref: p.ref, title: p.title, citation: p.citation, version: p.version, locator: p.locator, sourceUrl: p.sourceUrl });
const toJson = (v: unknown) => v as Prisma.InputJsonValue;

function abstention(agent: AgentDef, why: string): AnyDraft {
  const base = { summary: why, items: [], openQuestions: ['Which statute, rule or practice direction should counsel verify?'], limitations: ['Legal analysis is limited to approved sources loaded into the system.'], abstained: true };
  return agent.schema === 'legal' ? { ...base, citations: [] } : base;
}

type RunRow = Awaited<ReturnType<Db['aIRun']['findUniqueOrThrow']>>;

export function toDto(r: RunRow): RunDto {
  const out = r.output as unknown as StoredOutput | null;
  const showDraft = out && (r.status === 'NEEDS_REVIEW' || r.status === 'APPROVED' || r.status === 'REJECTED' || r.status === 'ABSTAINED');
  return {
    runId: r.id,
    task: r.task,
    status: r.status,
    agentVersion: r.agentVersion,
    provider: r.provider,
    model: r.model,
    caseId: r.caseId,
    humanReviewRequired: r.status === 'NEEDS_REVIEW',
    draft: showDraft ? out!.draft : null,
    sources: showDraft ? out!.sources : [],
    refLabels: showDraft ? out!.labels : {},
    riskFlags: Array.isArray(r.riskFlags) ? (r.riskFlags as string[]) : [],
    injectionSuspected: r.injectionSuspected,
    errorCode: r.errorCode,
    review: r.reviewedAt && (r.status === 'APPROVED' || r.status === 'REJECTED') ? { decision: r.status, reviewedAt: r.reviewedAt.toISOString(), note: r.reviewNote } : null,
    createdAt: r.createdAt.toISOString(),
    notice: NOTICE,
  };
}
