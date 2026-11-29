import type { Db } from '../../db.js';

/**
 * Grounded retrieval over the approved legal / guideline corpus (Postgres full-text search).
 * Only APPROVED sources are ever returned; the public assistant additionally requires
 * `publicVisible`. Every passage carries the metadata a reviewer needs to verify it.
 */
export interface Passage {
  ref: string;
  passageId: string;
  sourceId: string;
  title: string;
  citation: string;
  version: string;
  locator: string;
  sourceUrl: string;
  text: string;
}

const STOP = new Set(['about', 'above', 'after', 'again', 'against', 'also', 'because', 'before', 'being', 'below', 'between', 'could', 'does', 'doing', 'during', 'each', 'from', 'have', 'having', 'here', 'into', 'just', 'more', 'most', 'other', 'over', 'same', 'should', 'some', 'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'under', 'until', 'very', 'were', 'what', 'when', 'where', 'which', 'while', 'will', 'with', 'would', 'your', 'please', 'case', 'complaint', 'advocate']);

/** OR-query of distinctive keywords (a long natural-language question would never match as an AND). */
export function toKeywordQuery(text: string, max = 12): string {
  const words = text.toLowerCase().normalize('NFKC').match(/[\p{L}]{4,}/gu) ?? [];
  const uniq: string[] = [];
  for (const w of words) if (!STOP.has(w) && !uniq.includes(w)) uniq.push(w);
  return uniq.slice(0, max).join(' or ');
}

interface Row { passageId: string; sourceId: string; title: string; citation: string; version: string; locator: string; sourceUrl: string; text: string }

export async function retrievePassages(db: Db, text: string, opts: { limit?: number; publicOnly?: boolean; maxChars?: number } = {}): Promise<Passage[]> {
  const q = toKeywordQuery(text);
  if (!q) return [];
  const limit = Math.min(opts.limit ?? 6, 10);
  const publicOnly = opts.publicOnly ?? false;
  const rows = await db.$queryRaw<Row[]>`
    SELECT p."id" AS "passageId", s."id" AS "sourceId", s."title", s."citation", s."version", p."locator", s."sourceUrl", p."text"
    FROM "LegalPassage" p
    JOIN "LegalSource" s ON s."id" = p."sourceId"
    WHERE s."status" = 'APPROVED'
      AND (${publicOnly}::boolean = false OR s."publicVisible" = true)
      AND to_tsvector('english', p."text") @@ websearch_to_tsquery('english', ${q})
    ORDER BY ts_rank(to_tsvector('english', p."text"), websearch_to_tsquery('english', ${q})) DESC, p."id"
    LIMIT ${limit}`;
  const cap = opts.maxChars ?? 2_000;
  return rows.map((r, i) => ({ ref: `S${i + 1}`, ...r, text: r.text.length > cap ? r.text.slice(0, cap) : r.text }));
}
