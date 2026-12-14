/**
 * Run by tasks.test.ts as one of several processes: waits until `startAt`, enters the file task
 * store's exclusive section, marks itself inside it for `holdMs`, and prints `OVERLAP` if another
 * process's mark is there too. Then prints `DONE`.
 */
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createFileTaskStore } from "../../src/tasks.ts";

const [dir, marks, startAt, holdMs] = process.argv.slice(2) as [string, string, string, string];
const store = createFileTaskStore(dir);
while (Date.now() < Number(startAt)) await new Promise((r) => setTimeout(r, 1));
await store.exclusive(async () => {
  const me = path.join(marks, String(process.pid));
  writeFileSync(me, "");
  await new Promise((r) => setTimeout(r, Number(holdMs)));
  const others = readdirSync(marks).filter((f) => f !== String(process.pid));
  if (others.length > 0) console.log(`OVERLAP ${others.join(",")}`);
  rmSync(me);
});
console.log("DONE");
