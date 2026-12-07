// A SYNTHETIC, disposable repository for the example: a temporary directory, never your own
// checkout. Every document is invented. In a real project the repository exists already, and
// none of this file is needed.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface Sandbox {
  root: string;
  write(file: string, text: string): void;
  commit(message: string): string;
  dispose(): void;
}

export function createSandbox(files: Record<string, string>): Sandbox {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-knowledge-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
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
      git("add", "--", "docs", "README.md");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
  for (const [file, text] of Object.entries(files)) sandbox.write(file, text);
  sandbox.commit("docs: decisions and reports");
  return sandbox;
}

export const DECISION = "docs/decisions/0001-retry-budget.md";
export const AMENDMENT =
  "\n## Amendment\n\nA circuit breaker opens after the third failed retry.\n";

export const DOCUMENTS: Record<string, string> = {
  "README.md": "# Widgets\n\nAn invented service that imports supplier catalogues.\n",
  [DECISION]: [
    "# 0001 Retry budget for supplier feeds",
    "",
    "## Context",
    "",
    "Supplier feeds time out under load and retries amplified the outage.",
    "",
    "## Decision",
    "",
    "Retry a supplier feed at most three times, with exponential backoff and jitter.",
    "",
  ].join("\n"),
  "docs/reports/ACME-101-supplier-feed-report.md": [
    "# ACME-101 Supplier feed incident report",
    "",
    "## Findings",
    "",
    "Unbounded retries against a slow supplier feed exhausted the worker pool.",
    "",
  ].join("\n"),
};
