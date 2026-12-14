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
  /** lease → its expiry and how many messages it holds. */
  readonly #leases = new Map<string, { expires: number; weight: number }>();
  #next = 0;

  /**
   * Charges `weight` messages (a 2025-era JSON-RPC batch carries several in one request) against
   * the minute's rate and the concurrency bound, all or nothing. Anything but a positive whole
   * number counts as one message.
   */
  acquire(now: number, weight = 1): Acquired {
    const w = Number.isSafeInteger(weight) && weight > 0 ? weight : 1;
    for (const [id, lease] of this.#leases) if (lease.expires <= now) this.#leases.delete(id);
    if (now - this.#windowStart >= 60_000) {
      this.#windowStart = now;
      this.#count = 0;
    }
    if (this.#count + w > LIMITS.requestsPerMinute)
      return {
        ok: false,
        reason: "rate",
        retryAfterSeconds: Math.max(1, Math.ceil((this.#windowStart + 60_000 - now) / 1000)),
      };
    if (this.inFlight() + w > LIMITS.maxConcurrent)
      return { ok: false, reason: "concurrency", retryAfterSeconds: 1 };
    this.#count += w;
    this.#next += 1;
    const lease = `${now}-${this.#next}`;
    this.#leases.set(lease, { expires: now + LEASE_MS, weight: w });
    return { ok: true, lease };
  }

  release(lease: string): void {
    this.#leases.delete(lease);
  }

  /** Messages in flight. */
  inFlight(): number {
    let n = 0;
    for (const lease of this.#leases.values()) n += lease.weight;
    return n;
  }
}
