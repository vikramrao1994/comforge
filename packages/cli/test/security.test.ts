import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderSecurity } from "../src/commands/security.ts";
import { parseConfig, trustedPart } from "../src/config.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// `comforge security`: the command contract over @comforge/validation's security engine, and
// verification.security in `verify`. The engine's rules are tested in packages/validation.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";

const POLICY = JSON.stringify({
  schema: "comforge-security-policy/v1",
  rules: [
    { id: "agent", type: "agent-permissions", action: "deny" },
    { id: "secrets", type: "secrets", action: "deny" },
  ],
});
const SETTINGS = (allow: string[]) =>
  JSON.stringify({ permissions: { allow, deny: ["Bash(rm:*)"] } });

function write(dir: string, file: string, content: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
}

/** The policy and a compliant settings file committed and pushed: the trusted base. */
function securedWorld(config?: Record<string, unknown>): World {
  const w = createWorld(config ? { config } : {});
  write(w.primary, "comforge.security.json", POLICY);
  write(w.primary, ".claude/settings.json", SETTINGS(["Bash(bun test)"]));
  w.sh(w.primary, "git", "add", "-A");
  w.sh(w.primary, "git", "commit", "--quiet", "-m", "security policy");
  w.sh(w.primary, "git", "push", "--quiet", "origin", "main");
  return w;
}

