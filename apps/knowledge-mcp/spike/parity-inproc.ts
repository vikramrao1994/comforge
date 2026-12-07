import { readFileSync } from "node:fs";
import { parsePolicy } from "@comforge/knowledge";
import { openKnowledgeBundle } from "@comforge/knowledge/bundle";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createWasmOpener } from "./sqliteWasm.ts";

const [file, policyFile, queriesFile] = process.argv.slice(2);
const policy = parsePolicy(JSON.parse(readFileSync(policyFile, "utf8")).policy);
const desc = JSON.parse(readFileSync(`${file}.json`, "utf8"));
const wasm = createWasmOpener((await sqlite3InitModule()) as never);
wasm.register(file, new Uint8Array(readFileSync(file)));
const expect = { repository: desc.repository, revision: desc.revision, sha256: desc.sha256 };
const native = openKnowledgeBundle({ file, sqlite: await runtimeSqlite(), policy, expect });
const viaWasm = openKnowledgeBundle({ file, sqlite: wasm.opener, policy, expect });
console.log(
  "health",
  native.health,
  viaWasm.health,
  native.refusal,
  viaWasm.refusal,
  "sqlite",
  wasm.version,
);
const strip = (o: any) =>
  JSON.parse(JSON.stringify(o, (k, v) => (k === "checkedAt" ? undefined : v)));
const cases = JSON.parse(readFileSync(queriesFile, "utf8")).cases;
let diff = 0;
for (const c of cases) {
  const run = (b: any) => {
    try {
      return strip(c.kind === "search" ? b.search(c.input) : b.get(c.input));
    } catch (e: any) {
      return { error: e.name, msg: e.message.slice(0, 120) };
    }
  };
  const a = JSON.stringify(run(native)),
    b = JSON.stringify(run(viaWasm));
  if (a !== b) {
    diff++;
    console.log("DIFF", c.id, a.slice(0, 200), "\n   ", b.slice(0, 200));
  }
}
console.log(`cases ${cases.length} differences ${diff}`);
