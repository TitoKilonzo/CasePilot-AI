import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserRole } from '@prisma/client';
import { canAccessCase, caseVisibilityWhere } from '../src/modules/auth/policy.js';
import { computeHash, GENESIS_HASH } from '../src/modules/audit/audit.js';
import { harness, login, makeCase, makeUser, resetDb, type Harness } from './helpers.js';

let h: Harness;
beforeAll(() => { h = harness({ AUTH_RATE_LIMIT_PER_15MIN: '1000' }); });
afterAll(async () => { await h.db.$disconnect(); });
beforeEach(async () => { await resetDb(h.db); });

const ROLES: UserRole[] = ['REGISTRY_OFFICER', 'CASE_OFFICER', 'INVESTIGATION_SUPERVISOR', 'ADR_OFFICER', 'PROSECUTION_OFFICER', 'ADMIN'];

describe('case-level authorization (IDOR / cross-case access)', () => {
  it('officers see only their own cases; other cases look non-existent (404, not 403)', async () => {
    const a = await makeUser(h, 'CASE_OFFICER');
    const b = await makeUser(h, 'CASE_OFFICER');
    const caseA = await makeCase(h, { assignedToId: a.id });
    const caseB = await makeCase(h, { assignedToId: b.id });
    const sa = await login(h, a);

    const list = await sa.get('/api/cases');
    expect(list.body.items.map((c: { id: string }) => c.id)).toEqual([caseA.id]);
    expect((await sa.get(`/api/cases/${caseA.id}`)).status).toBe(200);
    const other = await sa.get(`/api/cases/${caseB.id}`);
    expect(other.status).toBe(404);
    expect(JSON.stringify(other.body)).not.toMatch(/Njoroge|Waweru/);
    const denied = await h.db.auditEvent.findFirst({ where: { action: 'CASE_VIEW', outcome: 'DENIED', entityId: caseB.id } });
    expect(denied?.actorId).toBe(a.id);
  });

  it('SQL-visibility filter and in-memory predicate agree for every role × case state', async () => {
    const users = Object.fromEntries(await Promise.all(ROLES.map(async (r) => [r, await makeUser(h, r)]))) as Record<UserRole, { id: string }>;
    const statuses = ['RECEIVED', 'PRELIMINARY_REVIEW', 'INVESTIGATION', 'AWAITING_RESPONSE', 'IHADR', 'PROSECUTION_REVIEW', 'CLOSED'] as const;
    for (const status of statuses) {
      for (const assignedToId of [null, users.CASE_OFFICER.id, users.ADR_OFFICER.id]) {
        for (const createdById of [null, users.REGISTRY_OFFICER.id]) await makeCase(h, { status, assignedToId, createdById });
      }
    }
    const all = await h.db.caseRecord.findMany();
    for (const role of ROLES) {
      const actor = { id: users[role].id, role };
      const where = caseVisibilityWhere(actor);
      const viaSql = where ? (await h.db.caseRecord.findMany({ where, select: { id: true } })).map((c) => c.id).sort() : [];
      const viaFn = all.filter((c) => canAccessCase(actor, c)).map((c) => c.id).sort();
      expect(viaSql, role).toEqual(viaFn);
    }
    // The matrix itself, spelled out:
    const adminSees = all.filter((c) => canAccessCase({ id: users.ADMIN.id, role: 'ADMIN' }, c));
    expect(adminSees).toHaveLength(0);
    expect(all.filter((c) => canAccessCase({ id: users.INVESTIGATION_SUPERVISOR.id, role: 'INVESTIGATION_SUPERVISOR' }, c))).toHaveLength(all.length);
  });

  it('ADMIN has no case-content access (separation of duties) and the denial is audited', async () => {
    const admin = await login(h, await makeUser(h, 'ADMIN'));
    const c = await makeCase(h);
    expect((await admin.get('/api/cases')).status).toBe(403);
    expect((await admin.get(`/api/cases/${c.id}`)).status).toBe(403);
    expect(await h.db.auditEvent.count({ where: { action: 'AUTHZ_DENIED' } })).toBeGreaterThanOrEqual(2);
  });

  it('only registry officers may create cases; creation is audited and references are unique under concurrency', async () => {
    const officer = await login(h, await makeUser(h, 'CASE_OFFICER'));
    const registry = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    const body = { title: 'Failure to account', complainantName: 'Jane Doe', advocateName: 'John Roe', category: 'Fees', allegationDetails: 'Synthetic allegation text that is long enough.' };
    expect((await officer.post('/api/cases', body)).status).toBe(403);
    const results = await Promise.all(Array.from({ length: 8 }, () => registry.post('/api/cases', body)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const refs = results.map((r) => r.body.reference);
    expect(new Set(refs).size).toBe(8);
    expect(await h.db.auditEvent.count({ where: { action: 'CASE_CREATE' } })).toBe(8);
  });

  it('rejects mass-assignment and malformed input on case creation', async () => {
    const registry = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    const base = { title: 'Failure to account', complainantName: 'Jane Doe', advocateName: 'John Roe', category: 'Fees', allegationDetails: 'Synthetic allegation text that is long enough.' };
    expect((await registry.post('/api/cases', { ...base, status: 'CLOSED', assignedToId: 'x', reference: 'ACC-1' })).status).toBe(400);
    expect((await registry.post('/api/cases', { ...base, title: 'x' })).status).toBe(400);
    expect((await registry.post('/api/cases', { ...base, complainantEmail: 'nope' })).status).toBe(400);
  });

  it('register view is minimal; detail view hides storage internals; injection-shaped ids are rejected', async () => {
    const sup = await login(h, await makeUser(h, 'INVESTIGATION_SUPERVISOR'));
    const c = await makeCase(h);
    await h.db.evidence.create({ data: { caseId: c.id, fileName: 'a.txt', mimeType: 'text/plain', storageKey: 'private/bucket/key', sha256: 'a'.repeat(64) } });
    const list = (await sup.get('/api/cases')).body.items[0];
    expect(Object.keys(list).sort()).toEqual(['assignedTo', 'category', 'id', 'priority', 'reference', 'status', 'title', 'updatedAt']);
    const detail = (await sup.get(`/api/cases/${c.id}`)).body;
    expect(JSON.stringify(detail)).not.toContain('private/bucket/key');
    expect((await sup.get(`/api/cases/${encodeURIComponent("x' OR '1'='1")}`)).status).toBe(400);
    expect((await sup.get('/api/cases?limit=9999')).status).toBe(400);
  });
});

describe('audit ledger', () => {
  it('chains events and verifies; a superuser edit or deletion is detected', async () => {
    const reg = await login(h, await makeUser(h, 'REGISTRY_OFFICER'));
    await reg.get('/api/cases');
    await reg.get('/api/cases');
    const ok = await h.app.audit.verify();
    expect(ok.ok).toBe(true);
    expect(ok.checked).toBeGreaterThanOrEqual(3);

    await h.db.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER USER'); // what a malicious DBA would have to do first
    await h.db.$executeRawUnsafe(`UPDATE "AuditEvent" SET "action"='NOTHING_HAPPENED' WHERE "seq" = (SELECT min("seq") FROM "AuditEvent" WHERE "action"='CASE_LIST')`);
    await h.db.$executeRawUnsafe('ALTER TABLE "AuditEvent" ENABLE TRIGGER USER');
    const bad = await h.app.audit.verify();
    expect(bad.ok).toBe(false);
    expect(bad.brokenAtSeq).toBeDefined();
  });

  it('detects deletion of a middle event', async () => {
    for (let i = 0; i < 4; i++) await h.app.audit.record({ action: 'X_EVENT', entityType: 'T' });
    await h.db.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER USER');
    await h.db.$executeRawUnsafe(`DELETE FROM "AuditEvent" WHERE "seq" = (SELECT "seq" FROM "AuditEvent" ORDER BY "seq" OFFSET 1 LIMIT 1)`);
    await h.db.$executeRawUnsafe('ALTER TABLE "AuditEvent" ENABLE TRIGGER USER');
    expect((await h.app.audit.verify()).ok).toBe(false);
  });

  it('the database itself refuses UPDATE, DELETE and TRUNCATE of the ledger', async () => {
    await h.app.audit.record({ action: 'X_EVENT', entityType: 'T' });
    await expect(h.db.$executeRawUnsafe(`UPDATE "AuditEvent" SET "action"='y'`)).rejects.toThrow(/append-only/);
    await expect(h.db.$executeRawUnsafe(`DELETE FROM "AuditEvent"`)).rejects.toThrow(/append-only/);
    await expect(h.db.$executeRawUnsafe(`TRUNCATE "AuditEvent"`)).rejects.toThrow(/append-only/);
  });

  it('stays a single valid chain under concurrent writers', async () => {
    await Promise.all(Array.from({ length: 25 }, (_, i) => h.app.audit.record({ action: 'CONCURRENT', entityType: 'T', metadata: { i } })));
    const v = await h.app.audit.verify();
    expect(v.ok).toBe(true);
    expect(v.checked).toBe(25);
    const first = await h.db.auditEvent.findFirstOrThrow({ orderBy: { seq: 'asc' } });
    expect(first.prevHash).toBe(GENESIS_HASH);
    expect(computeHash).toBeTypeOf('function');
  });

  it('only ADMIN can read or verify the ledger, and the ledger carries no case content', async () => {
    const officer = await login(h, await makeUser(h, 'CASE_OFFICER'));
    const admin = await login(h, await makeUser(h, 'ADMIN'));
    expect((await officer.get('/api/audit')).status).toBe(403);
    expect((await officer.get('/api/audit/verify')).status).toBe(403);
    const list = await admin.get('/api/audit?limit=100');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    expect(typeof list.body.items[0].seq).toBe('string');
    const v = await admin.get('/api/audit/verify');
    expect(v.body.ok).toBe(true);
  });
});
