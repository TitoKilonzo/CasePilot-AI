import type { Prisma } from '@prisma/client';
import { forbidden } from '../../lib/errors.js';
import { caseVisibilityWhere, type Actor } from '../auth/policy.js';

/**
 * Defence in depth for case-level authorization: every case query is scoped IN SQL by the
 * actor's visibility, so a row the user may not see is never loaded into memory at all.
 * Callers additionally re-check `canAccessCase` on the loaded row.
 */
export function scopedCaseWhere(actor: Actor, extra: Prisma.CaseRecordWhereInput): Prisma.CaseRecordWhereInput {
  const visibility = caseVisibilityWhere(actor);
  if (!visibility) throw forbidden();
  return { AND: [extra, visibility] };
}

export const ID_PATTERN = /^[a-z0-9]{20,32}$/;
export const REFERENCE_PATTERN = /^ACC-\d{4}-\d{4,6}$/;
