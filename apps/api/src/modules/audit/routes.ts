import { Router } from 'express';
import { z } from 'zod';
import { actorOf, clientIp } from '../../middleware/context.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Db } from '../../db.js';
import type { AuditService } from './audit.js';

const q = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.bigint().optional(),
  action: z.string().regex(/^[A-Z_]{3,60}$/).optional(),
});

/** ADMIN-only. Admins can read the ledger but cannot read case content, and cannot alter the ledger. */
export function auditRoutes(db: Db, audit: AuditService): Router {
  const r = Router();
  r.get('/', requirePermission(audit, 'audit:read'), async (req, res, next) => {
    try {
      const p = q.parse(req.query);
      const rows = await db.auditEvent.findMany({
        where: { ...(p.before ? { seq: { lt: p.before } } : {}), ...(p.action ? { action: p.action } : {}) },
        orderBy: { seq: 'desc' },
        take: p.limit,
        select: { seq: true, actorId: true, actorRole: true, action: true, entityType: true, entityId: true, outcome: true, requestId: true, createdAt: true, hash: true },
      });
      await audit.record({ actor: actorOf(req), action: 'AUDIT_READ', entityType: 'AuditEvent', requestId: req.requestId, ip: clientIp(req), metadata: { returned: rows.length } });
      res.json({ items: rows.map((x) => ({ ...x, seq: x.seq.toString() })) });
    } catch (e) {
      next(e);
    }
  });
  r.get('/verify', requirePermission(audit, 'audit:read'), async (req, res, next) => {
    try {
      const result = await audit.verify();
      await audit.record({ actor: actorOf(req), action: 'AUDIT_VERIFY', entityType: 'AuditEvent', requestId: req.requestId, ip: clientIp(req), outcome: result.ok ? 'SUCCESS' : 'FAILURE', metadata: { checked: result.checked } });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });
  return r;
}
