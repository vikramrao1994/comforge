// A SYNTHETIC, disposable repository for the example: a temporary directory, never your own
// checkout. Nothing is pushed anywhere. In a real project the repository and its history exist
// already, and none of this file is needed.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface Sandbox {
  root: string;
  write(file: string, text: string): void;
  commit(message: string): void;
  git(...args: string[]): string;
  dispose(): void;
}

export function createSandbox(): Sandbox {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-secure-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "agent@example.invalid");
  git("config", "user.name", "Example Agent");
  git("config", "commit.gpgsign", "false");
  return {
    root,
    git,
    write(file, text) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    },
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "-m", message);
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
