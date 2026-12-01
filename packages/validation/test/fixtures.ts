import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openRepository, type Repository, type StagedChange } from "../src/repository.ts";

export interface Fixture {
  readonly root: string;
  repo(options?: {
    staged?: StagedChange[];
    tracked?: string[];
    deleted?: string[];
    git?: boolean;
  }): Repository;
  write(path: string, content: string): void;
  link(path: string, target: string): void;
  cleanup(): void;
}

/** A temporary repository tree; Git is simulated unless a test needs a real one. */
export function fixture(files: Record<string, string>): Fixture {
  const root = mkdtempSync(join(tmpdir(), "comforge-validation-"));
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  for (const [path, content] of Object.entries(files)) write(path, content);
  return {
    root,
    write,
    link(path, target) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      symlinkSync(target, join(root, path));
    },
    repo(options = {}) {
      const tracked = options.tracked ?? Object.keys(files);
      return openRepository(root, {
        ...(options.staged && { staged: options.staged }),
        git: (args) => {
          if (options.git === false) return { status: 128, stdout: "" };
          if (args[0] === "ls-files")
            return { status: 0, stdout: tracked.map((p) => `${p}\0`).join("") };
          if (args[0] === "log")
            return { status: 0, stdout: (options.deleted ?? []).map((p) => `${p}\0`).join("") };
          if (args[0] === "rev-parse") return { status: 0, stdout: "true\n" };
          return { status: 0, stdout: "" };
        },
      });
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export const TS_OPTIONS = {
  extensions: [".ts", ".tsx"],
  aliases: [] as { prefix: string; target: string }[],
  workspaces: true,
  rewriteJsExtensions: true,
};
