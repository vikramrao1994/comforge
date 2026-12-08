/**
 * SessionStart hook for Claude Code: `bun tooling/agents/sessionStart.ts`. Prints a few lines of
 * metadata that Claude Code adds to the session's context: whether the published harness is
 * installed at its pin (without it every checked call is denied), and which delegation contracts
 * are active, expired or malformed. It reads no transcript, holds no credential, writes nothing
 * and never blocks the session (it always exits 0). Contracts are never adopted automatically:
 * a stale one is reported so the primary revokes it.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { contractsDir, gitCommonDir, gitTopLevel, loadContracts } from "./roleGuard.ts";

const version = (file: string, key: string) => {
  try {
    const json = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const deps = (json.dependencies ?? {}) as Record<string, string>;
    return key === "version" ? (json.version as string | undefined) : deps[key];
  } catch {
    return undefined;
  }
};

export function sessionNotes(cwd: string, now = new Date()): string[] {
  const root = gitTopLevel(cwd);
  if (!root) return [];
  const notes: string[] = [];
  const pinned = version(path.join(root, "harness/package.json"), "@comforge/cli");
  const installed = version(
    path.join(root, "harness/node_modules/@comforge/cli/package.json"),
    "version",
  );
  if (!pinned) notes.push("harness: harness/package.json pins no @comforge/cli.");
  else if (installed !== pinned)
    notes.push(
      `harness: @comforge/cli ${pinned} is pinned but ${installed ?? "nothing"} is installed; every checked tool call is denied until \`bun run harness:install\`.`,
    );
  if (!existsSync(path.join(root, "context/routing.json")))
    notes.push("routing: context/routing.json is missing.");
  const common = gitCommonDir(cwd);
  if (common) {
    const { contracts, problems } = loadContracts(contractsDir(common), now);
    for (const c of contracts)
      notes.push(
        `delegation: contract ${c.task} is active for ${c.worktree} until ${c.expiresAt}; verify then revoke it when the work is accepted.`,
      );
    for (const p of problems)
      notes.push(
        `delegation: ignored contract ${p}; revoke it (bun tooling/agents/contract.ts revoke --task <id>).`,
      );
  }
  return notes;
}

if (import.meta.main) {
  try {
    const notes = sessionNotes(process.cwd());
    if (notes.length)
      process.stdout.write(`Comforge session check:\n${notes.map((n) => `- ${n}`).join("\n")}\n`);
  } catch {}
  process.exit(0);
}
