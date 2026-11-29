import { isIP } from 'node:net';
import { z } from 'zod';

/**
 * Environment configuration. Fail-closed: in production the process refuses to start on weak,
 * default or contradictory settings instead of silently degrading security.
 */

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const DEV_SECRET = 'development-only-change-this-secret-32chars';
const DEV_KEY = Buffer.alloc(32, 7).toString('base64');

const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;

function isPrivateIp(host: string): boolean {
  const v = isIP(host);
  if (v === 4) {
    const [a, b] = host.split('.').map(Number) as [number, number];
    return (
      a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224
    );
  }
  if (v === 6) {
    const h = host.toLowerCase();
    return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h === '::';
  }
  return false;
}

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

    WEB_ORIGIN: z.string().default('http://localhost:5173'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32).default(DEV_SECRET),
    DATA_ENCRYPTION_KEY: z.string().default(DEV_KEY),

    AUTH_RATE_LIMIT_PER_15MIN: z.coerce.number().int().min(1).default(20),
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(240).default(30),
    SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    MFA_REQUIRED: bool.optional(),
    PASSWORD_SCRYPT_LOG2_N: z.coerce.number().int().min(10).max(18).default(16),

    // ---- AI gateway --------------------------------------------------------------------
    AI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    AI_API_KEY: z.string().optional(),
    AI_MODEL: z.string().optional(),
    AI_ALLOWED_HOSTS: z.string().optional(),
    AI_JSON_MODE: bool.default(true),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(45_000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(200).max(8000).default(1800),
    AI_MAX_RESPONSE_BYTES: z.coerce.number().int().min(10_000).max(2_000_000).default(256_000),
    AI_MAX_CONTEXT_CHARS: z.coerce.number().int().min(2_000).max(200_000).default(24_000),
    AI_USER_DAILY_RUNS: z.coerce.number().int().min(1).default(40),
    AI_USER_DAILY_TOKENS: z.coerce.number().int().min(1000).default(250_000),
    AI_GLOBAL_DAILY_RUNS: z.coerce.number().int().min(1).default(2_000),
    AI_MAX_CONCURRENT_PER_USER: z.coerce.number().int().min(1).max(10).default(2),
    AI_BREAKER_THRESHOLD: z.coerce.number().int().min(1).default(5),
    AI_BREAKER_COOLDOWN_MS: z.coerce.number().int().min(1000).default(30_000),
    /** Must be explicitly acknowledged before ANY case data leaves the system in production. */
    AI_DATA_PROCESSING_APPROVED: bool.default(false),
    AI_ANALYTICS_MIN_CELL: z.coerce.number().int().min(1).max(50).default(5),
    AI_PUBLIC_DAILY_LIMIT: z.coerce.number().int().min(1).default(500),
    AI_REVIEW_FOUR_EYES: bool.default(true),
    AI_PUBLIC_ASSISTANT_ENABLED: bool.default(false),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    const prod = v.NODE_ENV === 'production';

    // Origins ---------------------------------------------------------------------------
    for (const o of v.WEB_ORIGIN.split(',').map((s) => s.trim())) {
      try {
        const u = new URL(o);
        if (u.origin !== o) issue('WEB_ORIGIN', `"${o}" must be a bare origin (no path/trailing slash)`);
        if (prod && u.protocol !== 'https:') issue('WEB_ORIGIN', 'production origins must be https');
      } catch {
        issue('WEB_ORIGIN', `"${o}" is not a valid origin`);
      }
    }

    // AI provider: partial config is an error, never silently "demo" in production -----
    const keyed = Boolean(v.AI_API_KEY);
    const modeled = Boolean(v.AI_MODEL);
    if (keyed !== modeled) issue('AI_API_KEY', 'AI_API_KEY and AI_MODEL must be set together');
    if (keyed) {
      const u = new URL(v.AI_BASE_URL);
      const host = u.hostname.replace(/^\[|\]$/g, '');
      if (prod) {
        if (u.protocol !== 'https:') issue('AI_BASE_URL', 'AI_BASE_URL must be https in production');
        if (PRIVATE_HOST.test(host) || isPrivateIp(host)) issue('AI_BASE_URL', 'AI_BASE_URL must not point at a private/loopback address (SSRF guard)');
        if (u.username || u.password) issue('AI_BASE_URL', 'AI_BASE_URL must not embed credentials');
        if (!v.AI_DATA_PROCESSING_APPROVED) {
          issue('AI_DATA_PROCESSING_APPROVED', 'a live AI provider requires AI_DATA_PROCESSING_APPROVED=true (DPIA + processor agreement sign-off)');
        }
      }
      const allowed = (v.AI_ALLOWED_HOSTS ?? u.hostname).split(',').map((s) => s.trim().toLowerCase());
      if (!allowed.includes(u.hostname.toLowerCase())) issue('AI_ALLOWED_HOSTS', 'AI_BASE_URL host is not in AI_ALLOWED_HOSTS');
    }

    if (!prod) return;

    // Production-only hard requirements ------------------------------------------------
    if (v.SESSION_SECRET === DEV_SECRET) issue('SESSION_SECRET', 'default development secret is forbidden in production');
    if (v.DATA_ENCRYPTION_KEY === DEV_KEY) issue('DATA_ENCRYPTION_KEY', 'default development key is forbidden in production');
    if (v.MFA_REQUIRED === false) issue('MFA_REQUIRED', 'MFA cannot be disabled in production');
    if (v.TRUST_PROXY < 1) issue('TRUST_PROXY', 'set TRUST_PROXY to the number of reverse proxies in front of the API (rate limits & audit IPs are wrong otherwise)');
    try {
      const u = new URL(v.DATABASE_URL);
      const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
      const ssl = u.searchParams.get('sslmode');
      if (!local && !(ssl && ['require', 'verify-ca', 'verify-full'].includes(ssl))) {
        issue('DATABASE_URL', 'production database connections must use sslmode=require|verify-ca|verify-full');
      }
    } catch {
      issue('DATABASE_URL', 'DATABASE_URL is not a valid URL');
    }
  });

export type Env = Omit<z.infer<typeof schema>, 'MFA_REQUIRED'> & {
  MFA_REQUIRED: boolean;
  webOrigins: string[];
  encryptionKey: Buffer;
  aiAllowedHosts: string[];
  aiLive: boolean;
  isProd: boolean;
};

export function loadEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const v = parsed.data;
  const key = Buffer.from(v.DATA_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32) {
    throw new Error('Invalid configuration:\n  - DATA_ENCRYPTION_KEY: must be 32 random bytes, base64 encoded (openssl rand -base64 32)');
  }
  const prod = v.NODE_ENV === 'production';
  return {
    ...v,
    MFA_REQUIRED: v.MFA_REQUIRED ?? prod,
    webOrigins: v.WEB_ORIGIN.split(',').map((s) => s.trim()),
    encryptionKey: key,
    aiAllowedHosts: (v.AI_ALLOWED_HOSTS ?? new URL(v.AI_BASE_URL).hostname).split(',').map((s) => s.trim().toLowerCase()),
    aiLive: Boolean(v.AI_API_KEY && v.AI_MODEL),
    isProd: prod,
  };
}
