import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { badRequest } from '../../lib/errors.js';
import { actorOf, clientIp } from '../../middleware/context.js';
import { limiter } from '../../middleware/security.js';
import { ID_PATTERN, REFERENCE_PATTERN } from '../cases/access.js';
import { STAFF_TASKS } from './agents.js';
import type { AIGateway } from './gateway.js';

const runBody = z.object({
  task: z.enum(STAFF_TASKS),
  prompt: z.string().trim().min(8).max(4_000),
  caseId: z.string().regex(ID_PATTERN).optional(),
  caseReference: z.string().regex(REFERENCE_PATTERN).optional(),
  language: z.enum(['en', 'sw']).optional(),
}).strict().refine((b) => !(b.caseId && b.caseReference), { message: 'Provide caseId or caseReference, not both' });

const reviewBody = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), note: z.string().trim().max(1_000).optional() }).strict();
const idParam = z.object({ id: z.string().regex(ID_PATTERN) });
const listQuery = z.object({ caseId: z.string().regex(ID_PATTERN).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });
const IDEMPOTENCY = /^[A-Za-z0-9_-]{8,64}$/;

/** Mounted behind authenticate + requireAuth + CSRF. Permission checks live in the gateway. */
export function aiRoutes(_env: Env, gateway: AIGateway): Router {
  const r = Router();
  const perUser = limiter({ windowMs: 60_000, limit: 10, code: 'AI_RATE_LIMITED', message: 'Too many AI requests. Slow down.', key: (req) => req.auth?.user.id ?? req.ip ?? 'anon' });
  const meta = (req: Parameters<typeof actorOf>[0]) => ({ requestId: req.requestId, ip: clientIp(req) });

  r.get('/agents', (req, res) => res.json({ agents: gateway.tasksFor(req.auth!.user.role) }));

  r.post('/run', perUser, async (req, res, next) => {
    try {
      const body = runBody.parse(req.body);
      const key = req.header('idempotency-key');
      if (key !== undefined && !IDEMPOTENCY.test(key)) throw badRequest('BAD_IDEMPOTENCY_KEY', 'Idempotency-Key must be 8-64 characters of A-Z a-z 0-9 _ -.');
      const { dto, replayed } = await gateway.run(actorOf(req)!, { ...body, idempotencyKey: key }, meta(req));
      if (replayed) res.setHeader('Idempotent-Replayed', 'true');
      res.status(replayed ? 200 : 201).json(dto);
    } catch (e) {
      next(e);
    }
  });

  r.get('/runs', async (req, res, next) => {
    try {
      const q = listQuery.parse(req.query);
      res.json({ items: await gateway.listRuns(actorOf(req)!, q, meta(req)) });
    } catch (e) {
      next(e);
    }
  });

  r.get('/runs/:id', async (req, res, next) => {
    try {
      res.json(await gateway.getRun(actorOf(req)!, idParam.parse(req.params).id, meta(req)));
    } catch (e) {
      next(e);
    }
  });

  r.post('/runs/:id/review', async (req, res, next) => {
    try {
      res.json(await gateway.review(actorOf(req)!, idParam.parse(req.params).id, reviewBody.parse(req.body), meta(req)));
    } catch (e) {
      next(e);
    }
  });

  return r;
}

const publicBody = z.object({ question: z.string().trim().min(5).max(600), language: z.enum(['en', 'sw']).default('en') }).strict();

/** Anonymous, strictly rate-limited, no case data, approved public guidance only. */
export function publicRoutes(env: Env, gateway: AIGateway): Router {
  const r = Router();
  if (!env.AI_PUBLIC_ASSISTANT_ENABLED) return r;
  const perIp = limiter({ windowMs: 60_000, limit: 6, code: 'PUBLIC_RATE_LIMITED', message: 'Too many questions. Please wait a minute.' });
  r.post('/assistant', perIp, async (req, res, next) => {
    try {
      res.json(await gateway.publicAssist(publicBody.parse(req.body), { requestId: req.requestId, ip: clientIp(req) }));
    } catch (e) {
      next(e);
    }
  });
  return r;
}
