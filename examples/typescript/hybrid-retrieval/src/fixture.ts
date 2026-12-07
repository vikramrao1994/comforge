// SYNTHETIC parts of the example, never needed in a real project:
// - a disposable Git repository with invented documents, in a temporary directory;
// - a stand-in embedder that hashes words into a vector locally (no network, deterministic).
//   Its ranking is meaningless; it only exercises the plumbing a real provider plugs into.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Embedder } from "@comforge/knowledge/semantic";

export function hashingEmbedder(): Embedder {
  const dimensions = 1536;
  return {
    model: "hashing-stand-in",
    dimensions,
    async embed(inputs) {
      return inputs.map((text) => {
        const v = new Float32Array(dimensions);
        for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
          let h = 2166136261;
          for (const c of word) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
          v[h % dimensions] = (v[h % dimensions] ?? 0) + 1;
        }
        return v;
      });
    },
  };
}

/** A provider that is down: every call fails the way a real outage would. */
export function unavailableEmbedder(): Embedder {
  return {
    model: "hashing-stand-in",
    dimensions: 1536,
    async embed() {
      throw new Error("provider unavailable");
    },
  };
}

export interface Sandbox {
  root: string;
  write(file: string, text: string): void;
  commit(message: string): void;
  dispose(): void;
}

export function createSandbox(): Sandbox {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-hybrid-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "author@example.invalid");
  git("config", "user.name", "Example Author");
  git("config", "commit.gpgsign", "false");
  const sandbox: Sandbox = {
    root,
    write(file, text) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    },
    commit(message) {
      git("add", "--", "docs");
      git("commit", "-q", "-m", message);
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
  sandbox.write(
    "docs/decisions/0001-retry-budget.md",
    "# 0001 Retry budget\n\n## Decision\n\nRetry a supplier feed at most three times.\n",
  );
  sandbox.write(
    "docs/decisions/0002-cache-expiry.md",
    "# 0002 Cache expiry\n\n## Decision\n\nCatalogue prices leave the cache after 15 minutes.\n",
  );
  sandbox.commit("docs: decisions");
  return sandbox;
}
