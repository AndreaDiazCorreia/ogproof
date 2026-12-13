export interface RateLimit {
  readonly limit: number;
  readonly windowMs: number;
}

const PRUNE_THRESHOLD = 10_000;

/** Fixed-window request counter per client key, kept in memory: one server process only. */
export class RateLimiter {
  #limit: RateLimit;
  #windows = new Map<string, { start: number; count: number }>();

  constructor(limit: RateLimit) {
    if (!Number.isInteger(limit.limit) || limit.limit < 1 || !(limit.windowMs > 0)) {
      throw new RangeError("Rate limit needs a positive integer limit and a positive window");
    }
    this.#limit = limit;
  }

  /** Counts one request. Returns 0 when it is allowed, otherwise the seconds until the window resets. */
  take(key: string, now: number): number {
    const { limit, windowMs } = this.#limit;
    const window = this.#windows.get(key);
    if (!window || now - window.start >= windowMs) {
      this.#windows.set(key, { start: now, count: 1 });
      this.#prune(now);
      return 0;
    }
    if (window.count < limit) {
      window.count += 1;
      return 0;
    }
    return Math.max(1, Math.ceil((window.start + windowMs - now) / 1000));
  }

  #prune(now: number): void {
    if (this.#windows.size < PRUNE_THRESHOLD) return;
    for (const [key, window] of this.#windows) {
      if (now - window.start >= this.#limit.windowMs) this.#windows.delete(key);
    }
  }
}
