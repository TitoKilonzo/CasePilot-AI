import cors from 'cors';
import express, { type Express } from 'express';
import type { Env } from './config/env.js';
import type { Db } from './db.js';
import type { Logger } from './lib/logger.js';
import { authenticate, requireAuth } from './middleware/auth.js';
import { requestContext } from './middleware/context.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { limiter, noStore, originGuard, requireCsrf, requireJsonBody, securityHeaders } from './middleware/security.js';
import { AuditService } from './modules/audit/audit.js';
import { auditRoutes } from './modules/audit/routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { authRoutes } from './modules/auth/routes.js';
import { caseRoutes } from './modules/cases/routes.js';
import { AIBudget, PublicBudget } from './modules/ai/budget.js';
import { AIGateway } from './modules/ai/gateway.js';
import type { AIProvider } from './modules/ai/provider.js';
import { aiRoutes, publicRoutes } from './modules/ai/routes.js';

export interface AppDeps { env: Env; db: Db; log: Logger; provider: AIProvider }

export function createApp({ env, db, log, provider }: AppDeps): { app: Express; auth: AuthService; audit: AuditService; gateway: AIGateway } {
  const audit = new AuditService(db);
  const auth = new AuthService(env, db, audit);
  const gateway = new AIGateway({ env, db, audit, provider, budget: new AIBudget(env, db), publicBudget: new PublicBudget(env.AI_PUBLIC_DAILY_LIMIT), log });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestContext(log));
  app.use(securityHeaders(env));
  app.use(noStore);
  // Same-origin deployment (reverse proxy / Vercel rewrite) needs no CORS; allow-list kept for split-origin dev.
  app.use(cors({ origin: env.webOrigins, credentials: true, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'], maxAge: 600 }));
  app.use('/api', limiter({ windowMs: 60_000, limit: 300, code: 'RATE_LIMITED', message: 'Too many requests.' }));
  app.use(express.json({ limit: '64kb', strict: true }));
  app.use(requireJsonBody);
  app.use(originGuard(env));

  // Liveness / readiness: minimal, unauthenticated, no configuration disclosure.
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/ready', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use(authenticate(env, auth));
  app.use('/api/public', publicRoutes(env, gateway));
  app.use('/api/auth', requireCsrf(env), authRoutes(env, auth));

  const protectedChain = [requireAuth(env), requireCsrf(env)];
  app.use('/api/cases', ...protectedChain, caseRoutes(env, db, audit));
  app.use('/api/ai', ...protectedChain, aiRoutes(env, gateway));
  app.use('/api/audit', ...protectedChain, auditRoutes(db, audit));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, auth, audit, gateway };
}
