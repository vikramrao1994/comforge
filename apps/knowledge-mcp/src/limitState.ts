/**
 * The per-principal limiter's logic, free of Worker APIs so it is unit-tested directly.
 * See limiter.ts for the Durable Object that holds one per principal.
 */
export const LIMITS = {
  requestsPerMinute: 60,
  maxConcurrent: 4,
} as const;
export const LEASE_MS = 30_000;

export type Acquired =
  | { ok: true; lease: string }
  | { ok: false; reason: "rate" | "concurrency"; retryAfterSeconds: number };

/** The limiter's logic, separate from the Durable Object so it is unit-tested directly. */
export class LimiterState {
  #windowStart = 0;
  #count = 0;
  readonly #leases = new Map<string, number>();
  #next = 0;

  acquire(now: number): Acquired {
    for (const [id, expires] of this.#leases) if (expires <= now) this.#leases.delete(id);
    if (now - this.#windowStart >= 60_000) {
      this.#windowStart = now;
      this.#count = 0;
    }
    if (this.#count >= LIMITS.requestsPerMinute)
      return {
        ok: false,
        reason: "rate",
        retryAfterSeconds: Math.max(1, Math.ceil((this.#windowStart + 60_000 - now) / 1000)),
      };
    if (this.#leases.size >= LIMITS.maxConcurrent)
      return { ok: false, reason: "concurrency", retryAfterSeconds: 1 };
    this.#count += 1;
    this.#next += 1;
    const lease = `${now}-${this.#next}`;
    this.#leases.set(lease, now + LEASE_MS);
    return { ok: true, lease };
  }

  release(lease: string): void {
    this.#leases.delete(lease);
  }

  inFlight(): number {
    return this.#leases.size;
  }
}
