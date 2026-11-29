import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type BinaryLike,
  type ScryptOptions,
} from 'node:crypto';

const scrypt = (pw: BinaryLike, salt: BinaryLike, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(pw, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );

export const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const hmacB64 = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data).digest('base64url');

// ---- Passwords: scrypt (memory-hard, built in, OWASP-approved parameters) ---------------
// Format: scrypt$<log2N>$<r>$<p>$<salt b64>$<hash b64>. Parameters live in the hash so they
// can be raised later without invalidating existing credentials.

const R = 8;
const P = 2;
const KEYLEN = 64;

export async function hashPassword(password: string, log2N = 16): Promise<string> {
  const salt = randomBytes(16);
  const N = 2 ** log2N;
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P, maxmem: 512 * N * R });
  return `scrypt$${log2N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, l, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const log2N = Number(l);
  const rr = Number(r);
  const pp = Number(p);
  if (!(log2N >= 10 && log2N <= 20 && rr >= 1 && rr <= 16 && pp >= 1 && pp <= 8)) return false;
  const expected = Buffer.from(hashB64, 'base64');
  if (expected.length !== KEYLEN) return false;
  const N = 2 ** log2N;
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), KEYLEN, { N, r: rr, p: pp, maxmem: 512 * N * rr });
  return timingSafeEqual(actual, expected);
}

// ---- Field encryption: AES-256-GCM (TOTP secrets) --------------------------------------
// Format: v1.<iv>.<tag>.<ciphertext>, base64url. AAD binds ciphertext to its purpose/owner.

export function encryptField(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptField(blob: string, key: Buffer, aad: string): string {
  const [v, iv, tag, ct] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad ciphertext');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** Deterministic JSON with sorted keys, used for tamper-evident hashing. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}
