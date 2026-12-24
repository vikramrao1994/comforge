/**
 * Changes one job of a synthetic record for a measurement (issue #211), by the pinned dispatcher's
 * own store, in a process of its own as a dispatcher is: scripts/perf.ts starts it.
 *   bun engine/test/perf-record.ts <state directory>
 * Says which job, then answers each line of input (the new state) with the time, in epoch
 * milliseconds, at which the change was durable. Never shipped: only engine/*.ts is staged.
 */
import { createInterface } from "node:readline";
import { createDispatchStore } from "@comforge/dispatch";

const directory = process.argv[2];
if (!directory?.startsWith("/")) throw new Error("usage: perf-record.ts <absolute state directory>");
const store = createDispatchStore({ directory, clock: () => Date.now() });
const job = (await store.list()).find((j) => j.state === "blocked");
if (!job) throw new Error("no blocked job in the fixture");
const say = (value: object) => process.stdout.write(`${JSON.stringify(value)}\n`);
say({ job: job.operationId });
for await (const state of createInterface({ input: process.stdin })) {
  await store.update(job.operationId, (j) => ({ ...j, state: state as "blocked", updatedAt: new Date().toISOString() }));
  say({ at: Date.now() });
}
