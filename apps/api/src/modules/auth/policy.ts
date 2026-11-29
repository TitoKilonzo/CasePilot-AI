import type { AITask, CaseStatus, Prisma, UserRole } from '@prisma/client';

/**
 * Central authorization policy — the ONLY place that decides who may do what.
 * Two layers, both mandatory on every route that touches case data:
 *   1. RBAC: does the role hold the permission at all?
 *   2. Case-level: may this user see THIS case? (blocks cross-case access / IDOR)
 *
 * ADMIN deliberately has no case content access (separation of duties): administrators run the
 * platform and read the audit log; they do not read complaints.
 */

export type Permission =
  | 'case:create'
  | 'case:read'
  | 'ai:review'
  | 'audit:read'
  | 'analytics:read'
  | `ai:run:${AITask}`;

const CASE_AI: Permission[] = ['ai:run:intake', 'ai:run:evidence', 'ai:run:legal_research', 'ai:run:investigation'];

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  REGISTRY_OFFICER: new Set<Permission>(['case:create', 'case:read', 'ai:run:intake']),
  CASE_OFFICER: new Set<Permission>(['case:read', ...CASE_AI]),
  INVESTIGATION_SUPERVISOR: new Set<Permission>(['case:read', ...CASE_AI, 'ai:review', 'ai:run:analytics', 'analytics:read']),
  ADR_OFFICER: new Set<Permission>(['case:read', 'ai:run:intake', 'ai:run:evidence']),
  PROSECUTION_OFFICER: new Set<Permission>(['case:read', 'ai:run:evidence', 'ai:run:legal_research']),
  ADMIN: new Set<Permission>(['audit:read', 'analytics:read', 'ai:run:analytics']),
};

export const can = (role: UserRole, permission: Permission): boolean => ROLE_PERMISSIONS[role].has(permission);

export interface Actor {
  id: string;
  role: UserRole;
}

type CaseScope = { assignedToId: string | null; createdById: string | null; status: CaseStatus };

const TRIAGE: CaseStatus[] = ['RECEIVED', 'PRELIMINARY_REVIEW'];

/** In-memory predicate. MUST stay equivalent to `caseVisibilityWhere` (property-tested). */
export function canAccessCase(actor: Actor, c: CaseScope): boolean {
  if (!can(actor.role, 'case:read')) return false;
  switch (actor.role) {
    case 'INVESTIGATION_SUPERVISOR':
      return true;
    case 'REGISTRY_OFFICER':
      return c.assignedToId === actor.id || c.createdById === actor.id || (c.assignedToId === null && TRIAGE.includes(c.status));
    case 'ADR_OFFICER':
      return c.assignedToId === actor.id || c.status === 'IHADR';
    case 'PROSECUTION_OFFICER':
      return c.assignedToId === actor.id || c.status === 'PROSECUTION_REVIEW';
    case 'CASE_OFFICER':
      return c.assignedToId === actor.id;
    default:
      return false;
  }
}

/** DB-side visibility filter for list queries. Returns `null` when the role may see nothing. */
export function caseVisibilityWhere(actor: Actor): Prisma.CaseRecordWhereInput | null {
  if (!can(actor.role, 'case:read')) return null;
  switch (actor.role) {
    case 'INVESTIGATION_SUPERVISOR':
      return {};
    case 'REGISTRY_OFFICER':
      return { OR: [{ assignedToId: actor.id }, { createdById: actor.id }, { assignedToId: null, status: { in: TRIAGE } }] };
    case 'ADR_OFFICER':
      return { OR: [{ assignedToId: actor.id }, { status: 'IHADR' }] };
    case 'PROSECUTION_OFFICER':
      return { OR: [{ assignedToId: actor.id }, { status: 'PROSECUTION_REVIEW' }] };
    case 'CASE_OFFICER':
      return { assignedToId: actor.id };
    default:
      return null;
  }
}
