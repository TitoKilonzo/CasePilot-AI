/**
 * Bootstrap / provision a staff user:  npm run user:create -- <email> "<Full Name>" <ROLE>
 * A random one-time password is printed ONCE. The user must change it (and enrol MFA) at first login.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { loadEnv } from '../src/config/env.js';
import { createPrisma } from '../src/db.js';
import { silentLogger } from '../src/lib/logger.js';
import { AuditService } from '../src/modules/audit/audit.js';
import { AuthService } from '../src/modules/auth/auth.service.js';

const [email, fullName, role] = process.argv.slice(2);
if (!email || !fullName || !role || !(role in UserRole)) {
  console.error(`Usage: npm run user:create -- <email> "<Full Name>" <${Object.keys(UserRole).join('|')}>`);
  process.exit(2);
}
const env = loadEnv(process.env);
const db = createPrisma(env.DATABASE_URL);
const audit = new AuditService(db);
const auth = new AuthService(env, db, audit);
void silentLogger;
const password = `${randomBytes(18).toString('base64url')}`;
const user = await auth.createUser({ email, fullName, role: role as UserRole, password });
await audit.record({ actor: { id: 'cli', role: 'SYSTEM' }, action: 'USER_CREATE', entityType: 'User', entityId: user.id, metadata: { role } });
console.log(`Created ${user.email} (${user.role})\nOne-time password (shown once): ${password}`);
await db.$disconnect();
