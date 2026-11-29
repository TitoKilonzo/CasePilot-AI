import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createPrisma } from './db.js';
import { createLogger } from './lib/logger.js';
import { createProvider } from './modules/ai/provider.js';
import 'dotenv/config';

const env = loadEnv(process.env); // throws (and exits) on unsafe configuration
const log = createLogger(env.LOG_LEVEL);
const db = createPrisma(env.DATABASE_URL, !env.isProd);
const provider = createProvider(env);
const { app, auth } = createApp({ env, db, log, provider });

log.info('starting', { env: env.NODE_ENV, ai: provider.name, aiExternal: provider.external, mfaRequired: env.MFA_REQUIRED });

const server = app.listen(env.PORT, () => log.info('listening', { port: env.PORT }));
server.requestTimeout = 120_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 65_000;

const sweep = setInterval(() => auth.purgeExpiredSessions().catch((e) => log.warn('session_purge_failed', { message: (e as Error).message })), 3_600_000);
sweep.unref();

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log.info('shutdown', { signal });
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  server.close(async () => {
    await db.$disconnect();
    process.exit(0);
  });
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('unhandled_rejection', { message: (e as Error)?.message }));
