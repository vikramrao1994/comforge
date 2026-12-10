import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluateHookEvent, type HookClient } from "../src/hooks/clients.ts";
import { NO_IDENTITIES, writeTargets } from "../src/hooks/policy.ts";
import { type HookOptions, telemetryFile } from "../src/hooks/runtime.ts";
import { lookupTdd } from "../src/hooks/tdd.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// The phase-aware tool-call rule, through each client's adapter (Claude Code, Codex, OpenCode)
// against a real initiative's stored TDD state. What is denied before it runs, what passes, and
// what is left to later detection by digest.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-202";

const opts = (mode: HookOptions["mode"]): HookOptions => ({
  mode,
  failClosed: true,
  servers: NO_IDENTITIES,
});

const config = (mode: "observe" | "enforce") =>
  baseConfig({
    workflow: {
      tdd: {
        mode,
        testPaths: ["test/**"],
        supportPaths: ["test/fixtures/**"],
        runner: {
          kind: "bun",
          run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
        },
      },
    },
  });

async function initiative(mode: "observe" | "enforce" = "enforce") {
  world = createWorld({ config: config(mode) });
  const issue = world.specIssue(TICKET);
  const { checkout } = (
    await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"])
  ).json;
  return checkout as string;
}

const SUM_TEST = `import { expect, test } from "bun:test";
import { sum } from "../src/sum.ts";
test("adds", () => { expect(sum(1, 2)).toBe(3); });
`;

/** One tool call as each client would send it, answered by that client's adapter. */
function ask(
  client: HookClient,
  call: { write?: string; shell?: string },
  dir: string,
  mode: HookOptions["mode"] = "enforce",
) {
  let event: unknown;
  if (client === "claude-code")
    event = call.write
      ? {
          hook_event_name: "PreToolUse",
          cwd: dir,
          tool_name: "Write",
          tool_input: { file_path: call.write, content: "x" },
        }
      : {
          hook_event_name: "PreToolUse",
          cwd: dir,
          tool_name: "Bash",
          tool_input: { command: call.shell },
        };
  else if (client === "codex")
    event = call.write
      ? {
          hook_event_name: "PreToolUse",
          cwd: dir,
          session_id: "s",
          tool_name: "apply_patch",
          tool_input: {
            command: `*** Begin Patch\n*** Add File: ${call.write}\n+x\n*** End Patch`,
          },
        }
      : {
          hook_event_name: "PreToolUse",
          cwd: dir,
          session_id: "s",
          tool_name: "Bash",
          tool_input: { command: call.shell },
        };
  else
    event = call.write
      ? { tool: "write", input: { filePath: call.write } }
      : { tool: "bash", input: { command: call.shell } };
  const r = evaluateHookEvent(client, JSON.stringify(event), opts(mode), dir);
  const code =
    r.outcome?.decision.action === "deny" ? (r.outcome.decision as { code: string }).code : null;
  return { denied: r.outcome?.effect === "deny", code, result: r };
}

const CLIENTS: HookClient[] = ["claude-code", "codex", "opencode"];

describe("native edits, every client", () => {
  test.each(
    CLIENTS,
  )("%s: implementation before RED is denied; tests may be written", async (client) => {
    const checkout = await initiative();
    // No cycle yet: neither production nor tests (tests need a baseline first).
    expect(ask(client, { write: "src/sum.ts" }, checkout).code).toBe(
      "tdd-implementation-before-red",
    );
    expect(ask(client, { write: "test/sum.test.ts" }, checkout).code).toBe(
      "tdd-phase-transition-denied",
    );
    expect(ask(client, { write: "README.md" }, checkout).denied).toBe(false);

    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "adds",
      "--allow-missing",
    ]);
    const denied = ask(client, { write: "src/sum.ts" }, checkout);
    expect([denied.denied, denied.code]).toEqual([true, "tdd-implementation-before-red"]);
    expect(ask(client, { write: "test/sum.test.ts" }, checkout).denied).toBe(false);
    expect(ask(client, { write: "comforge.config.json" }, checkout).code).toBe("tdd-policy-write");
  }, 60_000);

  test.each(
    CLIENTS,
  )("%s: after RED, verified tests are frozen and implementation is open", async (client) => {
    const checkout = await initiative();
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "adds",
      "--allow-missing",
    ]);
    mkdirSync(path.join(checkout, "test"), { recursive: true });
    writeFileSync(path.join(checkout, "test/sum.test.ts"), SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).code).toBe(0);
    expect(ask(client, { write: "src/sum.ts" }, checkout).denied).toBe(false);
    expect(ask(client, { write: "test/sum.test.ts" }, checkout).code).toBe(
      "tdd-protected-test-write",
    );
    expect(ask(client, { write: "test/fixtures/a.json" }, checkout).code).toBe(
      "tdd-protected-test-write",
    );
    expect(ask(client, { write: "bunfig.toml" }, checkout).code).toBe("tdd-protected-test-write");
  }, 60_000);
});

