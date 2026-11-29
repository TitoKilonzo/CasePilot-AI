import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Db, Tx } from '../../db.js';
import { canonicalJson, sha256Hex } from '../../lib/crypto.js';

/**
 * Tamper-evident audit ledger.
 *
 *   hash(n) = SHA-256( hash(n-1) | canonicalJson(event n) )
 *
 * Writers are serialised with a Postgres advisory lock so the chain is linear. Database
 * triggers (see migration) reject UPDATE/DELETE/TRUNCATE, so rewriting history requires
 * superuser access AND recomputing every later hash — which `verify()` and any off-site copy
 * of the latest hash will expose.
 *
 * Content rule: metadata holds ids, codes, counts and hashes. NEVER case text, prompts or
 * model output.
 */

export const GENESIS_HASH = '0'.repeat(64);
const AUDIT_LOCK_KEY = 7_001_001;

export interface AuditInput {
  actor?: { id: string; role: string } | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome?: 'SUCCESS' | 'DENIED' | 'FAILURE';
  requestId?: string | null;
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

type HashedFields = {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: string;
  requestId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
};

export const computeHash = (prevHash: string, f: HashedFields) => sha256Hex(`${prevHash}|${canonicalJson(f)}`);

export class AuditService {
  constructor(private readonly db: Db) {}

  /** Append one event. Pass `tx` to make the event atomic with the caller's change. */
  async record(input: AuditInput, tx?: Tx): Promise<void> {
    if (tx) return this.append(tx, input);
    await this.db.$transaction((t) => this.append(t, input), { timeout: 10_000 });
  }

  private async append(tx: Tx, input: AuditInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_KEY})`;
    const last = await tx.auditEvent.findFirst({ orderBy: { seq: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? GENESIS_HASH;
    const createdAt = new Date();
    const fields: HashedFields = {
      id: randomUUID(),
      actorId: input.actor?.id ?? null,
      actorRole: input.actor?.role ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      outcome: input.outcome ?? 'SUCCESS',
      requestId: input.requestId ?? null,
      metadata: input.metadata ?? null,
      ipAddress: input.ip ?? null,
      createdAt: createdAt.toISOString(),
    };
    await tx.auditEvent.create({
      data: {
        id: fields.id,
        actorId: fields.actorId,
        actorRole: fields.actorRole,
        action: fields.action,
        entityType: fields.entityType,
        entityId: fields.entityId,
        outcome: fields.outcome,
        requestId: fields.requestId,
        metadata: (fields.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        ipAddress: fields.ipAddress,
        createdAt,
        prevHash,
        hash: computeHash(prevHash, fields),
      },
    });
  }

  /** Walk the whole chain. O(n); run on a schedule and before exports. */
  async verify(batch = 500): Promise<{ ok: boolean; checked: number; brokenAtSeq?: string; head: string }> {
    let prev = GENESIS_HASH;
    let checked = 0;
    let cursor: bigint | undefined;
    for (;;) {
      const rows = await this.db.auditEvent.findMany({
        orderBy: { seq: 'asc' },
        take: batch,
        ...(cursor !== undefined ? { where: { seq: { gt: cursor } } } : {}),
      });
      if (rows.length === 0) break;
      for (const r of rows) {
        const expected = computeHash(r.prevHash, {
          id: r.id,
          actorId: r.actorId,
          actorRole: r.actorRole,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          outcome: r.outcome,
          requestId: r.requestId,
          metadata: r.metadata,
          ipAddress: r.ipAddress,
          createdAt: r.createdAt.toISOString(),
        });
        if (r.prevHash !== prev || r.hash !== expected) {
          return { ok: false, checked, brokenAtSeq: r.seq.toString(), head: prev };
        }
        prev = r.hash;
        checked += 1;
        cursor = r.seq;
      }
    }
    return { ok: true, checked, head: prev };
  }
}
