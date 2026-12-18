/**
 * Seeds a directory with the engine fixture's configuration and two discovered jobs, for the
 * native integration tests: `bun engine/test/seed.ts <empty directory>`.
 */
import { fixture } from "./fixture.ts";

const target = process.argv[2];
if (!target?.startsWith("/")) throw new Error("usage: seed.ts <absolute empty directory>");
const f = fixture({ root: target });
await f.seed.scan({ record: true });
process.stdout.write(`${JSON.stringify({ configFile: f.configFile, stateDirectory: f.stateDirectory })}\n`);
