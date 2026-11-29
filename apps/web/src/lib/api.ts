/**
 * API client. Auth is an HttpOnly cookie the browser manages (invisible to JavaScript, so XSS
 * cannot steal it). The CSRF token is kept in memory only — never in localStorage.
 * Default base is same-origin (/api) so cookies stay first-party; see docs/DEPLOYMENT.md.
 */
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) {
    super(message);
  }
}

export type Role = 'REGISTRY_OFFICER' | 'CASE_OFFICER' | 'INVESTIGATION_SUPERVISOR' | 'ADR_OFFICER' | 'PROSECUTION_OFFICER' | 'ADMIN';
export interface Me {
  user: { id: string; email: string; fullName: string; role: Role; mfaEnabled: boolean };
  csrfToken: string;
  passwordChangeRequired: boolean;
  mfaEnrollmentRequired: boolean;
}
export interface CaseRow { id: string; reference: string; title: string; category: string; status: string; priority: string }
export interface AgentInfo { task: string; label: string; case: 'required' | 'optional' | 'none' }
export interface DraftItem { heading: string; body: string; confidence: 'low' | 'medium' | 'high'; refs: string[] }
export interface Draft { summary: string; items: DraftItem[]; openQuestions: string[]; limitations: string[]; abstained: boolean; citations?: { ref: string; quote: string }[] }
export interface SourceMeta { ref: string; title: string; citation: string; version: string; locator: string; sourceUrl: string }
export interface RunDto {
  runId: string; task: string; status: 'RUNNING' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'BLOCKED' | 'ABSTAINED';
  agentVersion: string; provider: string; model: string; caseId: string | null; humanReviewRequired: boolean;
  draft: Draft | null; sources: SourceMeta[]; refLabels: Record<string, string>; riskFlags: string[]; injectionSuspected: boolean;
  errorCode: string | null; review: { decision: 'APPROVED' | 'REJECTED'; reviewedAt: string; note: string | null } | null; createdAt: string; notice: string;
}

let csrf = '';
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };
export const setCsrf = (t: string) => { csrf = t; };

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method === 'POST' ? { 'X-CSRF-Token': csrf } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error ?? {};
    if (res.status === 401 && e.code === 'UNAUTHENTICATED') onUnauthorized();
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? 'The request could not be completed.', e.requestId);
  }
  return data as T;
}

export const api = {
  me: () => call<Me>('GET', '/api/auth/me'),
  login: (email: string, password: string, totp?: string) => call<Me>('POST', '/api/auth/login', { email, password, ...(totp ? { totp } : {}) }),
  logout: () => call<void>('POST', '/api/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) => call<{ ok: true }>('POST', '/api/auth/password', { currentPassword, newPassword }),
  mfaSetup: () => call<{ secret: string; otpauthUri: string }>('POST', '/api/auth/mfa/setup'),
  mfaConfirm: (totp: string) => call<{ ok: true }>('POST', '/api/auth/mfa/confirm', { totp }),
  cases: () => call<{ items: CaseRow[] }>('GET', '/api/cases?limit=50'),
  agents: () => call<{ agents: AgentInfo[] }>('GET', '/api/ai/agents'),
  run: (b: { task: string; prompt: string; caseId?: string }, idempotencyKey: string) => call<RunDto>('POST', '/api/ai/run', b, { 'Idempotency-Key': idempotencyKey }),
  review: (id: string, decision: 'APPROVED' | 'REJECTED', note?: string) => call<RunDto>('POST', `/api/ai/runs/${id}/review`, { decision, ...(note ? { note } : {}) }),
};

export const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');
