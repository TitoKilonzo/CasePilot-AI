/**
 * Development seed — SYNTHETIC data only. Refuses to run in production.
 * No fixed credentials: passwords are random and printed once (or taken from SEED_PASSWORD in dev).
 */
import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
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
  if ((await db.user.count()) > 0) {
    console.log('Database already has users; skipping seed.');
    return;
  }
  const pw = () => process.env.SEED_PASSWORD ?? randomBytes(18).toString('base64url');
  const staff = [
    { email: 'grace.mwangi@example.test', fullName: 'Grace Mwangi', role: 'CASE_OFFICER' as const },
    { email: 'peter.otieno@example.test', fullName: 'Peter Otieno', role: 'INVESTIGATION_SUPERVISOR' as const },
    { email: 'sharon.kamau@example.test', fullName: 'Sharon Kamau', role: 'REGISTRY_OFFICER' as const },
    { email: 'admin@example.test', fullName: 'Platform Admin', role: 'ADMIN' as const },
  ];
  const users: Record<string, string> = {};
  console.log('Seeded users (one-time passwords, change at first login):');
  for (const s of staff) {
    const password = pw();
    const u = await auth.createUser({ ...s, password });
    users[s.role] = u.id;
    console.log(`  ${s.role.padEnd(26)} ${s.email}  ${password}`);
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
