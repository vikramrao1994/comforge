/**
 * The primary agent's delegation tool (skill contributor-delegation):
 *
 *   bun tooling/agents/contract.ts create --task ID --worktree DIR --allow GLOB [--allow GLOB…]
 *                                         [--command "CMD"…] [--hours N]
 *   bun tooling/agents/contract.ts verify --task ID [--digest HEX]
 *   bun tooling/agents/contract.ts revoke --task ID
 *   bun tooling/agents/contract.ts list
 *
 * `create` validates the contract with the same parser the role guard uses, writes it to the
 * Git common directory (outside every worktree, where no worker may write), takes the ownership
 * baseline of the worktree and prints the contract digest and the handoff block for the prompt.
 * `verify` compares the worktree with that baseline and exits 1 on any change outside the
 * contract (`OWNERSHIP_ESCAPE`); it changes no file. `revoke` deletes the contract so the guard
 * refuses the worker again. Exit: 0 ok, 1 escape or refused, 2 usage.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { BASELINE_SCHEMA, type Baseline, takeBaseline, verifyOwnership } from "./ownership.ts";
import { CONTRACT_SCHEMA, type Contract, IMPLEMENTER, parseContract } from "./policy.ts";
import { contractsDir, gitCommonDir } from "./roleGuard.ts";

type Args = {
  _: string[];
  task?: string;
  worktree?: string;
  allow: string[];
  command: string[];
  hours?: string;
  digest?: string;
};

function parseArgs(argv: string[]): Args {
  const a: Args = { _: [], allow: [], command: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i] as string;
    const v = argv[i + 1];
    if (k === "--allow" || k === "--command") {
      if (v === undefined) throw new Error(`${k} needs a value`);
      a[k === "--allow" ? "allow" : "command"].push(v);
      i++;
    } else if (k === "--task" || k === "--worktree" || k === "--hours" || k === "--digest") {
      if (v === undefined) throw new Error(`${k} needs a value`);
      a[k.slice(2) as "task" | "worktree" | "hours" | "digest"] = v;
      i++;
    } else a._.push(k);
  }
  return a;
}

const digestOf = (contract: Contract, baseline: Baseline) =>
  createHash("sha256").update(JSON.stringify({ contract, baseline })).digest("hex");

function storeDir(cwd: string): string {
  const common = gitCommonDir(cwd);
  if (!common) throw new Error("not inside a Git repository");
  return path.join(common, "comforge-agents");
}

function read<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export function handoff(contract: Contract, digest: string): string {
  return [
    `Task: ${contract.task}`,
    `Working directory: ${contract.worktree}`,
    `Allowed writes (repository-relative): ${contract.allowedWrites.join(", ")}`,
    `Extra permitted commands: ${contract.commands.length ? contract.commands.join(" ; ") : "none"}`,
    `Contract expires: ${contract.expiresAt}`,
    `Contract digest: ${digest}`,
  ].join("\n");
}

function run(
  argv: string[],
  cwd = process.cwd(),
  out: (s: string) => unknown = (s: string) => process.stdout.write(`${s}\n`),
): number {
  const args = parseArgs(argv);
  const action = args._[0];
  const store = storeDir(cwd);
  const contracts = contractsDir(path.dirname(store));
  const baselines = path.join(store, "baselines");
  if (action === "list") {
    for (const f of existsSync(contracts) ? readdirSync(contracts).sort() : []) {
      const parsed = parseContract(read(path.join(contracts, f)), new Date());
      out(
        typeof parsed === "string"
          ? `${f}: INVALID ${parsed}`
          : `${parsed.task}: ${parsed.worktree} until ${parsed.expiresAt}`,
      );
    }
    return 0;
  }
  if (!args.task) throw new Error("--task is required");
  const contractFile = path.join(contracts, `${args.task}.json`);
  const baselineFile = path.join(baselines, `${args.task}.json`);
  if (action === "create") {
    if (!args.worktree) throw new Error("--worktree is required");
    if (existsSync(contractFile))
      throw new Error(
        `a contract for ${args.task} exists; revoke it first (a new task needs a new contract)`,
      );
    const now = new Date();
    const hours = Number(args.hours ?? "4");
    const raw = {
      schema: CONTRACT_SCHEMA,
      task: args.task,
      role: IMPLEMENTER,
      worktree: realpathSync(path.resolve(cwd, args.worktree)),
      allowedWrites: args.allow,
      commands: args.command,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + hours * 3600 * 1000).toISOString(),
    };
    const contract = parseContract(raw, now);
    if (typeof contract === "string") {
      out(`refused: ${contract}`);
      return 1;
    }
    const baseline = takeBaseline(contract.task, contract.worktree, now);
    mkdirSync(contracts, { recursive: true });
    mkdirSync(baselines, { recursive: true });
    writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`, { mode: 0o600 });
    writeFileSync(contractFile, `${JSON.stringify(contract, null, 2)}\n`, { mode: 0o600 });
    out(handoff(contract, digestOf(contract, baseline)));
    return 0;
  }
  if (action === "verify") {
    if (!existsSync(contractFile) || !existsSync(baselineFile)) {
      out(`refused: no contract and baseline for ${args.task}`);
      return 1;
    }
    const contract = read<Contract>(contractFile);
    const baseline = read<Baseline>(baselineFile);
    if (baseline.schema !== BASELINE_SCHEMA)
      throw new Error("the baseline is not a comforge-agent-ownership-baseline/v1 document");
    const digest = digestOf(contract, baseline);
    if (args.digest && args.digest !== digest) {
      out(
        `refused: the contract or baseline changed since create (digest ${digest}, expected ${args.digest})`,
      );
      return 1;
    }
    const verdict = verifyOwnership(baseline, contract);
    out(JSON.stringify({ ...verdict, digest }, null, 2));
    if (!verdict.ok)
      out("OWNERSHIP_ESCAPE: reject or quarantine these changes; nothing was modified.");
    return verdict.ok ? 0 : 1;
  }
  if (action === "revoke") {
    rmSync(contractFile, { force: true });
    rmSync(baselineFile, { force: true });
    out(`revoked ${args.task}`);
    return 0;
  }
  throw new Error("usage: contract.ts create|verify|revoke|list");
}

if (import.meta.main) {
  try {
    process.exit(run(process.argv.slice(2)));
  } catch (e) {
    process.stderr.write(`contract: ${(e as Error).message}\n`);
    process.exit(2);
  }
}

export { run };
