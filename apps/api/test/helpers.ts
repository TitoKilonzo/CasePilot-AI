import request from 'supertest';
import type { UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { loadEnv, type Env } from '../src/config/env.js';
import { createPrisma, type Db } from '../src/db.js';
import { silentLogger } from '../src/lib/logger.js';
import type { AIProvider, ProviderRequest, ProviderResponse } from '../src/modules/ai/provider.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:54329/casepilot_test';

export function testEnv(over: Record<string, string> = {}): Env {
  return loadEnv({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, WEB_ORIGIN: 'http://localhost:5173', PASSWORD_SCRYPT_LOG2_N: '12', MFA_REQUIRED: 'false', AI_PUBLIC_ASSISTANT_ENABLED: 'true', ...over });
}

/** Scriptable provider: records every request so tests can assert on exactly what would leave the system. */
export class FakeProvider implements AIProvider {
  readonly name = 'fake.provider.test';
  readonly model = 'fake-model';
  readonly external = true;
  calls: ProviderRequest[] = [];
  handler: (req: ProviderRequest, n: number) => string | Promise<string> | never = () => JSON.stringify(draft());
  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    this.calls.push(req);
    const text = await this.handler(req, this.calls.length);
    return { text, model: this.model, usage: { promptTokens: 100, completionTokens: 50 } };
  }
}

export const draft = (over: Record<string, unknown> = {}) => ({
  summary: 'The complainant states that funds were not accounted for.',
  items: [{ heading: 'Alleged conduct', body: 'Funds said to be received were not accounted for.', confidence: 'medium', refs: ['C1'] }],
  openQuestions: ['What date were the funds received?'],
  limitations: ['Based only on the complaint text.'],
  abstained: false,
  ...over,
});

export async function resetDb(db: Db) {
  await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER USER');
  await db.$executeRawUnsafe('ALTER TABLE "AIRun" DISABLE TRIGGER USER');
  await db.$executeRawUnsafe('TRUNCATE "AuditEvent","AIRun","Session","Evidence","CaseTimeline","CaseRecord","LegalPassage","LegalSource","Counter","User" RESTART IDENTITY CASCADE');
  await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" ENABLE TRIGGER USER');
  await db.$executeRawUnsafe('ALTER TABLE "AIRun" ENABLE TRIGGER USER');
}

export interface Harness {
  env: Env;
  db: Db;
  provider: FakeProvider;
  app: ReturnType<typeof createApp>;
}

export function harness(envOver: Record<string, string> = {}): Harness {
  const env = testEnv(envOver);
  const db = createPrisma(env.DATABASE_URL);
  const provider = new FakeProvider();
  const app = createApp({ env, db, log: silentLogger, provider });
  return { env, db, provider, app };
}

export const PASSWORD = 'Correct-Horse-Battery-9';
let seq = 0;

export async function makeUser(h: Harness, role: UserRole, over: Partial<{ email: string; fullName: string }> = {}) {
  seq += 1;
  const email = over.email ?? `${role.toLowerCase()}.${seq}@example.test`;
  const u = await h.app.auth.createUser({ email, fullName: over.fullName ?? `Test ${role} ${seq}`, role, password: PASSWORD, mustChangePassword: false });
  return { ...u, email, password: PASSWORD };
}

export interface Session {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  userId: string;
  post: (url: string, body?: unknown, headers?: Record<string, string>) => request.Test;
  get: (url: string) => request.Test;
}

export async function login(h: Harness, user: { email: string; password: string; id: string }): Promise<Session> {
  const agent = request.agent(h.app.app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: user.password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const csrf = res.body.csrfToken as string;
  return {
    agent, csrf, userId: user.id,
    post: (url, body, headers = {}) => agent.post(url).set('X-CSRF-Token', csrf).set(headers).send(body ?? {}),
    get: (url) => agent.get(url),
  };
}

export async function makeCase(h: Harness, over: Record<string, unknown> = {}) {
  seq += 1;
  const year = new Date().getFullYear();
  return h.db.caseRecord.create({
    data: {
      reference: `ACC-${year}-${String(9000 + seq)}`,
      title: 'Failure to account for client funds',
      complainantName: 'Miriam Njoroge',
      complainantEmail: 'miriam.njoroge@mail.example',
      advocateName: 'K. M. Waweru',
      firmName: 'Waweru & Associates',
      category: 'Client funds',
      allegationDetails: 'Miriam Njoroge states that Advocate Waweru received KES 250,000 on her behalf and did not account for it. Contact her on 0712 345 678.',
      status: 'INVESTIGATION',
      ...over,
    } as never,
  });
}
