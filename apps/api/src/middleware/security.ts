import type { NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit, { type Options } from 'express-rate-limit';
import helmet from 'helmet';
import type { Env } from '../config/env.js';
import { AppError, tooMany } from '../lib/errors.js';
import { hmacB64, safeEqual } from '../lib/crypto.js';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** API-only security headers: nothing here should ever be rendered as a document. */
export const securityHeaders = (env: Env): RequestHandler =>
  helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: env.isProd ? { maxAge: 63_072_000, includeSubDomains: true, preload: true } : false,
  });

/** Responses can contain confidential case data — forbid every cache. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
};

/**
 * Cross-site request defence, layer 1. Layer 2 is the SameSite=Strict cookie, layer 3 the
 * per-session CSRF token. A browser always sends Origin on cross-origin unsafe requests.
 */
export const originGuard = (env: Env): RequestHandler => (req, _res, next) => {
  if (!UNSAFE.has(req.method)) return next();
  const origin = req.header('origin');
  if (origin !== undefined && !env.webOrigins.includes(origin)) {
    return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Cross-origin request blocked.'));
  }
  if (origin === undefined && req.header('sec-fetch-site') === 'cross-site') {
    return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Cross-origin request blocked.'));
  }
  next();
};

/** Unsafe methods that carry a body must be JSON — blocks form-encoded / text/plain CSRF vectors. */
export const requireJsonBody: RequestHandler = (req, _res, next) => {
  if (!UNSAFE.has(req.method)) return next();
  const len = Number(req.header('content-length') ?? 0);
  const hasBody = len > 0 || req.header('transfer-encoding') !== undefined;
  if (hasBody && !req.is('application/json')) {
    return next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.'));
  }
  next();
};

export const csrfTokenFor = (env: Env, sessionId: string) => hmacB64(env.SESSION_SECRET, `csrf:${sessionId}`);

/** Synchronizer-style token bound to the session id (HMAC), required on every unsafe request. */
export const requireCsrf = (env: Env): RequestHandler => (req, _res, next) => {
  if (!UNSAFE.has(req.method) || !req.auth) return next();
  const given = req.header('x-csrf-token') ?? '';
  if (!given || !safeEqual(given, csrfTokenFor(env, req.auth.session.id))) {
    return next(new AppError(403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token.'));
  }
  next();
};

export function limiter(opts: { windowMs: number; limit: number; code: string; message: string; key?: (req: Request) => string }): RequestHandler {
  const options: Partial<Options> = {
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req: Request, _res: Response, next: NextFunction, o: Options) => {
      next(tooMany(opts.code, opts.message, Math.ceil(o.windowMs / 1000)));
    },
  };
  if (opts.key) options.keyGenerator = (req) => opts.key!(req);
  return rateLimit(options);
}
