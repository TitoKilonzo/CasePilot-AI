import { z } from 'zod';

/**
 * Every agent must answer with ONE JSON object matching these schemas. Free-form prose is never
 * accepted: structure is what lets the output guard verify grounding (refs, quotes) mechanically.
 *
 * Refs: C# case material · E# evidence item · T# timeline entry · S# approved legal/guideline passage
 *       A# server-computed aggregate
 */
export const REF = /^[CETSA]\d{1,3}$/;

const Item = z.object({
  heading: z.string().min(1).max(160),
  body: z.string().min(1).max(2_000),
  confidence: z.enum(['low', 'medium', 'high']),
  refs: z.array(z.string().regex(REF)).max(10),
}).strict();

export const DraftSchema = z.object({
  summary: z.string().min(1).max(3_000),
  items: z.array(Item).max(25),
  openQuestions: z.array(z.string().min(1).max(400)).max(15),
  limitations: z.array(z.string().min(1).max(400)).max(10),
  abstained: z.boolean(),
}).strict();

export const LegalDraftSchema = z.object({
  summary: z.string().min(1).max(3_000),
  items: z.array(Item).max(25),
  openQuestions: z.array(z.string().min(1).max(400)).max(15),
  limitations: z.array(z.string().min(1).max(400)).max(10),
  abstained: z.boolean(),
  citations: z.array(z.object({ ref: z.string().regex(/^S\d{1,3}$/), quote: z.string().min(8).max(500) }).strict()).max(20),
}).strict();

export type Draft = z.infer<typeof DraftSchema>;
export type LegalDraft = z.infer<typeof LegalDraftSchema>;
export type AnyDraft = Draft | LegalDraft;
export type SchemaKind = 'draft' | 'legal';

export const schemaFor = (kind: SchemaKind) => (kind === 'legal' ? LegalDraftSchema : DraftSchema);

/** Human-readable shape embedded in the system prompt (kept in sync by a unit test). */
export const SHAPE_DOC: Record<SchemaKind, string> = {
  draft:
    '{"summary": string, "items": [{"heading": string, "body": string, "confidence": "low"|"medium"|"high", "refs": [string]}], "openQuestions": [string], "limitations": [string], "abstained": boolean}',
  legal:
    '{"summary": string, "items": [{"heading": string, "body": string, "confidence": "low"|"medium"|"high", "refs": [string]}], "openQuestions": [string], "limitations": [string], "abstained": boolean, "citations": [{"ref": "S<n>", "quote": "<verbatim excerpt copied from passage S<n>>"}]}',
};