describe("shell routes (Claude Code Bash)", () => {
  test.each([
    ["redirection", "echo 'export const sum = 1' > src/sum.ts", true],
    ["append", "printf x >> src/sum.ts", true],
    ["tee", "echo x | tee src/sum.ts", true],
    ["mv onto", "mv /tmp/x.ts src/sum.ts", true],
    ["cp onto", "cp /tmp/x.ts src/sum.ts", true],
    ["rm", "rm -f src/old.ts", true],
    ["sed -i", "sed -i 's/a/b/' src/sum.ts", true],
    ["git restore", "git restore src/sum.ts", true],
    ["git checkout --", "git checkout -- src/sum.ts", true],
    ["compound", "bun test; echo x > src/sum.ts", true],
    ["subshell", "bash -c 'echo x > src/sum.ts'", true],
    ["cd then relative", "cd src && echo x > sum.ts", true],
    ["here-document", "cat > src/sum.ts <<'EOF'\nexport const sum = 1\nEOF", true],
    [
      "apply_patch through the shell",
      "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: src/sum.ts\n+x\n*** End Patch\nEOF",
      true,
    ],
    // Not denied before the call: detected later by digest at the next transition.
    ["opaque interpreter", "python3 -c \"open('src/sum.ts','w').write('x')\"", false],
    ["script file", "sh ./scripts/gen.sh", false],
    // Reads and test runs pass.
    ["read", "cat src/sum.ts", false],
    ["run tests", "bun test", false],
    ["writes outside the checkout", "echo x > /tmp/scratch.txt", false],
  ] as const)(
    "%s",
    async (_name, command, denied) => {
      const checkout = await initiative();
      await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds"]);
      const r = ask("claude-code", { shell: command }, checkout);
      expect(r.denied).toBe(denied);
      if (denied) expect(r.code).toBe("tdd-implementation-before-red");
    },
    60_000,
  );

  test("writing Comforge's own state is denied", async () => {
    const checkout = await initiative();
    const state = path.join(world.primary, ".git", "comforge", "initiatives", "x.json");
    expect(ask("claude-code", { shell: `echo '{}' > ${state}` }, checkout).code).toBe(
      "tdd-policy-write",
    );
  });

  test("the checkout's pointer to that state cannot be removed or redirected", async () => {
    const checkout = await initiative();
    for (const command of [
      "git config --unset comforge.primaryCheckout",
      "git config --local comforge.primaryCheckout /tmp/elsewhere",
      "echo > .git/config",
    ])
      expect(ask("claude-code", { shell: command }, checkout).code).toBe("tdd-policy-write");
    expect(ask("codex", { write: ".git/config" }, checkout).code).toBe("tdd-policy-write");
    expect(ask("claude-code", { shell: "git config --get user.name" }, checkout).denied).toBe(
      false,
    );
  });

  test("target extraction: what a line writes, and when it cannot tell", () => {
    expect(writeTargets("cp a b && mv c d && rm e f")).toEqual({
      targets: ["b", "c", "d", "e", "f"],
      opaque: false,
    });
    expect(writeTargets("sed -i 's/x/y/' a.ts")).toEqual({ targets: ["a.ts"], opaque: false });
    expect(writeTargets("cd pkg && echo > a.ts").targets).toEqual(["pkg/a.ts"]);
    expect(writeTargets("node -e 'x'").opaque).toBe(true);
    expect(writeTargets("cd $DIR && echo > a").opaque).toBe(true);
  });
});

