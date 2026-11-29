import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { cookieName, requireAuth } from '../../middleware/auth.js';
import { clientIp } from '../../middleware/context.js';
import { csrfTokenFor, limiter } from '../../middleware/security.js';
import type { AuthService, RequestMeta } from './auth.service.js';

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
  totp: z.string().regex(/^\d{6}$/).optional(),
}).strict();
const passwordBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(1).max(128) }).strict();
const totpBody = z.object({ totp: z.string().regex(/^\d{6}$/) }).strict();

const metaOf = (req: Request): RequestMeta => ({ ip: clientIp(req), userAgent: req.header('user-agent') ?? null, requestId: req.requestId });

export function authRoutes(env: Env, auth: AuthService): Router {
  const r = Router();
  const guard = requireAuth(env, { partial: true });
  const strict = limiter({ windowMs: 15 * 60_000, limit: env.AUTH_RATE_LIMIT_PER_15MIN, code: 'AUTH_RATE_LIMITED', message: 'Too many attempts. Try again later.' });

  const profile = (req: Request) => {
    const u = req.auth!.user;
    return {
      user: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, mfaEnabled: u.mfaEnabled },
      csrfToken: csrfTokenFor(env, req.auth!.session.id),
      passwordChangeRequired: u.mustChangePassword,
      mfaEnrollmentRequired: env.MFA_REQUIRED && !u.mfaEnabled,
    };
  };

  r.post('/login', strict, async (req, res, next) => {
    try {
      const body = loginBody.parse(req.body);
      const result = await auth.login(body, metaOf(req));
      res.cookie(cookieName(env), result.token, {
        httpOnly: true,
        secure: env.isProd,
        sameSite: 'strict',
        path: '/',
        maxAge: env.SESSION_ABSOLUTE_HOURS * 3_600_000,
      });
      req.auth = { user: result.user, session: { id: result.sessionId, mfaVerified: result.user.mfaEnabled } };
      res.json(profile(req));
    } catch (e) {
      next(e);
    }
  });

  r.get('/me', guard, (req, res) => res.json(profile(req)));

  r.post('/logout', guard, async (req, res, next) => {
    try {
      await auth.logout(req.auth!, metaOf(req));
      res.clearCookie(cookieName(env), { httpOnly: true, secure: env.isProd, sameSite: 'strict', path: '/' });
      res.status(204).end();
    } catch (e) {
      next(e);
    }
  });

  r.post('/password', guard, strict, async (req: Request, res: Response, next) => {
    try {
      const b = passwordBody.parse(req.body);
      await auth.changePassword(req.auth!, b.currentPassword, b.newPassword, metaOf(req));
      req.auth!.user.mustChangePassword = false;
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  r.post('/mfa/setup', guard, strict, async (req, res, next) => {
    try {
      res.json(await auth.mfaSetup(req.auth!));
    } catch (e) {
      next(e);
    }
  });

  r.post('/mfa/confirm', guard, strict, async (req, res, next) => {
    try {
      await auth.mfaConfirm(req.auth!, totpBody.parse(req.body).totp, metaOf(req));
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
