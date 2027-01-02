import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../src/cli.ts";
import { type Runtime, spawnRun } from "../src/runtime.ts";
import { gitEnv } from "./harness.ts";

/** Repositories for the onboarding tests: real ones, no network, every child process recorded. */
const scratches: string[] = [];
export const dispose = () => {
  for (const s of scratches.splice(0)) rmSync(s, { recursive: true, force: true });
};
export interface Repo {
  dir: string;
  plan: string;
  rt: Runtime;
  ran: string[][];
  write(file: string, text: string): void;
  read(file: string): string;
  git(...args: string[]): string;
  // biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
  cli(...args: string[]): Promise<{ code: number; json: any }>;
  // biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
  makePlan(...args: string[]): Promise<any>;
}
export function repo(
  files: Record<string, string>,
  o: { remote?: string | null; commit?: boolean } = {},
): Repo {
  const scratch = mkdtempSync(path.join(tmpdir(), "comforge-plan-"));
  scratches.push(scratch);
  const [home, dir] = [path.join(scratch, "home"), path.join(scratch, "app")];
  mkdirSync(home);
  mkdirSync(dir);
  // A comforge on PATH, as an installed one is: printed commands name it. Nothing here starts it.
  const bin = path.join(scratch, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "comforge"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
  const env = { ...gitEnv(home) };
  env.PATH = `${bin}:${env.PATH}`;
  const ran: string[][] = [];
  const rt: Runtime = {
    cwd: dir,
    env,
    now: () => 1_900_000_000_000,
    run: (c, a, opt) => {
      ran.push([c, ...a]);
      return spawnRun(c, a, opt);
    },
  };
  const git = (...args: string[]) => {
    const r = spawnRun("git", args, { cwd: dir, env });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  git("init", "--quiet", "-b", "main");
  if (o.remote !== null)
    git("remote", "add", "origin", o.remote ?? "https://github.com/acme/widgets.git");
  for (const [f, t] of Object.entries(files)) write(f, t);
  if (o.commit !== false && Object.keys(files).length > 0) {
    git("add", "-A");
    git("commit", "--quiet", "-m", "seed");
  }
  const cli = async (...args: string[]) => {
    let out = "";
    const take = (t: string) => {
      out += t;
    };
    const code = await main([...args, "--json"], rt, { out: take, err: take });
    return { code, json: JSON.parse(out) };
  };
  const plan = path.join(scratch, "plan.json");
  return {
    dir,
    plan,
    rt,
    ran,
    write,
    read: (f) => readFileSync(path.join(dir, f), "utf8"),
    git,
    cli,
    makePlan: async (...args) => {
      const r = await cli("onboarding", "plan", ...args);
      if (r.code !== 0) throw new Error(JSON.stringify(r.json));
      writeFileSync(plan, JSON.stringify(r.json));
      return r.json;
    },
  };
}
/** Every file outside .git, with its content or its link. */
export function tree(dir: string, at = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(path.join(dir, at), { withFileTypes: true })) {
    const rel = path.join(at, e.name);
    if (rel === ".git") continue;
    if (e.isDirectory()) Object.assign(out, tree(dir, rel));
    else
      out[rel] = lstatSync(path.join(dir, rel)).isSymbolicLink()
        ? "link"
        : readFileSync(path.join(dir, rel), "utf8");
  }
  return out;
}
type Kinds = { operations: { path: string; kind: string; reasonCode: string }[] };
export const kinds = (plan: Kinds): Record<string, string> =>
  Object.fromEntries(plan.operations.map((o) => [o.path, `${o.kind}:${o.reasonCode}`]));
export const TS = {
  "package.json": JSON.stringify({
    name: "app",
    scripts: { test: "touch RAN", lint: "touch RAN" },
    devDependencies: { vitest: "5.0.0" },
  }),
  "tsconfig.json": "{}\n",
  "src/a/index.ts": "export const a = 1;\n",
  "src/b/index.ts": 'import { a } from "../a/index.ts";\nexport const b = a;\n',
};
export const GO = {
  "go.mod": "module example.com/x\n\ngo 1.22\n",
  "internal/a/a.go": "package a\n\nfunc A() {}\n",
};
export const RUST = {
  "Cargo.toml": '[package]\nname = "x"\nversion = "0.1.0"\n',
  "src/main.rs": "fn main() {}\n",
};
