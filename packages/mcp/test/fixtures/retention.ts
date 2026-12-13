/**
 * Run by http.test.ts under Node (`node --expose-gc`), where SDK 2.5.0's built-in 2025-era leg
 * retains every served instance (Bun does not show it). Prints the heap growth in bytes over
 * `count` 2025-era `tools/list` requests through createHttpHandler.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHttpHandler } from "../../src/http.ts";

const count = Number(process.argv[2] ?? 1500);
// "shared": every request carries one long-lived caller signal, as an in-process client sends.
const shared = process.argv[3] === "shared" ? new AbortController().signal : undefined;
const root = mkdtempSync(path.join(tmpdir(), "comforge-retention-"));
const dir = path.join(root, "widgets");
mkdirSync(dir);
writeFileSync(path.join(dir, "comforge.config.json"), "{}\n");
const h = createHttpHandler({
  repositories: [{ id: "widgets", root: dir, owner: "acme", name: "widgets" }],
  host: {
    runtime: (b) => ({
      cwd: b.root,
      env: {},
      now: Date.now,
      run: () => ({ status: 0, stdout: "", stderr: "", timedOut: false }),
    }),
  },
  authenticate: () => ({ id: "reader", profiles: ["read-only"], repositories: "*" }),
  allowedHosts: ["h"],
  allowedOrigins: [],
  limits: { requestsPerMinute: 1_000_000_000 },
});
const headers = {
  host: "h",
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-06-18",
};
const burst = async (n: number) => {
  for (let i = 0; i < n; i++)
    await (
      await h.handle(
        new Request("https://h/mcp", {
          method: "POST",
          headers,
          ...(shared ? { signal: shared } : {}),
          body: JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/list" }),
        }),
      )
    ).arrayBuffer();
};
const gc = (globalThis as { gc?: () => void }).gc as () => void;
const heap = () => {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
};
await burst(200);
const before = heap();
await burst(count);
console.log(JSON.stringify({ grownBytes: heap() - before, count }));
rmSync(root, { recursive: true, force: true });