describe("comforge security", () => {
  test("check judges the staged change: a broad permission exits 1 with the report", async () => {
    world = securedWorld();
    write(world.primary, ".claude/settings.json", SETTINGS(["Bash(bun test)", "Bash(*)"]));
    world.sh(world.primary, "git", "add", "-A");
    const r = await world.cli(["security", "check", "--agent"]);
    expect([r.code, r.err, r.json.outcome, r.json.binding.policy.source]).toEqual([
      1,
      "",
      "fail",
      "base",
    ]);
    expect(r.json.findings.map((f: { code: string }) => f.code)).toEqual(["allow-broad"]);
    const human = renderSecurity(r.json);
    expect(human).toContain("BLOCK [new] agent/allow-broad .claude/settings.json");
    expect(human).toContain("fix: ");
  });

  test("check --base judges committed history; validate passes the clean tree", async () => {
    world = securedWorld();
    const base = world.sh(world.primary, "git", "rev-parse", "HEAD");
    world.commitFile(world.primary, "src/a.ts", "export const a = 1;\n", "feat: a");
    const c = await world.cli(["security", "check", "--base", base]);
    expect([c.code, c.json.outcome, c.json.binding.base]).toEqual([0, "pass", base]);
    const v = await world.cli(["security", "validate"]);
    expect([v.code, v.json.outcome]).toEqual([0, "pass"]);
  });

  test("no policy is a configuration error (exit 2), never a pass", async () => {
    world = createWorld();
    write(world.primary, "a.txt", "a\n");
    world.sh(world.primary, "git", "add", "-A");
    const r = await world.cli(["security", "check"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("config-missing");
  });

  test("explain describes a code; an unknown name is refused", async () => {
    world = createWorld();
    const r = await world.cli(["security", "explain", "workflows/check-removed"]);
    expect(r.code).toBe(0);
    expect(r.json.entries[0].codes[0].code).toBe("check-removed");
    expect(renderSecurity(r.json)).toContain(
      "workflows/check-removed: a required verification step is gone",
    );
    expect((await world.cli(["security", "explain", "nope"])).code).toBe(1);
  });

  test("baseline prints a proposal and writes nothing", async () => {
    world = securedWorld();
    world.commitFile(world.primary, ".claude/settings.json", SETTINGS(["Bash(*)"]), "debt");
    const r = await world.cli([
      "security",
      "baseline",
      "--reason",
      "accepted until the guard lands",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.proposal.entries).toHaveLength(1);
    expect(r.json.proposal.entries[0].reason).toBe("accepted until the guard lands");
    expect(world.sh(world.primary, "git", "status", "--porcelain")).toBe("");
  });

  test("doctor reports an uncommitted policy as not ready", async () => {
    world = createWorld();
    write(world.primary, "comforge.security.json", POLICY);
    const r = await world.cli(["security", "doctor"]);
    expect([r.code, r.json.ready, r.json.policy.committed]).toEqual([4, false, false]);
    expect(r.json.problems[0]).toContain("not committed");
  });

  test("usage: --base belongs to check, --head needs --base", async () => {
    world = createWorld();
    expect((await world.cli(["security", "validate", "--base", "main"])).code).toBe(2);
    expect((await world.cli(["security", "check", "--head", "HEAD"])).code).toBe(2);
    expect((await world.cli(["security", "scan"])).code).toBe(2);
  });
});

describe("verification.security", () => {
  const config = () =>
    baseConfig({ verification: { security: { policy: "comforge.security.json" } } });

  async function candidate(w: World, file: string, content: string): Promise<string> {
    const issue = w.specIssue(TICKET);
    const { checkout } = (await w.cli(["start", TICKET, "--issue", String(issue)])).json;
    w.commitFile(checkout, file, content, `feat: change\n\nTicket: ${TICKET}`);
    return checkout as string;
  }

  test("a compliant change verifies PASS with the security result bound to base and head", async () => {
    world = securedWorld(config());
    const checkout = await candidate(world, "src/a.ts", "export const a = 1;\n");
    const r = await world.cli(["verify", TICKET]);
    expect([r.code, r.json.status, r.json.security.outcome]).toEqual([0, "PASS", "pass"]);
    expect(r.json.security.head).toBe(world.sh(checkout, "git", "rev-parse", "HEAD"));
    expect(r.json.security.policy.source).toBe("base");
    expect(r.json.commands.map((c: { name: string }) => c.name)).toContain("security");
  });

  test("a security regression is FAIL, and publication is refused", async () => {
    world = securedWorld(config());
    await candidate(world, ".claude/settings.json", SETTINGS(["Bash(*)"]));
    const r = await world.cli(["verify", TICKET]);
    expect([r.code, r.json.status, r.json.security.blocking]).toEqual([1, "FAIL", 1]);
    expect(r.json.security.findings[0].code).toBe("allow-broad");
    expect((await world.cli(["publish", TICKET, "--title", "A"])).code).toBe(1);
  });

  test("a change that relaxes the policy is judged by the base's policy", async () => {
    world = securedWorld(config());
    const checkout = await candidate(
      world,
      "comforge.security.json",
      JSON.stringify({ schema: "comforge-security-policy/v1", rules: [] }),
    );
    world.commitFile(
      checkout,
      ".claude/settings.json",
      SETTINGS(["Bash(*)"]),
      `feat: widen\n\nTicket: ${TICKET}`,
    );
    const r = await world.cli(["verify", TICKET]);
    expect(r.json.status).toBe("FAIL");
    expect(r.json.security.findings.map((f: { code: string }) => f.code).sort()).toEqual([
      "allow-broad",
      "policy-modified",
    ]);
  });

  test("without a policy at the trusted base, verification is UNAVAILABLE, never PASS", async () => {
    world = createWorld({ config: config() });
    await candidate(world, "comforge.security.json", POLICY);
    const r = await world.cli(["verify", TICKET]);
    expect([r.code, r.json.status]).toEqual([3, "UNAVAILABLE"]);
  });

  test("a configuration without verification.security keeps its trusted digest", () => {
    const text = JSON.stringify(baseConfig());
    const parsed = parseConfig(text, "comforge.config.json");
    expect("security" in parsed.verification).toBe(false);
    expect(JSON.stringify(trustedPart(parsed))).not.toContain('"security":{"policy"');
  });
});

describe("the @comforge/validation peer", () => {
  // `comforge security` tells a user to install the validation version this CLI pins as its
  // peer, so that version must ship the security engine (first released in 0.3.0).
  test("pins a version that has the security engine", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(import.meta.dir, "../package.json"), "utf8"),
    );
    const peer: string = manifest.peerDependencies["@comforge/validation"];
    const [major, minor] = peer.split(".").map(Number) as [number, number];
    expect(major > 0 || minor >= 3).toBe(true);
  });
});
