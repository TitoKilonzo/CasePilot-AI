import type { Env } from '../../config/env.js';
import type { SchemaKind } from './schemas.js';

export interface ProviderRequest {
  system: string;
  user: string;
  maxOutputTokens: number;
  temperature: number;
  /** Only used by the offline demo provider so it can emit a schema-valid abstention. */
  hint: { schema: SchemaKind };
}

export interface ProviderResponse {
  text: string;
  model: string;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export type ProviderErrorCode =
  | 'TIMEOUT' | 'NETWORK' | 'RATE_LIMITED' | 'UPSTREAM_5XX' | 'UPSTREAM_4XX'
  | 'TOO_LARGE' | 'BAD_RESPONSE' | 'TRUNCATED' | 'CIRCUIT_OPEN' | 'HOST_NOT_ALLOWED';

/** `message` never contains upstream bodies: providers can echo prompts back in error payloads. */
export class ProviderError extends Error {
  constructor(public readonly code: ProviderErrorCode, public readonly retryable: boolean, public readonly status?: number) {
    super(`AI provider error: ${code}${status ? ` (${status})` : ''}`);
    this.name = 'ProviderError';
  }
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** true => data leaves our infrastructure (drives the data-processing gate). */
  readonly external: boolean;
  complete(req: ProviderRequest): Promise<ProviderResponse>;
}

/** Offline provider: deterministic, never echoes input, never calls the network. */
export class DemoProvider implements AIProvider {
  readonly name = 'demo';
  readonly model = 'demo-safe-mode';
  readonly external = false;
  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const base = {
      summary: 'No AI provider is configured on this server, so no analysis was produced. No case information was sent anywhere.',
      items: [] as unknown[],
      openQuestions: [] as string[],
      limitations: ['Demo mode: configure AI_BASE_URL, AI_API_KEY and AI_MODEL on the API server to enable live drafting.'],
      abstained: true,
    };
    const body = req.hint.schema === 'legal' ? { ...base, citations: [] } : base;
    return { text: JSON.stringify(body), model: this.model, finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
  }
}

type FetchLike = typeof fetch;

export interface OpenAICompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  allowedHosts: string[];
  timeoutMs: number;
  maxRetries: number;
  maxResponseBytes: number;
  jsonMode: boolean;
  breakerThreshold: number;
  breakerCooldownMs: number;
  requireHttps: boolean;
}

export const openAIConfigFromEnv = (env: Env): OpenAICompatConfig => ({
  baseUrl: env.AI_BASE_URL,
  apiKey: env.AI_API_KEY!,
  model: env.AI_MODEL!,
  allowedHosts: env.aiAllowedHosts,
  timeoutMs: env.AI_TIMEOUT_MS,
  maxRetries: env.AI_MAX_RETRIES,
  maxResponseBytes: env.AI_MAX_RESPONSE_BYTES,
  jsonMode: env.AI_JSON_MODE,
  breakerThreshold: env.AI_BREAKER_THRESHOLD,
  breakerCooldownMs: env.AI_BREAKER_COOLDOWN_MS,
  requireHttps: env.isProd,
});

