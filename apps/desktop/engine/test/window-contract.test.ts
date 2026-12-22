/**
 * Issue #214: the window reads the real engine's records. The unit tests describe a job with the
 * window's own types, so a field typed wrongly there was wrong in its test too: `preflight` is one
 * finding, the window expected a list, and a blocked job blanked the whole window. Here the queue
 * is written by the pinned dispatcher's store and read back through the pinned CLI, as the packaged
 * application reads it, and the window's own projection runs over the answer.
 */
import { expect, test } from "bun:test";
import { inbox, jobStatus } from "../../ui/presentation.ts";
import type { JobSummary } from "../../ui/types.ts";
import { call } from "../host.ts";
import { fixture } from "./fixture.ts";

test("a job the dispatcher refused to launch is one finding on the wire, and the window says its remedy", async () => {
  const f = fixture();
  await f.seed.scan({ record: true });
  const read = async () => {
    const r = await call("a", "status", {}, { env: f.env, configFile: f.configFile });
    if (!r.ok) throw new Error(r.error.message);
    return (r.result as unknown as { jobs: JobSummary[] }).jobs;
  };
  const { createDispatchStore } = await import("@comforge/dispatch");
  const store = createDispatchStore({ directory: f.stateDirectory, clock: () => f.clock.now });
  const id = (await read())[0]?.jobId as string;
  const last = {
    check: "validation-commands",
    reason: "preflight-failed",
    source: "configuration",
    retryable: false,
    remediation: "the validation command needs cargo: add its directory",
    at: "2026-12-18T10:00:00.000Z",
  };
  await store.update(id, (j) => ({ ...j, state: "blocked", reason: "preflight-failed", preflight: { failures: 1, last } }));
  const jobs = await read();
  const job = jobs.find((j) => j.jobId === id) as JobSummary;
  expect(job.preflight as unknown).toEqual(last);
  expect(jobStatus(job).headline).toBe("Not started: The validation command needs cargo: add its directory");
  expect(inbox(jobs).map((i) => i.job.jobId)).toContain(id);
});
