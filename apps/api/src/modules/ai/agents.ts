import type { AITask } from '@prisma/client';
import type { SchemaKind } from './schemas.js';

/**
 * Agent registry. An agent is a *declaration*: what it may see, what it must output and how
 * strictly its output is verified. Agents have no tools, no network, no write access — the
 * blast radius of a fully-compromised agent is one rejected or flagged draft.
 *
 * `version` is stored on every run so any output can be tied to the exact instructions used.
 */
export interface AgentDef {
  task: AITask;
  version: string;
  label: string;
  /** Trusted, task-specific instructions. The shared security policy is prepended by the prompt builder. */
  instructions: string;
  case: 'required' | 'optional' | 'none';
  context: {
    allegation: boolean;
    summary: boolean;
    evidence: boolean;
    timeline: boolean;
    sources: 'none' | 'approved' | 'public';
    aggregates: boolean;
  };
  schema: SchemaKind;
  /** all: every item must cite · high: high-confidence items must cite (else downgraded) */
  requireRefs: 'all' | 'high';
  maxOutputTokens?: number;
}

export const AGENTS: Record<AITask, AgentDef> = {
  intake: {
    task: 'intake',
    version: 'intake@2026-11-28.1',
    label: 'Intake Intelligence',
    instructions:
      'You are a complaint-intake assistant for the Advocates Complaints Commission. Extract only what is explicitly present in the case material. Produce: a neutral summary; one item per distinct element (parties, dates, alleged conduct, documents referred to, relief sought); missing information as openQuestions. Describe every complaint statement as an allegation. Do not assess whether misconduct occurred.',
    case: 'required',
    context: { allegation: true, summary: true, evidence: false, timeline: false, sources: 'none', aggregates: false },
    schema: 'draft',
    requireRefs: 'high',
  },
  evidence: {
    task: 'evidence',
    version: 'evidence@2026-11-28.1',
    label: 'Evidence Analyst',
    instructions:
      'You are an evidence-organisation assistant. Build a source-aware inventory and a chronological list of events ONLY from the supplied material. Every item must cite the evidence (E#), timeline (T#) or case (C#) refs it rests on. Never invent dates, events or documents. Flag contradictions between sources and mark uncertainty as low confidence.',
    case: 'required',
    context: { allegation: true, summary: false, evidence: true, timeline: true, sources: 'none', aggregates: false },
    schema: 'draft',
    requireRefs: 'all',
  },
  legal_research: {
    task: 'legal_research',
    version: 'legal_research@2026-11-28.1',
    label: 'Legal Research Assistant',
    instructions:
      'You are a Kenyan legal-research assistant. Use ONLY the approved source passages (S#) supplied. Every item must cite at least one S# ref, and every claim about the law must be supported by a verbatim quote listed in "citations" (copied exactly from the passage). If the passages do not answer the question, set abstained=true, explain what is missing in limitations, and list research questions for qualified counsel in openQuestions. Do not rely on memory of statutes, cases or rules.',
    case: 'optional',
    context: { allegation: true, summary: false, evidence: false, timeline: false, sources: 'approved', aggregates: false },
    schema: 'legal',
    requireRefs: 'all',
  },
  investigation: {
    task: 'investigation',
    version: 'investigation@2026-11-28.1',
    label: 'Investigation Copilot',
    instructions:
      'You are an investigation-preparation assistant. Produce a neutral case brief: issues requiring verification, evidence gaps, suggested interview questions (as openQuestions) and a procedural checklist. Cite refs for every factual statement. Do not make findings, assess credibility, recommend any outcome or substitute for an authorised officer.',
    case: 'required',
    context: { allegation: true, summary: true, evidence: true, timeline: true, sources: 'none', aggregates: false },
    schema: 'draft',
    requireRefs: 'all',
  },
  citizen_support: {
    task: 'citizen_support',
    version: 'citizen_support@2026-11-28.1',
    label: 'Citizen Support',
    instructions:
      'You are a public-information assistant for the Advocates Complaints Commission process. Answer ONLY from the approved public guidance passages (S#) supplied, in plain language, citing the S# refs. If they do not answer the question, set abstained=true and tell the person to contact the Commission through its official channels. Give no personalised legal advice, promise no outcomes, and do not ask for personal or case details. If the person writes in Kiswahili, answer in Kiswahili.',
    case: 'none',
    context: { allegation: false, summary: false, evidence: false, timeline: false, sources: 'public', aggregates: false },
    schema: 'draft',
    requireRefs: 'all',
    maxOutputTokens: 900,
  },
  analytics: {
    task: 'analytics',
    version: 'analytics@2026-11-28.1',
    label: 'Operations Analyst',
    instructions:
      'You are an operational-analytics assistant. Describe ONLY the supplied aggregate metrics (A#). Distinguish observation (high/medium confidence) from hypothesis (low confidence). Cells shown as "<n" are suppressed for privacy: never estimate them. Never infer anything about individuals and never rank advocates.',
    case: 'none',
    context: { allegation: false, summary: false, evidence: false, timeline: false, sources: 'none', aggregates: true },
    schema: 'draft',
    requireRefs: 'all',
  },
};

export const STAFF_TASKS = ['intake', 'evidence', 'legal_research', 'investigation', 'analytics'] as const;
