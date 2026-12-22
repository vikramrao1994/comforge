/**
 * Issue #214: the window's tests described a job with the window's own types, so a field typed wrongly
 * there was wrong in its test too: `preflight` is one finding, the window expected a list, and a
 * blocked job blanked the whole window. `contract/status-refused.json` is what the pinned dispatcher
 * writes and the pinned CLI reports for such a job; ui/test/window.test.ts draws the window from that
 * file. Regenerate it after a new engine pin: `UPDATE_CONTRACT=1 bun test --isolate engine/test/statusContract.test.ts`.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDispatchStore } from "@comforge/dispatch";
import { call } from "../host.ts";
import { fixture } from "./fixture.ts";

const FILE = path.join(import.meta.dir, "../../contract/status-refused.json");

test("the committed status of a refused launch is what the pinned engine answers", async () => {
  const f = fixture({ issues: { 18: "b".repeat(64) } });
  await f.seed.scan({ record: true });
  const read = async () => {
    const r = await call("a", "status", {}, { env: f.env, configFile: f.configFile });
    if (!r.ok) throw new Error(r.error.message);
    return (r.result as { jobs: Record<string, unknown>[] }).jobs;
  };
  const id = String((await read())[0]?.jobId);
  const last = {
    check: "validation-commands",
    reason: "preflight-failed",
    source: "configuration",
    retryable: false,
    remediation: "the validation command needs cargo: add its directory",
    at: "2026-12-18T10:00:00.000Z",
  };
  const store = createDispatchStore({ directory: f.stateDirectory, clock: () => f.clock.now });
  await store.update(id, (j) => ({ ...j, state: "blocked", reason: "preflight-failed", preflight: { failures: 1, last } }));
  // Every field as the engine wrote it; only the id, the age, the times and the digests are fixed.
  const fixed = (key: string, value: unknown) => {
    if (key === "jobId") return `job-${"1".repeat(32)}`;
    if (key === "secondsSinceLast") return 60;
    if (typeof value !== "string") return value;
    if (/^\d{4}-\d\d-\d\dT/.test(value)) return last.at;
    return /^[0-9a-f]{64}$/.test(value) ? "0".repeat(64) : value;
  };
  const job = JSON.parse(JSON.stringify((await read())[0], fixed));
  const text = `${JSON.stringify(job, null, 2)}\n`;
  if (process.env.UPDATE_CONTRACT) writeFileSync(FILE, text);
  expect(text).toBe(readFileSync(FILE, "utf8"));
  expect(job.preflight).toEqual(last);
});