describe("modes and fail-safe", () => {
  test("TDD observe: the hook records would-deny and lets the call run", async () => {
    const checkout = await initiative("observe");
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1"]);
    const r = ask("claude-code", { write: "src/sum.ts" }, checkout);
    expect(r.denied).toBe(false);
    expect(r.result.stdout).toBe("");
    // Decisions are logged in the Git directory of the checkout the agent works in.
    const log = readFileSync(telemetryFile(path.join(checkout, ".git")), "utf8");
    expect(log).toContain('"decision":"would-deny"');
    expect(log).toContain('"code":"tdd-implementation-before-red"');
    expect(log).not.toContain("src/sum.ts");
  });

  test("hook observe over a TDD-enforce task records instead of denying; hook off checks nothing", async () => {
    const checkout = await initiative("enforce");
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds"]);
    expect(ask("claude-code", { write: "src/sum.ts" }, checkout, "observe").denied).toBe(false);
    expect(ask("claude-code", { write: "src/sum.ts" }, checkout, "off").result.outcome).toBeNull();
  });

  test("unreadable TDD state fails safe: writes are denied in enforce, reads still pass", async () => {
    const checkout = await initiative("enforce");
    const ns = path.join(world.primary, ".git", "comforge", "initiatives");
    const dir = path.join(ns, createHash("sha256").update(TICKET).digest("hex"));
    const latest = readdirSync(dir).sort(
      (a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10),
    )[0] as string;
    chmodSync(path.join(dir, latest), 0o600);
    writeFileSync(path.join(dir, latest), "{corrupt");
    expect(lookupTdd(checkout).kind).toBe("unavailable");
    const r = ask("claude-code", { write: "src/sum.ts" }, checkout);
    expect([r.denied, r.code]).toEqual([true, "tdd-state-unavailable"]);
    expect(ask("claude-code", { shell: "cat src/sum.ts" }, checkout).denied).toBe(false);
  });

  test("a checkout without a TDD initiative is untouched", async () => {
    await initiative("enforce");
    expect(lookupTdd(world.primary).kind).toBe("none");
    expect(ask("claude-code", { write: "src/sum.ts" }, world.primary).denied).toBe(false);
  });

  test("the hook reads the state the ledger wrote (its documented on-disk layout)", async () => {
    const checkout = await initiative("enforce");
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds"]);
    const l = lookupTdd(checkout);
    expect(l.kind).toBe("active");
    if (l.kind === "active") {
      expect(l.initiative).toBe(TICKET);
      expect(l.state.cycles[0]?.phase).toBe("test-authoring");
    }
  });
});

describe("coexistence with a TDD methodology skill", () => {
  // A methodology skill (Superpowers' test-driven-development skill is the reference: it adds
  // instructions and a SessionStart hook, no PreToolUse hook) tells the agent to write a failing
  // test, run it, then implement. Comforge does not replace it: it lets that loop through at the
  // right phase, and only its own runs (`comforge tdd red|green`) count as evidence.
  test("the skill's loop passes the hook at each step; implementation waits for verified RED", async () => {
    const checkout = await initiative("enforce");
    mkdirSync(path.join(checkout, ".claude", "skills", "test-driven-development"), {
      recursive: true,
    });
    writeFileSync(
      path.join(checkout, ".claude", "skills", "test-driven-development", "SKILL.md"),
      "---\nname: test-driven-development\n---\nWrite a failing test, watch it fail, then implement.\n",
    );
    expect(
      ask(
        "claude-code",
        { shell: `comforge tdd begin ${TICKET} --criterion AC-1 --expect adds --allow-missing` },
        checkout,
      ).denied,
    ).toBe(false);
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "adds",
      "--allow-missing",
    ]);
    // 1. The skill writes the failing test.
    expect(ask("claude-code", { write: "test/sum.test.ts" }, checkout).denied).toBe(false);
    mkdirSync(path.join(checkout, "test"), { recursive: true });
    writeFileSync(path.join(checkout, "test/sum.test.ts"), SUM_TEST);
    // 2. The skill runs the tests itself to watch them fail: allowed, but not evidence.
    expect(ask("claude-code", { shell: "bun test" }, checkout).denied).toBe(false);
    const early = ask("claude-code", { write: "src/sum.ts" }, checkout);
    expect(early.code).toBe("tdd-implementation-before-red");
    expect(early.result.stdout).toContain("comforge tdd red");
    // 3. Comforge verifies RED; the skill's implementation step is then let through.
    expect(ask("claude-code", { shell: `comforge tdd red ${TICKET}` }, checkout).denied).toBe(
      false,
    );
    expect((await world.cli(["tdd", "red", TICKET])).json.classification).toBe("accepted");
    expect(ask("claude-code", { write: "src/sum.ts" }, checkout).denied).toBe(false);
  }, 60_000);
});
