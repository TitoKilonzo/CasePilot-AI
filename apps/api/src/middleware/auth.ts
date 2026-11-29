import type { RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import type { AuditService } from '../modules/audit/audit.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { can, type Permission } from '../modules/auth/policy.js';
import { actorOf, clientIp } from './context.js';

export const cookieName = (env: Env) => (env.isProd ? '__Host-cp_session' : 'cp_session');

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** Populates `req.auth` when a valid session cookie is present. Never rejects by itself. */
export const authenticate = (env: Env, auth: AuthService): RequestHandler => async (req, _res, next) => {
  try {
    const token = readCookie(req.header('cookie'), cookieName(env));
    if (token) req.auth = (await auth.authenticate(token)) ?? undefined;
    next();
  } catch (e) {
    next(e);
  }
};

/**
 * Gate for protected routes. By default also blocks sessions that still owe a forced password
 * change or mandatory MFA enrolment, so those cannot be skipped by calling APIs directly.
 */
export const requireAuth = (env: Env, opts: { partial?: boolean } = {}): RequestHandler => (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  if (!opts.partial) {
    if (req.auth.user.mustChangePassword) return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must change your password before continuing.'));
    if (env.MFA_REQUIRED && !req.auth.user.mfaEnabled) return next(new AppError(403, 'MFA_ENROLLMENT_REQUIRED', 'You must enable two-factor authentication before continuing.'));
  }
  next();
};

/** RBAC gate. Denials are audited — repeated denials are an insider/compromised-account signal. */
export const requirePermission = (audit: AuditService, permission: Permission): RequestHandler => async (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  if (can(req.auth.user.role, permission)) return next();
  try {
    await audit.record({ actor: actorOf(req), action: 'AUTHZ_DENIED', entityType: 'Route', entityId: req.baseUrl, outcome: 'DENIED', requestId: req.requestId, ip: clientIp(req), metadata: { permission } });
  } catch (e) {
    return next(e);
  }
  next(forbidden());
};
