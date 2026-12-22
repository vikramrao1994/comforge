/**
 * Seeds an empty directory for the recovery proof (issue #214, scripts/recovery-proof.ts): the
 * engine fixture's configuration and jobs, one of them as the dispatcher records a launch it
 * refused: the record that blanked the window. `bun engine/test/seedRefused.ts <directory>`.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { createDispatchStore } from "@comforge/dispatch";
import { fixture } from "./fixture.ts";

const target = process.argv[2];
if (!target?.startsWith("/")) throw new Error("usage: seedRefused.ts <absolute empty directory>");
const f = fixture({ root: target });
if (spawnSync("git", ["init", "-q", path.join(f.root, "widgets")]).status !== 0) throw new Error("git init failed");
await f.seed.scan({ record: true });
const store = createDispatchStore({ directory: f.stateDirectory, clock: () => f.clock.now });
const refused = (await f.seed.status()).jobs[0]?.jobId as string;
const last = {
  check: "validation-commands",
  reason: "preflight-failed",
  source: "configuration",
  retryable: false,
  remediation: "the validation command needs cargo: add its directory to the agent's PATH",
  at: "2026-12-18T10:00:00.000Z",
};
await store.update(refused, (j) => ({ ...j, state: "blocked", reason: "preflight-failed", preflight: { failures: 1, last } }));
process.stdout.write(`${JSON.stringify({ configFile: f.configFile, stateDirectory: f.stateDirectory, refused })}\n`);
