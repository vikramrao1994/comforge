/**
 * Per-principal rate and concurrency limits, one Durable Object per principal pseudonym, so the
 * limit holds across isolates and locations (a process-local counter would not). Defaults follow
 * the historical policy of the private deployment this design follows and the published
 * `@comforge/mcp` HTTP defaults: 60 requests a minute and 4 in flight.
 *
 * Every JSON-RPC message counts, including initialize and notifications, which is stricter than
 * counting tool reads only; a 2025-era batch counts each of its messages, all or nothing. A lease
 * that is never released (an isolate that died mid-request) expires after LEASE_MS, longer than
 * the request deadline. State is in memory: if the object is evicted, which happens only after it
 * has been idle, the window starts again.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import { type Acquired, LimiterState } from "./limitState.ts";

export { type Acquired, LEASE_MS, LIMITS, LimiterState } from "./limitState.ts";

export class PrincipalLimiter extends DurableObject<Env> {
  readonly #state = new LimiterState();

  /** `weight`: the request's JSON-RPC message count (a 2025-era batch carries several). */
  acquire(weight = 1): Acquired {
    return this.#state.acquire(Date.now(), weight);
  }

  release(lease: string): void {
    this.#state.release(lease);
  }
}
