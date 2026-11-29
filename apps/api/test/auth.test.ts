import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hotp, stepAt } from '../src/lib/totp.js';
import { harness, login, makeUser, PASSWORD, resetDb, type Harness } from './helpers.js';

let h: Harness;
beforeAll(() => { h = harness({ AUTH_RATE_LIMIT_PER_15MIN: '1000' }); });
afterAll(async () => { await h.db.$disconnect(); });
beforeEach(async () => { await resetDb(h.db); });

describe('login & session cookie', () => {
  it('issues an HttpOnly, SameSite=Strict, opaque session and never returns secrets', async () => {
    const u = await makeUser(h, 'CASE_OFFICER');
    const res = await request(h.app.app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/^cp_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|scrypt|mfaSecret/);
    const stored = await h.db.session.findFirstOrThrow();
    expect(cookie).not.toContain(stored.tokenHash); // only a hash is stored
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives identical responses for unknown users and wrong passwords (no enumeration)', async () => {
    const u = await makeUser(h, 'CASE_OFFICER');
    const a = await request(h.app.app).post('/api/auth/login').send({ email: u.email, password: 'Wrong-Password-123' });
    const b = await request(h.app.app).post('/api/auth/login').send({ email: 'nobody@example.test', password: 'Wrong-Password-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.code).toBe(b.body.error.code);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('locks the account after repeated failures, even for the right password, and audits it', async () => {
    const u = await makeUser(h, 'CASE_OFFICER');
    for (let i = 0; i < 5; i++) await request(h.app.app).post('/api/auth/login').send({ email: u.email, password: 'Nope-Nope-Nope-1' });
    const res = await request(h.app.app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    expect(res.status).toBe(401);
    expect(await h.db.auditEvent.count({ where: { action: 'AUTH_ACCOUNT_LOCKED' } })).toBe(1);
  });

  it('rejects unknown body fields and malformed JSON safely', async () => {
    const r1 = await request(h.app.app).post('/api/auth/login').send({ email: 'a@b.co', password: 'x', isAdmin: true });
    expect(r1.status).toBe(400);
    const r2 = await request(h.app.app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(r2.status).toBe(400);
    expect(r2.body.error.code).toBe('MALFORMED_JSON');
    expect(JSON.stringify(r2.body)).not.toMatch(/at \w+|node_modules|SyntaxError/);
  });

  it('rate-limits login attempts per client', async () => {
    const h2 = harness();
    try {
      let last = 0;
      for (let i = 0; i < 22; i++) last = (await request(h2.app.app).post('/api/auth/login').send({ email: 'x@y.co', password: 'bad' })).status;
      expect(last).toBe(429);
    } finally { await h2.db.$disconnect(); }
  });
});

describe('request hardening', () => {
  it('unauthenticated access to protected APIs is refused', async () => {
    for (const [m, url] of [['get', '/api/cases'], ['get', '/api/cases/abc'], ['post', '/api/ai/run'], ['get', '/api/audit'], ['get', '/api/ai/runs']] as const) {
      const res = await request(h.app.app)[m](url);
      expect(res.status, `${m} ${url}`).toBe(401);
    }
  });

  it('requires a valid CSRF token on every unsafe authenticated request', async () => {
    const u = await makeUser(h, 'REGISTRY_OFFICER');
    const s = await login(h, u);
    const body = { title: 'Failure to account', complainantName: 'Jane Doe', advocateName: 'John Roe', category: 'Fees', allegationDetails: 'Synthetic allegation text that is long enough.' };
    expect((await s.agent.post('/api/cases').send(body)).body.error.code).toBe('CSRF_TOKEN_INVALID');
    expect((await s.agent.post('/api/cases').set('X-CSRF-Token', 'forged').send(body)).status).toBe(403);
    expect((await s.post('/api/cases', body)).status).toBe(201);
  });

  it('CSRF token is bound to the session (another user\'s token is useless)', async () => {
    const a = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    const b = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    const res = await a.agent.post('/api/cases').set('X-CSRF-Token', b.csrf).send({});
    expect(res.status).toBe(403);
  });

  it('blocks cross-origin unsafe requests and non-JSON bodies', async () => {
    const s = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    const evil = await s.agent.post('/api/cases').set('Origin', 'https://evil.example').set('X-CSRF-Token', s.csrf).send({});
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    const form = await s.agent.post('/api/cases').set('X-CSRF-Token', s.csrf).type('form').send('title=x');
    expect(form.status).toBe(415);
    const siteHdr = await s.agent.post('/api/cases').set('Sec-Fetch-Site', 'cross-site').set('X-CSRF-Token', s.csrf).send({});
    expect(siteHdr.status).toBe(403);
  });

  it('sets API security headers and forbids caching', async () => {
    const res = await request(h.app.app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.body).toEqual({ status: 'ok' }); // no config disclosure
  });

  it('does not echo attacker input in validation errors or leak internals on 500s', async () => {
    const s = await login(h, await makeUser(h, 'CASE_OFFICER'));
    const res = await s.post('/api/ai/run', { task: '<script>alert(1)</script>', prompt: 'x' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('script');
    const bad = await s.get('/api/cases/not-a-valid-id');
    expect(bad.status).toBe(400);
  });

  it('does not allow unlisted CORS origins', async () => {
    const res = await request(h.app.app).get('/api/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('session lifecycle', () => {
  it('logout revokes the session server-side', async () => {
    const s = await login(h, await makeUser(h, 'CASE_OFFICER'));
    expect((await s.get('/api/cases')).status).toBe(200);
    expect((await s.post('/api/auth/logout')).status).toBe(204);
    expect((await s.get('/api/cases')).status).toBe(401);
  });

  it('expires idle sessions and sessions of deactivated users', async () => {
    const u = await makeUser(h, 'CASE_OFFICER');
    const s = await login(h, u);
    await h.db.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await s.get('/api/cases')).status).toBe(401);
    const s2 = await login(h, u);
    expect((await s2.get('/api/cases')).status).toBe(200);
    await h.db.user.update({ where: { id: u.id }, data: { active: false } });
    expect((await s2.get('/api/cases')).status).toBe(401);
  });

  it('expires sessions at the absolute lifetime', async () => {
    const s = await login(h, await makeUser(h, 'CASE_OFFICER'));
    await h.db.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await s.get('/api/cases')).status).toBe(401);
  });

  it('forces a password change before any data access; change revokes other sessions', async () => {
    const u = await makeUser(h, 'CASE_OFFICER');
    await h.db.user.update({ where: { id: u.id }, data: { mustChangePassword: true } });
    const s = await login(h, u);
    const other = await login(h, u);
    const blocked = await s.get('/api/cases');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await s.post('/api/auth/password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    expect((await s.post('/api/auth/password', { currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400); // reuse
    expect((await s.post('/api/auth/password', { currentPassword: 'wrong', newPassword: 'Another-Strong-Pass-77' })).status).toBe(401);
    expect((await s.post('/api/auth/password', { currentPassword: PASSWORD, newPassword: 'Another-Strong-Pass-77' })).status).toBe(200);
    expect((await s.get('/api/cases')).status).toBe(200);
    expect((await other.get('/api/cases')).status).toBe(401); // stolen/other session killed
  });
});

describe('MFA (TOTP)', () => {
  it('enforces enrolment, then requires a fresh code at login and rejects replays', async () => {
    const hm = harness({ MFA_REQUIRED: 'true', AUTH_RATE_LIMIT_PER_15MIN: '1000' });
    try {
      const u = await makeUser(hm, 'CASE_OFFICER');
      const s = await login(hm, u);
      const gated = await s.get('/api/cases');
      expect(gated.body.error.code).toBe('MFA_ENROLLMENT_REQUIRED');

      const setup = await s.post('/api/auth/mfa/setup');
      expect(setup.status).toBe(200);
      const secret = setup.body.secret as string;
      const stored = await hm.db.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(stored.mfaSecretEnc).toMatch(/^v1\./);          // encrypted at rest
      expect(stored.mfaSecretEnc).not.toContain(secret);
      expect((await s.post('/api/auth/mfa/confirm', { totp: '000000' })).status).toBe(400);
      const step = stepAt(Date.now());
      expect((await s.post('/api/auth/mfa/confirm', { totp: hotp(secret, step) })).status).toBe(200);
      expect((await s.get('/api/cases')).status).toBe(200);

      const fresh = request(hm.app.app);
      expect((await fresh.post('/api/auth/login').send({ email: u.email, password: PASSWORD })).body.error.code).toBe('MFA_REQUIRED');
      expect((await request(hm.app.app).post('/api/auth/login').send({ email: u.email, password: PASSWORD, totp: hotp(secret, step) })).status).toBe(401); // replay of the enrolment code
      expect((await request(hm.app.app).post('/api/auth/login').send({ email: u.email, password: PASSWORD, totp: hotp(secret, step + 1) })).status).toBe(200);
      expect((await request(hm.app.app).post('/api/auth/login').send({ email: u.email, password: PASSWORD, totp: hotp(secret, step + 1) })).status).toBe(401); // same step again
    } finally { await hm.db.$disconnect(); }
  });
});
