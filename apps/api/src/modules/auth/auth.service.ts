import type { UserRole } from '@prisma/client';
import type { Env } from '../../config/env.js';
import type { Db } from '../../db.js';
import { AppError, badRequest, conflict } from '../../lib/errors.js';
import { decryptField, encryptField, hashPassword, randomToken, sha256Hex, verifyPassword } from '../../lib/crypto.js';
import { generateSecret, otpauthUri, verifyTotp } from '../../lib/totp.js';
import type { AuditService } from '../audit/audit.js';
import type { AuthContext } from '../../middleware/context.js';
import { validatePassword } from './password-policy.js';

const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const TOUCH_MS = 60_000;

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email, password or verification code.');

export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly env: Env,
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** Constant-ish work for unknown/locked accounts so response timing doesn't reveal existence. */
  private dummy() {
    this.dummyHash ??= hashPassword('not-a-real-password-for-timing', this.env.PASSWORD_SCRYPT_LOG2_N);
    return this.dummyHash;
  }

  hash(password: string) {
    return hashPassword(password, this.env.PASSWORD_SCRYPT_LOG2_N);
  }

  async createUser(input: { email: string; fullName: string; role: UserRole; password: string; mustChangePassword?: boolean }) {
    const email = input.email.trim().toLowerCase();
    const problems = validatePassword(input.password, { email, fullName: input.fullName });
    if (problems.length) throw badRequest('WEAK_PASSWORD', problems.join(' '));
    return this.db.user.create({
      data: {
        email,
        fullName: input.fullName,
        role: input.role,
        passwordHash: await this.hash(input.password),
        mustChangePassword: input.mustChangePassword ?? true,
      },
      select: { id: true, email: true, role: true },
    });
  }

  async login(input: { email: string; password: string; totp?: string }, meta: RequestMeta) {
    const email = input.email.trim().toLowerCase();
    const user = await this.db.user.findUnique({ where: { email } });
    const now = new Date();
    const emailHash = sha256Hex(email).slice(0, 16);

    const fail = async (reason: string, actor?: { id: string; role: string }): Promise<never> => {
      await this.audit.record({ actor, action: 'AUTH_LOGIN_FAILED', entityType: 'User', entityId: actor?.id ?? null, outcome: 'DENIED', requestId: meta.requestId, ip: meta.ip, metadata: { reason, emailHash } });
      throw invalidCredentials();
    };

    if (!user || !user.active) {
      await verifyPassword(input.password, await this.dummy());
      return fail('UNKNOWN_OR_INACTIVE');
    }
    const actor = { id: user.id, role: user.role };
    if (user.lockedUntil && user.lockedUntil > now) {
      await verifyPassword(input.password, await this.dummy());
      return fail('LOCKED', actor);
    }

    const passwordOk = await verifyPassword(input.password, user.passwordHash);
    let mfaOk = !user.mfaEnabled;
    if (passwordOk && user.mfaEnabled) {
      if (!input.totp) throw new AppError(401, 'MFA_REQUIRED', 'A verification code is required.');
      const secret = decryptField(user.mfaSecretEnc ?? '', this.env.encryptionKey, `mfa:${user.id}`);
      const step = verifyTotp(secret, input.totp);
      if (step !== null) {
        // Atomic replay protection: a time-step can be accepted exactly once.
        const claimed = await this.db.user.updateMany({
          where: { id: user.id, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] },
          data: { mfaLastStep: step },
        });
        mfaOk = claimed.count === 1;
      } else {
        mfaOk = false;
      }
    }

    if (!passwordOk || !mfaOk) {
      const updated = await this.db.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true } });
      if (updated.failedLogins >= MAX_FAILED) {
        await this.db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) } });
        await this.audit.record({ actor, action: 'AUTH_ACCOUNT_LOCKED', entityType: 'User', entityId: user.id, outcome: 'DENIED', requestId: meta.requestId, ip: meta.ip });
      }
      return fail(passwordOk ? 'BAD_TOTP' : 'BAD_PASSWORD', actor);
    }

    const token = randomToken(32);
    const session = await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: now } });
      const s = await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: sha256Hex(token),
          mfaVerified: user.mfaEnabled,
          expiresAt: new Date(now.getTime() + this.env.SESSION_ABSOLUTE_HOURS * 3_600_000),
          ipAddress: meta.ip,
          userAgent: meta.userAgent?.slice(0, 200) ?? null,
        },
      });
      await this.audit.record({ actor, action: 'AUTH_LOGIN_SUCCESS', entityType: 'Session', entityId: s.id, requestId: meta.requestId, ip: meta.ip }, tx);
      return s;
    });

    return {
      token,
      sessionId: session.id,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, mfaEnabled: user.mfaEnabled, mustChangePassword: user.mustChangePassword },
    };
  }

  /** Resolve an opaque cookie token into an auth context, enforcing idle + absolute expiry. */
  async authenticate(token: string): Promise<AuthContext | null> {
    if (token.length < 32 || token.length > 128) return null;
    const s = await this.db.session.findUnique({ where: { tokenHash: sha256Hex(token) }, include: { user: true } });
    const now = Date.now();
    if (!s || s.revokedAt || s.expiresAt.getTime() <= now || !s.user.active) return null;
    if (now - s.lastSeenAt.getTime() > this.env.SESSION_IDLE_MINUTES * 60_000) return null;
    if (s.user.mfaEnabled && !s.mfaVerified) return null;
    if (now - s.lastSeenAt.getTime() > TOUCH_MS) {
      await this.db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date(now) } }).catch(() => undefined);
    }
    const u = s.user;
    return {
      user: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, mfaEnabled: u.mfaEnabled, mustChangePassword: u.mustChangePassword },
      session: { id: s.id, mfaVerified: s.mfaVerified },
    };
  }

  async logout(ctx: AuthContext, meta: RequestMeta) {
    await this.db.session.updateMany({ where: { id: ctx.session.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ actor: { id: ctx.user.id, role: ctx.user.role }, action: 'AUTH_LOGOUT', entityType: 'Session', entityId: ctx.session.id, requestId: meta.requestId, ip: meta.ip });
  }

  async changePassword(ctx: AuthContext, current: string, next: string, meta: RequestMeta) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (!(await verifyPassword(current, user.passwordHash))) {
      await this.audit.record({ actor: { id: user.id, role: user.role }, action: 'AUTH_PASSWORD_CHANGE', entityType: 'User', entityId: user.id, outcome: 'DENIED', requestId: meta.requestId, ip: meta.ip, metadata: { reason: 'BAD_CURRENT' } });
      throw invalidCredentials();
    }
    const problems = validatePassword(next, { email: user.email, fullName: user.fullName });
    if (await verifyPassword(next, user.passwordHash)) problems.push('Choose a password you have not used before.');
    if (problems.length) throw badRequest('WEAK_PASSWORD', problems.join(' '));
    const passwordHash = await this.hash(next);
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } });
      // A credential change kills every other session (stolen-cookie recovery).
      await tx.session.updateMany({ where: { userId: user.id, id: { not: ctx.session.id }, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actor: { id: user.id, role: user.role }, action: 'AUTH_PASSWORD_CHANGE', entityType: 'User', entityId: user.id, requestId: meta.requestId, ip: meta.ip }, tx);
    });
  }

  async mfaSetup(ctx: AuthContext) {
    if (ctx.user.mfaEnabled) throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled.');
    const secret = generateSecret();
    await this.db.user.update({ where: { id: ctx.user.id }, data: { mfaSecretEnc: encryptField(secret, this.env.encryptionKey, `mfa:${ctx.user.id}`) } });
    return { secret, otpauthUri: otpauthUri(secret, ctx.user.email) };
  }

  async mfaConfirm(ctx: AuthContext, code: string, meta: RequestMeta) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (user.mfaEnabled) throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled.');
    if (!user.mfaSecretEnc) throw badRequest('MFA_NOT_STARTED', 'Start two-factor setup first.');
    const step = verifyTotp(decryptField(user.mfaSecretEnc, this.env.encryptionKey, `mfa:${user.id}`), code);
    if (step === null) {
      await this.audit.record({ actor: { id: user.id, role: user.role }, action: 'AUTH_MFA_ENABLE', entityType: 'User', entityId: user.id, outcome: 'DENIED', requestId: meta.requestId, ip: meta.ip });
      throw badRequest('BAD_TOTP', 'The verification code is not correct.');
    }
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaLastStep: step } });
      await tx.session.update({ where: { id: ctx.session.id }, data: { mfaVerified: true } });
      await this.audit.record({ actor: { id: user.id, role: user.role }, action: 'AUTH_MFA_ENABLE', entityType: 'User', entityId: user.id, requestId: meta.requestId, ip: meta.ip }, tx);
    });
  }

  async purgeExpiredSessions() {
    const cutoff = new Date(Date.now() - 7 * 86_400_000);
    const r = await this.db.session.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } });
    return r.count;
  }
}
