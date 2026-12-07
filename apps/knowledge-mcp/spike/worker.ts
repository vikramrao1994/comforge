import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import wasmModule from "@sqlite.org/sqlite-wasm/sqlite3.wasm";
import bundleBytes from "../.bundle/comforge.sqlite";
import { createWasmOpener } from "./sqliteWasm.ts";

export default {
  async fetch(req: Request): Promise<Response> {
    const out: Record<string, unknown> = {};
    const t0 = performance.now();
    try {
      const fs = await import("node:fs");
      try {
        fs.writeFileSync("/tmp/probe", "x");
        out.tmpWrite = fs.readFileSync("/tmp/probe", "utf8");
      } catch (e: any) {
        out.tmpWrite = String(e?.message ?? e);
      }
      out.fsExists = typeof fs.existsSync;
    } catch (e: any) {
      out.fs = String(e?.message ?? e);
    }
    try {
      const cp = await import("node:child_process");
      out.childProcess = typeof cp.spawnSync;
    } catch (e: any) {
      out.childProcess = String(e?.message ?? e);
    }
    try {
      const s3 = await sqlite3InitModule({
        instantiateWasm: (imports: any, cb: any) => {
          const inst = new WebAssembly.Instance(wasmModule, imports);
          cb(inst, wasmModule);
          return inst.exports;
        },
      } as any);
      const w = createWasmOpener(s3 as any);
      out.sqlite = w.version;
      out.wasmInitMs = performance.now() - t0;
      const b = await import("@comforge/knowledge/bundle");
      out.bundleModule = typeof b.openKnowledgeBundle;
    } catch (e: any) {
      out.error = String(e?.stack ?? e).slice(0, 800);
    }
    out.bundleBytes = (bundleBytes as ArrayBuffer).byteLength;
    return Response.json(out);
  },
};
