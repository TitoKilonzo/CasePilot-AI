/** Verify the audit hash chain. Exit code 1 if tampering is detected. Schedule daily and store `head` off-site. */
import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { createPrisma } from '../src/db.js';
import { AuditService } from '../src/modules/audit/audit.js';

const env = loadEnv(process.env);
const db = createPrisma(env.DATABASE_URL);
const r = await new AuditService(db).verify();
console.log(JSON.stringify(r));
await db.$disconnect();
process.exit(r.ok ? 0 : 1);