/**
 * OpenAI-compatible chat-completions client with the controls a regulated deployment needs:
 *  - destination pinned to an allow-listed host, https enforced, redirects refused (SSRF / key theft)
 *  - per-attempt timeout, bounded retries with jittered backoff (429/5xx/network only)
 *  - circuit breaker so a provider outage fails fast instead of stacking requests
 *  - hard cap on response size, streamed and aborted early
 *  - upstream error bodies are NEVER propagated or logged
 *  - no end-user identifiers are sent to the provider
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly external = true;
  private failures = 0;
  private openUntil = 0;
  private halfOpenInFlight = false;

  constructor(
    private readonly cfg: OpenAICompatConfig,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly now: () => number = Date.now,
  ) {
    this.endpoint = OpenAICompatibleProvider.resolveEndpoint(cfg);
  }

  private readonly endpoint: URL;

  get name() {
    return this.endpoint.host;
  }
  get model() {
    return this.cfg.model;
  }

  static resolveEndpoint(cfg: Pick<OpenAICompatConfig, 'baseUrl' | 'allowedHosts' | 'requireHttps'>): URL {
    const url = new URL(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`);
    if (cfg.requireHttps && url.protocol !== 'https:') throw new ProviderError('HOST_NOT_ALLOWED', false);
    if (url.username || url.password) throw new ProviderError('HOST_NOT_ALLOWED', false);
    if (!cfg.allowedHosts.map((h) => h.toLowerCase()).includes(url.hostname.toLowerCase())) throw new ProviderError('HOST_NOT_ALLOWED', false);
    return url;
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    this.admit();
    let lastError: ProviderError | undefined;
    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt++) {
      try {
        const res = await this.once(req);
        this.failures = 0;
        this.halfOpenInFlight = false;
        return res;
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('NETWORK', true);
        lastError = err;
        if (!err.retryable || attempt === this.cfg.maxRetries) break;
        await this.sleep(Math.min(5_000, 400 * 2 ** attempt) + Math.floor(Math.random() * 200));
      }
    }
    this.recordFailure(lastError!);
    throw lastError!;
  }

  private admit() {
    if (this.openUntil > this.now()) {
      // Cooldown elapsed? allow exactly one trial request (half-open).
      throw new ProviderError('CIRCUIT_OPEN', false);
    }
    if (this.failures >= this.cfg.breakerThreshold) {
      if (this.halfOpenInFlight) throw new ProviderError('CIRCUIT_OPEN', false);
      this.halfOpenInFlight = true;
    }
  }

  private recordFailure(err: ProviderError) {
    this.halfOpenInFlight = false;
    if (!err.retryable && err.code !== 'BAD_RESPONSE') return; // our own 4xx/validation faults don't mean the provider is down
    this.failures += 1;
    if (this.failures >= this.cfg.breakerThreshold) this.openUntil = this.now() + this.cfg.breakerCooldownMs;
  }

  private async once(req: ProviderRequest): Promise<ProviderResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const body: Record<string, unknown> = {
        model: this.cfg.model,
        temperature: req.temperature,
        max_tokens: req.maxOutputTokens,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
      };
      if (this.cfg.jsonMode) body.response_format = { type: 'json_object' };

      let res: Response;
      try {
        res = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${this.cfg.apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw new ProviderError('TIMEOUT', true);
        throw new ProviderError('NETWORK', true);
      }

      if (res.status === 429) throw new ProviderError('RATE_LIMITED', true, 429);
      if (res.status >= 500) throw new ProviderError('UPSTREAM_5XX', true, res.status);
      if (!res.ok) throw new ProviderError('UPSTREAM_4XX', false, res.status);

      const raw = await this.readCapped(res, controller);
      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new ProviderError('BAD_RESPONSE', false);
      }
      const choice = data?.choices?.[0];
      const text = choice?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new ProviderError('BAD_RESPONSE', false);
      if (choice?.finish_reason === 'length') throw new ProviderError('TRUNCATED', false);
      const u = data?.usage;
      return {
        text,
        model: typeof data?.model === 'string' ? data.model : this.cfg.model,
        finishReason: choice?.finish_reason,
        usage: u ? { promptTokens: Number.isFinite(u.prompt_tokens) ? u.prompt_tokens : undefined, completionTokens: Number.isFinite(u.completion_tokens) ? u.completion_tokens : undefined } : undefined,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async readCapped(res: Response, controller: AbortController): Promise<string> {
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > this.cfg.maxResponseBytes) {
      controller.abort();
      throw new ProviderError('TOO_LARGE', false);
    }
    if (!res.body) throw new ProviderError('BAD_RESPONSE', false);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > this.cfg.maxResponseBytes) {
          controller.abort();
          throw new ProviderError('TOO_LARGE', false);
        }
        chunks.push(value);
      }
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if ((e as Error)?.name === 'AbortError') throw new ProviderError('TIMEOUT', true);
      throw new ProviderError('NETWORK', true);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}

export function createProvider(env: Env): AIProvider {
  return env.aiLive ? new OpenAICompatibleProvider(openAIConfigFromEnv(env)) : new DemoProvider();
}
