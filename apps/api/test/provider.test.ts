import { describe, expect, it, vi } from 'vitest';
import { OpenAICompatibleProvider, ProviderError, type OpenAICompatConfig, type ProviderRequest } from '../src/modules/ai/provider.js';

const cfg: OpenAICompatConfig = {
  baseUrl: 'https://api.vendor.test/v1', apiKey: 'sk-test-key', model: 'm1', allowedHosts: ['api.vendor.test'], timeoutMs: 200,
  maxRetries: 2, maxResponseBytes: 2_000, jsonMode: true, breakerThreshold: 2, breakerCooldownMs: 10_000, requireHttps: true,
};
const req: ProviderRequest = { system: 'sys', user: 'usr', maxOutputTokens: 100, temperature: 0.1, hint: { schema: 'draft' } };
const ok = (content = '{"a":1}', extra: object = {}) => new Response(JSON.stringify({ model: 'm1', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 }, ...extra }), { status: 200 });
const noSleep = async () => {};

describe('OpenAICompatibleProvider', () => {
  it('sends a pinned, minimal request: bearer auth, redirect refused, no user identifiers, json mode', async () => {
    const f = vi.fn(async () => ok());
    const p = new OpenAICompatibleProvider(cfg, f as never, noSleep);
    const r = await p.complete(req);
    expect(r.text).toBe('{"a":1}');
    expect(r.usage).toEqual({ promptTokens: 5, completionTokens: 3 });
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://api.vendor.test/v1/chat/completions');
    expect(init.redirect).toBe('error');
    const body = JSON.parse(init.body as string);
    expect(body.user).toBeUndefined();
    expect(body.max_tokens).toBe(100);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-key');
  });

  it.each([
    ['non-allow-listed host', { baseUrl: 'https://evil.test/v1' }],
    ['http in strict mode', { baseUrl: 'http://api.vendor.test/v1' }],
    ['embedded credentials', { baseUrl: 'https://u:p@api.vendor.test/v1' }],
  ])('refuses to construct for %s', (_n, over) => {
    expect(() => new OpenAICompatibleProvider({ ...cfg, ...over })).toThrow(ProviderError);
  });

  it('retries 429/5xx/network with backoff, then succeeds', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockRejectedValueOnce(new TypeError('boom')).mockResolvedValueOnce(ok());
    const sleep = vi.fn(noSleep);
    const r = await new OpenAICompatibleProvider(cfg, f as never, sleep).complete(req);
    expect(r.text).toBe('{"a":1}');
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not retry client errors and never leaks the upstream body', async () => {
    const f = vi.fn(async () => new Response('{"error":"your prompt was: SECRET CASE TEXT"}', { status: 400 }));
    const err = await new OpenAICompatibleProvider(cfg, f as never, noSleep).complete(req).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe('UPSTREAM_4XX');
    expect(String(err.message)).not.toContain('SECRET');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('enforces the response size cap while streaming', async () => {
    const f = vi.fn(async () => ok('x'.repeat(5_000)));
    const err = await new OpenAICompatibleProvider(cfg, f as never, noSleep).complete(req).catch((e) => e);
    expect(err.code).toBe('TOO_LARGE');
  });

  it('times out hung providers', async () => {
    const f = vi.fn((_u: unknown, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
    const err = await new OpenAICompatibleProvider({ ...cfg, maxRetries: 0, timeoutMs: 30 }, f as never, noSleep).complete(req).catch((e) => e);
    expect(err.code).toBe('TIMEOUT');
  });

  it('rejects truncated and malformed responses', async () => {
    const trunc = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{' }, finish_reason: 'length' }] }), { status: 200 }));
    expect((await new OpenAICompatibleProvider(cfg, trunc as never, noSleep).complete(req).catch((e) => e)).code).toBe('TRUNCATED');
    const bad = vi.fn(async () => new Response('not json', { status: 200 }));
    expect((await new OpenAICompatibleProvider(cfg, bad as never, noSleep).complete(req).catch((e) => e)).code).toBe('BAD_RESPONSE');
    const empty = vi.fn(async () => ok(''));
    expect((await new OpenAICompatibleProvider(cfg, empty as never, noSleep).complete(req).catch((e) => e)).code).toBe('BAD_RESPONSE');
  });

  it('opens the circuit after repeated failures, fails fast, then half-opens after cooldown', async () => {
    let t = 1_000;
    const f = vi.fn(async () => new Response('', { status: 500 }));
    const p = new OpenAICompatibleProvider({ ...cfg, maxRetries: 0 }, f as never, noSleep, () => t);
    await p.complete(req).catch(() => {});
    await p.complete(req).catch(() => {});
    expect(f).toHaveBeenCalledTimes(2);
    const fast = await p.complete(req).catch((e) => e);
    expect(fast.code).toBe('CIRCUIT_OPEN');
    expect(f).toHaveBeenCalledTimes(2); // no upstream call while open
    t += 11_000; // cooldown elapsed -> one trial
    f.mockResolvedValueOnce(ok());
    await expect(p.complete(req)).resolves.toBeTruthy();
    await expect(p.complete(req).catch(() => 'x')).resolves.not.toBe('CIRCUIT_OPEN'); // closed again
  });
});
