/**
 * Per-principal rate and concurrency limits, one Durable Object per principal pseudonym, so the
 * limit holds across isolates and locations (a process-local counter would not). Defaults follow
 * the historical policy of the private deployment this design follows and the published
 * `@comforge/mcp` HTTP defaults: 60 requests a
 * minute and 4 in flight.
 *
 * Every MCP HTTP request counts, including initialize and notifications, which is stricter than
 * counting tool reads only. A lease that is never released (an isolate that died mid-request)
 * expires after LEASE_MS, longer than the request deadline. State is in memory: if the object is
 * evicted, which happens only after it has been idle, the window starts again.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import { type Acquired, LimiterState } from "./limitState.ts";

export { type Acquired, LEASE_MS, LIMITS, LimiterState } from "./limitState.ts";

export class PrincipalLimiter extends DurableObject<Env> {
  readonly #state = new LimiterState();

  acquire(): Acquired {
    return this.#state.acquire(Date.now());
  }

  release(lease: string): void {
    this.#state.release(lease);
  }
}
