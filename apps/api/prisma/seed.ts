/**
 * Development seed — SYNTHETIC data only. Refuses to run in production.
 * Demo accounts share a documented demo password (override with SEED_PASSWORD). Never run against real data.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { loadEnv } from '../src/config/env.js';
import { createPrisma } from '../src/db.js';
import { AuditService } from '../src/modules/audit/audit.js';
import { AuthService } from '../src/modules/auth/auth.service.js';

const env = loadEnv(process.env);
if (env.isProd) throw new Error('Refusing to seed a production database.');
const db = createPrisma(env.DATABASE_URL);
const audit = new AuditService(db);
const auth = new AuthService(env, db, audit);

async function main() {
  // Demo accounts: <role>@casepilotai.org, one shared demo password. Non-production only (see guard at top of file).
  const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'CasePilotAI@26';
  const staff = [
    { email: 'registry@casepilotai.org', fullName: 'Sharon Kamau', role: 'REGISTRY_OFFICER' as const },
    { email: 'caseofficer@casepilotai.org', fullName: 'Grace Mwangi', role: 'CASE_OFFICER' as const },
    { email: 'supervisor@casepilotai.org', fullName: 'Peter Otieno', role: 'INVESTIGATION_SUPERVISOR' as const },
    { email: 'adr@casepilotai.org', fullName: 'Amina Hassan', role: 'ADR_OFFICER' as const },
    { email: 'prosecution@casepilotai.org', fullName: 'Brian Kiplagat', role: 'PROSECUTION_OFFICER' as const },
    { email: 'admin@casepilotai.org', fullName: 'Platform Admin', role: 'ADMIN' as const },
  ];
  // Legacy emails from earlier seeds are migrated in place so existing cases/assignments are kept.
  const LEGACY: Record<string, string> = {
    CASE_OFFICER: 'grace.mwangi@example.test', INVESTIGATION_SUPERVISOR: 'peter.otieno@example.test',
    REGISTRY_OFFICER: 'sharon.kamau@example.test', ADMIN: 'admin@example.test',
  };
  const users: Record<string, string> = {};
  console.log('Demo users (synthetic data only; never use this seed in production):');
  for (const s of staff) {
    const passwordHash = await auth.hash(DEMO_PASSWORD);
    const reset = { passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null, active: true, role: s.role, fullName: s.fullName };
    let u = await db.user.findUnique({ where: { email: s.email } });
    let action = 'updated';
    if (u) {
      u = await db.user.update({ where: { id: u.id }, data: reset });
    } else {
      const legacy = LEGACY[s.role] ? await db.user.findUnique({ where: { email: LEGACY[s.role]! } }) : null;
      if (legacy) { u = await db.user.update({ where: { id: legacy.id }, data: { ...reset, email: s.email } }); action = 'migrated'; }
      else { u = await db.user.create({ data: { email: s.email, ...reset } }); action = 'created'; }
    }
    await db.session.deleteMany({ where: { userId: u.id } }); // old sessions die with the old credentials
    users[s.role] = u.id;
    console.log(`  ${action.padEnd(9)} ${s.role.padEnd(26)} ${s.email}`);
  }
  console.log(`  Password for all demo users: ${DEMO_PASSWORD}`);

  if ((await db.caseRecord.count()) > 0) {
    console.log('Cases already exist; accounts refreshed, sample data left untouched.');
    return;
  }

  const cases = [
    { title: 'Failure to account for client funds', complainantName: 'Miriam Njoroge', advocateName: 'K. M. Waweru', category: 'Client funds', status: 'INVESTIGATION', priority: 'HIGH', allegationDetails: 'Synthetic demonstration allegation: the complainant states that funds received on her behalf were not accounted for.' },
    { title: 'Failure to communicate case progress', complainantName: 'Daniel Otieno', advocateName: 'A. O. Omondi', category: 'Communication', status: 'PRELIMINARY_REVIEW', priority: 'NORMAL', allegationDetails: 'Synthetic demonstration allegation: the complainant states they received no updates about their matter.' },
    { title: 'Delayed release of client documents', complainantName: 'Faith Mwangi', advocateName: 'L. N. Kamau', category: 'Client documents', status: 'IHADR', priority: 'NORMAL', allegationDetails: 'Synthetic demonstration allegation: the complainant states requested client documents were not released.' },
  ] as const;
  const year = new Date().getFullYear();
  for (const [i, c] of cases.entries()) {
    const created = await db.caseRecord.create({
      data: { ...c, reference: `ACC-${year}-${String(i + 1).padStart(4, '0')}`, assignedToId: i === 0 ? users.CASE_OFFICER : null, createdById: users.REGISTRY_OFFICER, timeline: { create: { eventType: 'COMPLAINT_RECEIVED', description: 'Complaint received and registered.' } } },
    });
    if (i === 0) {
      const text = 'Synthetic bank statement extract: deposit of KES 250,000 recorded 12 March; no matching disbursement recorded.';
      await db.evidence.create({ data: { caseId: created.id, fileName: 'statement-extract.txt', mimeType: 'text/plain', storageKey: 'synthetic/none', sha256: createHash('sha256').update(text).digest('hex'), extractedText: text } });
    }
  }
  await db.counter.upsert({ where: { key: `case-ref-${year}` }, create: { key: `case-ref-${year}`, value: cases.length }, update: { value: cases.length } });

  // A tiny SYNTHETIC corpus so grounded agents can be exercised. Replace with real, counsel-approved sources.
  const text = 'Synthetic guidance: a complaint to the Commission should be in writing and should describe the conduct complained of, the advocate concerned and the dates involved.';
  const src = await db.legalSource.create({
    data: {
      title: 'SYNTHETIC — How to file a complaint (demo only)', authority: 'Demo', citation: 'DEMO-GUIDE-1', kind: 'GUIDELINE', version: '0', sourceUrl: 'https://example.test/demo-guide', status: 'APPROVED', publicVisible: true,
      contentHash: createHash('sha256').update(text).digest('hex'), approvedById: users.INVESTIGATION_SUPERVISOR, approvedAt: new Date(),
      passages: { create: [{ locator: 'Section 1', ordinal: 1, text }] },
    },
  });
  console.log(`Seeded synthetic source ${src.citation}. Replace with real approved sources before any real use.`);
}

main().finally(() => db.$disconnect());
