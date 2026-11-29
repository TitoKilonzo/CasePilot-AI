import type { Env } from '../../config/env.js';
import type { Db } from '../../db.js';
import { tooMany } from '../../lib/errors.js';

/**
 * Cost & abuse controls for the paid, slow, non-idempotent AI path:
 *  - per-user concurrency cap (in-memory; use a shared store such as Redis if you scale out)
 *  - per-user and global rolling-24h run caps and a per-user token budget (DB-backed, so they
 *    survive restarts and cannot be reset by a client)
 * Blocked and failed attempts still count as runs: retrying a rejected prompt is not free.
 */
export class AIBudget {
  private readonly inflight = new Map<string, number>();
  constructor(private readonly env: Env, private readonly db: Db) {}

  async acquire(userId: string): Promise<() => void> {
    const current = this.inflight.get(userId) ?? 0;
    if (current >= this.env.AI_MAX_CONCURRENT_PER_USER) {
      throw tooMany('AI_TOO_MANY_CONCURRENT', 'You already have AI requests in progress. Wait for them to finish.', 5);
    }
    this.inflight.set(userId, current + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (this.inflight.get(userId) ?? 1) - 1;
      if (n <= 0) this.inflight.delete(userId);
      else this.inflight.set(userId, n);
    };
    try {
      const since = new Date(Date.now() - 24 * 3_600_000);
      const [userRuns, globalRuns, tokens] = await Promise.all([
        this.db.aIRun.count({ where: { requestedById: userId, createdAt: { gte: since } } }),
        this.db.aIRun.count({ where: { createdAt: { gte: since } } }),
        this.db.aIRun.aggregate({ where: { requestedById: userId, createdAt: { gte: since } }, _sum: { promptTokens: true, completionTokens: true } }),
      ]);
      if (userRuns >= this.env.AI_USER_DAILY_RUNS) throw tooMany('AI_QUOTA_EXCEEDED', 'Your daily AI request allowance has been used.', 3600);
      if ((tokens._sum.promptTokens ?? 0) + (tokens._sum.completionTokens ?? 0) >= this.env.AI_USER_DAILY_TOKENS) {
        throw tooMany('AI_TOKEN_BUDGET_EXCEEDED', 'Your daily AI usage budget has been used.', 3600);
      }
      if (globalRuns >= this.env.AI_GLOBAL_DAILY_RUNS) throw tooMany('AI_CAPACITY_EXCEEDED', 'AI capacity for today has been reached. Try again later.', 3600);
    } catch (e) {
      release();
      throw e;
    }
    return release;
  }
}

/** Global daily cap for the unauthenticated assistant (in-memory; resets at UTC midnight). */
export class PublicBudget {
  private day = '';
  private used = 0;
  constructor(private readonly dailyLimit: number, private readonly now: () => Date = () => new Date()) {}
  take(): void {
    const d = this.now().toISOString().slice(0, 10);
    if (d !== this.day) {
      this.day = d;
      this.used = 0;
    }
    if (this.used >= this.dailyLimit) throw tooMany('PUBLIC_CAPACITY_EXCEEDED', 'The assistant is unavailable right now. Please try again tomorrow.', 3600);
    this.used += 1;
  }
}
