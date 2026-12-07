// A SYNTHETIC, disposable project for the example: a temporary Git repository, never your own
// checkout. In a real project the source and its history exist already; none of this is needed.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface Project {
  root: string;
  write(file: string, text: string): void;
  commit(message: string): void;
  dispose(): void;
}

export function createProject(): Project {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-architecture-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "agent@example.invalid");
  git("config", "user.name", "Example Agent");
  git("config", "commit.gpgsign", "false");
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write(
    "tsconfig.json",
    '{ "compilerOptions": { "module": "nodenext", "moduleResolution": "nodenext", "strict": true } }\n',
  );
  write("src/storage/db.ts", 'export const rows = (): string[] => ["widget"];\n');
  write(
    "src/api/client.ts",
    'import { rows } from "../storage/db.ts";\n\nexport const list = () => rows();\n',
  );
  write(
    "src/ui/view.ts",
    'import { list } from "../api/client.ts";\n\nexport const render = () => list().join(", ");\n',
  );
  return {
    root,
    write,
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "-m", message);
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
