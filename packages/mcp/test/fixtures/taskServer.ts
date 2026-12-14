/**
 * Run by tasks.test.ts as a real server process: comforge over stdio for one checkout, with the
 * Tasks extension on a file store and the reference thread worker. The test kills it mid-task and
 * starts another on the same store, so a lost worker is a real process death, not a simulation.
 * Arguments: repository root, task store directory, a JSON environment for the commands.
 */
import { readFileSync } from "node:fs";
import { defaultRuntime } from "@comforge/cli";
import { serveStdio } from "../../src/stdio.ts";
import { createFileTaskStore, createThreadTaskWorker } from "../../src/tasks.ts";

const [root, dir, envFile] = process.argv.slice(2) as [string, string, string];
const env = JSON.parse(readFileSync(envFile, "utf8")) as Record<string, string>;
await serveStdio({
  repositories: [{ id: "widgets", root, owner: "acme", name: "widgets" }],
  principal: {
    id: "test:executor+read-only",
    profiles: ["executor", "read-only"],
    repositories: "*",
  },
  host: { runtime: (b) => ({ ...defaultRuntime(), cwd: b.root, env }) },
  trackerReads: { available: false, reason: "no GitHub in this fixture" },
  tasks: {
    store: createFileTaskStore(dir),
    worker: createThreadTaskWorker({ env }),
    limits: { leaseMs: 300, pollIntervalMs: 50 },
  },
});
