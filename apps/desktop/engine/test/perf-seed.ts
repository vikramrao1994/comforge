/**
 * Deterministic synthetic dispatcher state for the performance runs (issue #211):
 *   bun engine/test/perf-seed.ts <empty directory> <repositories> <jobs> <events per job>
 * Written through the pinned dispatcher's own store. No network, credential, model or real data;
 * the engine keeps each job's last 100 events, so 100 events × 100 jobs is a journal of 10 000.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDispatchStore } from "@comforge/dispatch";

const [root, ...counts] = process.argv.slice(2);
const [repositoryCount, jobs, perJob] = counts.map(Number) as [number, number, number];
if (!root?.startsWith("/") || !repositoryCount || Number.isNaN(jobs) || !perJob)
  throw new Error("usage: perf-seed.ts <absolute empty directory> <repositories> <jobs> <events per job>");
mkdirSync(root, { recursive: true, mode: 0o700 });
chmodSync(root, 0o700);
const repositories: Record<string, unknown> = {};
for (let i = 0; i < repositoryCount; i += 1) {
  const checkout = path.join(root, `repo${i}`);
  // An empty repository, as files: the engine's side starts no process.
  for (const d of ["objects", "refs/heads"]) mkdirSync(path.join(checkout, ".git", d), { recursive: true });
  writeFileSync(path.join(checkout, ".git/HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(checkout, ".git/config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
  repositories[`repo${i}`] = { repository: `example/repo${i}`, repositoryId: 1000 + i, checkout };
}
const stateDirectory = path.join(root, "state");
const config = {
  schema: "comforge-dispatch-config/v1",
  enabled: true,
  stateDirectory,
  sources: [{ kind: "github-poll", repositories: Object.keys(repositories), pollIntervalSeconds: 3600, bootstrap: "record" }],
  repositories,
  agents: { default: "claude-code", allowed: ["claude-code"] },
};
writeFileSync(path.join(root, "dispatch.json"), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });

// A fixed clock: the same arguments give the same records.
let clock = Date.parse("2026-12-01T00:00:00Z");
const at = () => {
  clock += 7;
  return new Date(clock).toISOString();
};
const store = createDispatchStore({ directory: stateDirectory, clock: () => clock });
const ENDED = ["completed", "blocked", "failed", "cancelled"] as const;
for (let i = 0; i < jobs; i += 1) {
  clock += 1000;
  const k = i % repositoryCount;
  const candidate = {
    source: "github-poll",
    repository: `example/repo${k}`,
    repositoryId: 1000 + k,
    kind: "initial",
    issue: i + 1,
    ticket: `WIDGET-${i + 1}`,
    specDigest: "a".repeat(64),
  };
  const { job } = await store.record(candidate as never, { priority: 0, maxQueue: 1_000_000, deadlineHours: 24 });
  await store.update(job.operationId, (j) => {
    const first = j.events[0] as (typeof j.events)[number];
    const events = [first];
    const add = (more: Partial<typeof first>) => {
      const sequence = events.length + 1;
      events.push({ ...first, detail: undefined, eventId: `${j.operationId}:${sequence}`, sequence, at: at(), ...more });
    };
    for (let n = 1; n < perJob; n += 1) add({ type: "note", detail: { step: n } });
    const waiting = i % 5 === 0;
    if (waiting) add({ type: "transition", from: "discovered", to: "awaiting_authorization" });
    return { ...j, seq: events.length, events: events.slice(-100), state: waiting ? "awaiting_authorization" : (ENDED[i % 4] as "blocked"), updatedAt: at() };
  });
}
process.stdout.write(
  `${JSON.stringify({ configFile: path.join(root, "dispatch.json"), stateDirectory, repositories: repositoryCount, jobs, events: jobs * Math.min(100, perJob + 1) })}\n`,
);
