import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { canonicalJson, decryptField, encryptField, hashPassword, verifyPassword } from '../src/lib/crypto.js';
import { base32Encode, hotp, otpauthUri, verifyTotp } from '../src/lib/totp.js';
import { validatePassword } from '../src/modules/auth/password-policy.js';
import { redactForLog } from '../src/lib/logger.js';

const prodBase = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@db.example.com/x?sslmode=require', WEB_ORIGIN: 'https://app.example.com',
  SESSION_SECRET: 'x'.repeat(40), DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'), TRUST_PROXY: '1',
};

describe('env: production fails closed', () => {
  it('accepts a sound production config', () => {
    const e = loadEnv(prodBase);
    expect(e.MFA_REQUIRED).toBe(true);
    expect(e.aiLive).toBe(false);
  });
  it.each([
    ['default session secret', { SESSION_SECRET: 'development-only-change-this-secret-32chars' }],
    ['default encryption key', { DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') }],
    ['MFA disabled', { MFA_REQUIRED: 'false' }],
    ['no proxy hop count', { TRUST_PROXY: '0' }],
    ['http origin', { WEB_ORIGIN: 'http://app.example.com' }],
    ['db without TLS', { DATABASE_URL: 'postgresql://u:p@db.example.com/x' }],
    ['partial AI config', { AI_API_KEY: 'k' }],
    ['live AI without data-processing approval', { AI_API_KEY: 'k', AI_MODEL: 'm' }],
    ['AI base URL http', { AI_API_KEY: 'k', AI_MODEL: 'm', AI_DATA_PROCESSING_APPROVED: 'true', AI_BASE_URL: 'http://api.vendor.com/v1' }],
    ['AI base URL private (SSRF)', { AI_API_KEY: 'k', AI_MODEL: 'm', AI_DATA_PROCESSING_APPROVED: 'true', AI_BASE_URL: 'https://169.254.169.254/v1' }],
    ['AI base URL localhost', { AI_API_KEY: 'k', AI_MODEL: 'm', AI_DATA_PROCESSING_APPROVED: 'true', AI_BASE_URL: 'https://localhost/v1' }],
  ])('rejects %s', (_n, over) => {
    expect(() => loadEnv({ ...prodBase, ...over })).toThrow(/Invalid configuration/);
  });
  it('accepts approved live AI on an https public host', () => {
    const e = loadEnv({ ...prodBase, AI_API_KEY: 'k', AI_MODEL: 'm', AI_DATA_PROCESSING_APPROVED: 'true', AI_BASE_URL: 'https://api.vendor.com/v1' });
    expect(e.aiLive).toBe(true);
  });
  it('rejects a malformed encryption key', () => {
    expect(() => loadEnv({ ...prodBase, DATA_ENCRYPTION_KEY: 'short' })).toThrow(/32 random bytes/);
  });
});

describe('crypto', () => {
  it('hashes and verifies passwords, rejecting wrong ones and malformed hashes', async () => {
    const h = await hashPassword('Correct-Horse-Battery-9', 12);
    expect(h.startsWith('scrypt$12$')).toBe(true);
    expect(await verifyPassword('Correct-Horse-Battery-9', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
    expect(await verifyPassword('x', 'DEMO-ONLY-NOT-A-LOGIN-CREDENTIAL')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$99$8$2$AA$AA')).toBe(false);
  });
  it('encrypts fields with AAD binding', () => {
    const key = Buffer.alloc(32, 1);
    const ct = encryptField('JBSWY3DPEHPK3PXP', key, 'mfa:u1');
    expect(decryptField(ct, key, 'mfa:u1')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptField(ct, key, 'mfa:u2')).toThrow();
    expect(() => decryptField(ct, Buffer.alloc(32, 2), 'mfa:u1')).toThrow();
    expect(() => decryptField(ct.slice(0, -2) + 'AA', key, 'mfa:u1')).toThrow();
  });
  it('canonicalises JSON independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }));
  });
});

describe('totp (RFC 6238 / 4226 vectors)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('matches RFC 4226 HOTP vectors', () => {
    expect([0, 1, 2, 3].map((c) => hotp(secret, c))).toEqual(['755224', '287082', '359152', '969429']);
  });
  it('matches the RFC 6238 SHA-1 vector at T=59s (counter 1)', () => {
    expect(hotp(secret, 1)).toBe('287082');
    expect(verifyTotp(secret, '287082', 59_000)).toBe(1);
  });
  it('tolerates ±1 step of skew but not more, and rejects malformed codes', () => {
    const t = 1_000_000_000_000;
    const step = Math.floor(t / 30_000);
    expect(verifyTotp(secret, hotp(secret, step - 1), t)).toBe(step - 1);
    expect(verifyTotp(secret, hotp(secret, step + 2), t)).toBeNull();
    expect(verifyTotp(secret, '12345', t)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', t)).toBeNull();
  });
  it('builds an otpauth URI', () => expect(otpauthUri(secret, 'a@b.c')).toMatch(/^otpauth:\/\/totp\/.+secret=/));
});

describe('password policy', () => {
  it('rejects short, common, repeated and identity-derived passwords', () => {
    const ctx = { email: 'grace.mwangi@example.test', fullName: 'Grace Mwangi' };
    expect(validatePassword('short', ctx)).not.toEqual([]);
    expect(validatePassword('password1234', ctx)).not.toEqual([]);
    expect(validatePassword('aaaaaaaaaaaaaa', ctx)).not.toEqual([]);
    expect(validatePassword('xxgrace.mwangixx9!', ctx)).not.toEqual([]);
    expect(validatePassword('Correct-Horse-Battery-9', ctx)).toEqual([]);
  });
});

describe('logger redaction', () => {
  it('redacts sensitive keys and truncates long strings', () => {
    const out = redactForLog({ password: 'x', nested: { authorization: 'Bearer y', prompt: 'secret case text', ok: 1 }, long: 'a'.repeat(500) }) as any;
    expect(out.password).toBe('[redacted]');
    expect(out.nested.authorization).toBe('[redacted]');
    expect(out.nested.prompt).toBe('[redacted]');
    expect(out.nested.ok).toBe(1);
    expect(out.long.length).toBeLessThan(330);
  });
});
