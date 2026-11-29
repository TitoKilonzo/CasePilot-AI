import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { Db, Tx } from '../../db.js';
import { notFound } from '../../lib/errors.js';
import { requirePermission } from '../../middleware/auth.js';
import { actorOf, clientIp } from '../../middleware/context.js';
import type { AuditService } from '../audit/audit.js';
import { canAccessCase } from '../auth/policy.js';
import { ID_PATTERN, scopedCaseWhere } from './access.js';

const idParam = z.object({ id: z.string().regex(ID_PATTERN) });
const listQuery = z.object({
  status: z.enum(['RECEIVED', 'PRELIMINARY_REVIEW', 'INVESTIGATION', 'AWAITING_RESPONSE', 'IHADR', 'PROSECUTION_REVIEW', 'CLOSED']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().regex(ID_PATTERN).optional(),
});
const createBody = z.object({
  title: z.string().trim().min(5).max(180),
  complainantName: z.string().trim().min(2).max(120),
  complainantEmail: z.string().trim().toLowerCase().email().max(254).optional(),
  advocateName: z.string().trim().min(2).max(120),
  firmName: z.string().trim().max(160).optional(),
  category: z.string().trim().min(2).max(100),
  allegationDetails: z.string().trim().min(20).max(10_000),
}).strict();

async function nextReference(tx: Tx): Promise<string> {
  const year = new Date().getFullYear();
  const key = `case-ref-${year}`;
  const c = await tx.counter.upsert({ where: { key }, create: { key, value: 1 }, update: { value: { increment: 1 } } });
  return `ACC-${year}-${String(c.value).padStart(4, '0')}`;
}

export function caseRoutes(_env: Env, db: Db, audit: AuditService): Router {
  const r = Router();

  r.get('/', requirePermission(audit, 'case:read'), async (req, res, next) => {
    try {
      const actor = req.auth!.user;
      const q = listQuery.parse(req.query);
      const rows = await db.caseRecord.findMany({
        where: scopedCaseWhere(actor, q.status ? { status: q.status } : {}),
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        // Register view is deliberately minimal: no allegation text, no complainant contact data.
        select: { id: true, reference: true, title: true, category: true, status: true, priority: true, updatedAt: true, assignedTo: { select: { fullName: true } } },
      });
      const page = rows.slice(0, q.limit);
      await audit.record({ actor: actorOf(req), action: 'CASE_LIST', entityType: 'CaseRecord', requestId: req.requestId, ip: clientIp(req), metadata: { returned: page.length } });
      res.json({ items: page, nextCursor: rows.length > q.limit ? page[page.length - 1]!.id : null });
    } catch (e) {
      next(e);
    }
  });

  r.get('/:id', requirePermission(audit, 'case:read'), async (req, res, next) => {
    try {
      const actor = req.auth!.user;
      const { id } = idParam.parse(req.params);
      const row = await db.caseRecord.findFirst({
        where: scopedCaseWhere(actor, { id }),
        include: {
          evidence: { select: { id: true, fileName: true, mimeType: true, sha256: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
          timeline: { orderBy: { eventDate: 'asc' } },
          assignedTo: { select: { fullName: true } },
        },
      });
      if (!row || !canAccessCase(actor, row)) {
        await audit.record({ actor: actorOf(req), action: 'CASE_VIEW', entityType: 'CaseRecord', entityId: id, outcome: 'DENIED', requestId: req.requestId, ip: clientIp(req) });
        throw notFound('Case');
      }
      await audit.record({ actor: actorOf(req), action: 'CASE_VIEW', entityType: 'CaseRecord', entityId: id, requestId: req.requestId, ip: clientIp(req) });
      res.json(row);
    } catch (e) {
      next(e);
    }
  });

  r.post('/', requirePermission(audit, 'case:create'), async (req, res, next) => {
    try {
      const actor = req.auth!.user;
      const input = createBody.parse(req.body);
      const created = await db.$transaction(async (tx) => {
        const reference = await nextReference(tx);
        const c = await tx.caseRecord.create({
          data: { ...input, reference, createdById: actor.id, timeline: { create: { eventType: 'COMPLAINT_RECEIVED', description: 'Complaint received and registered.' } } },
          select: { id: true, reference: true, status: true, createdAt: true },
        });
        await audit.record({ actor: actorOf(req), action: 'CASE_CREATE', entityType: 'CaseRecord', entityId: c.id, requestId: req.requestId, ip: clientIp(req), metadata: { reference } }, tx);
        return c;
      });
      res.status(201).json(created);
    } catch (e) {
      next(e);
    }
  });

  return r;
}
