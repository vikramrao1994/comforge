/**
 * Seeds a directory with the engine fixture's configuration and two discovered jobs, for the
 * native integration tests: `bun engine/test/seed.ts <empty directory>`.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fixture } from "./fixture.ts";

const target = process.argv[2];
if (!target?.startsWith("/")) throw new Error("usage: seed.ts <absolute empty directory>");
const f = fixture({ root: target });
// The configured checkout is a Git repository, as a real one is: the engine's readiness check reads it.
const checkout = path.join(f.root, "widgets");
mkdirSync(checkout, { recursive: true });
if (spawnSync("git", ["init", "-q", checkout]).status !== 0) throw new Error("git init failed");
await f.seed.scan({ record: true });
process.stdout.write(`${JSON.stringify({ configFile: f.configFile, stateDirectory: f.stateDirectory })}\n`);
