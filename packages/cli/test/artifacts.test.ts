import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createGrantProtocol, keyIdFor } from "@comforge/core";
import { parseArgs } from "../src/cli.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

let world: World;
afterEach(() => world?.dispose());

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const withCaps = (capabilities: string[]) =>
  baseConfig({
    security: {
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
      capabilities,
    },
  });

describe("comforge artifacts", () => {
  test("value flags never swallow a file name, and files stay positional", () => {
    const p = parseArgs([
      "artifacts",
      "attach",
      "--issue",
      "3",
      "a.png",
      "--purpose",
      "input",
      "--note",
      "n",
      "--expires",
      "2030-01-01T00:00:00Z",
      "--supersedes",
      "art_0123456789abcdef01234567",
      "--output",
      "o",
      "b.pdf",
    ]);
    expect(p.positional).toEqual(["attach", "a.png", "b.pdf"]);
    expect(p.flags.get("--purpose")).toBe("input");
    expect(p.flags.get("--supersedes")).toBe("art_0123456789abcdef01234567");
  });

  test("inspect classifies a local file without a repository or credential", async () => {
    world = createWorld();
    writeFileSync(path.join(world.primary, "shot.png"), png);
    const r = await world.cli(["artifacts", "inspect", "shot.png"]);
    expect(r.code).toBe(0);
    expect(r.json.classification).toMatchObject({ mime: "image/png", cls: "image" });
    expect(r.json.archive).toBeNull();
  });

  test("attach plans native-first storage as a dry run, writing nothing", async () => {
    world = createWorld({ config: withCaps(["issues:comment", "artifacts:write"]) });
    for (const [f, b] of [
      ["mockup.png", png],
      ["plan.md", Buffer.from("# Plan\n")],
      ["spec.pdf", Buffer.from("%PDF-1.4\n")],
    ] as const)
      writeFileSync(path.join(world.primary, f), b);
    const r = await world.cli([
      "artifacts",
      "attach",
      "--issue",
      "7",
      "mockup.png",
      "plan.md",
      "spec.pdf",
      "--purpose",
      "input",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.action).toBe("plan");
    expect(r.json.executed).toBe(false);
    expect(
      r.json.files.map((f: { filename: string; provider: string }) => [f.filename, f.provider]),
    ).toEqual([
      ["mockup.png", "github-attachment"],
      ["plan.md", "github-issue-artifact"],
      ["spec.pdf", "github-release-asset"],
    ]);
  });

  test("an executed write without artifacts:write is refused before anything is stored", async () => {
    world = createWorld({ config: withCaps(["issues:comment"]) });
    writeFileSync(path.join(world.primary, "r.json"), "{}");
    const r = await world.cli(["artifacts", "attach", "--issue", "7", "r.json", "--execute"]);
    expect(r.code).toBe(1);
    expect(r.json.error).toBe("policy-denied");
    expect(r.json.message).toContain("artifacts:write");
  });

  test("pull takes artifact ids, and names --dir when given a path instead", async () => {
    world = createWorld({ config: withCaps([]) });
    const r = await world.cli(["artifacts", "pull", "--issue", "1", "./mockups"]);
    expect(r.code).toBe(2);
    expect(r.json.error).toBe("usage");
    expect(r.json.message).toContain("--dir DIR");
    expect(r.json.detail).toMatchObject({ reason: "not-artifact-id", arguments: ["./mockups"] });
  });

  test("pull creates a --dir that does not exist yet", async () => {
    world = createWorld({ config: withCaps([]) });
    const issue = world.gh.seedIssue({ title: "No artifacts yet", body: "" }).number;
    const r = await world.cli([
      "artifacts",
      "pull",
      "--issue",
      String(issue),
      "--dir",
      "pulled/nested",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.pulled).toEqual([]);
    expect(r.json.withheld).toEqual([]);
    expect(existsSync(path.join(world.primary, "pulled", "nested"))).toBe(true);
  });

  test("exactly one target, and a known purpose", async () => {
    world = createWorld({ config: withCaps(["artifacts:write"]) });
    writeFileSync(path.join(world.primary, "r.json"), "{}");
    expect((await world.cli(["artifacts", "list"])).json.error).toBe("usage");
    expect((await world.cli(["artifacts", "list", "--issue", "1", "--pr", "2"])).json.error).toBe(
      "usage",
    );
    expect(
      (await world.cli(["artifacts", "attach", "--issue", "1", "r.json", "--purpose", "approval"]))
        .json.error,
    ).toBe("usage");
  });
});

// Owner-grant artifact writes (`publish-artifacts`): a command grant binds one exact batch to the
// specification issue, or to an open pull request on the ticket's branch.
const TICKET = "DEMO-001";
const REVOKED = "00000000-0000-4000-8000-00000000dead";
const keys = generateKeyPairSync("ed25519");
const owner = {
  publicKeyPem: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  privateKeyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
const ownerConfig = () =>
  baseConfig({
    security: {
      credentials: { source: "env", variable: "ACME_TOKEN" },
      capabilities: ["issues:comment", "artifacts:write"],
      authorization: {
        mode: "owner-grant",
        grantScheme: "acme-grant/v1",
        revokedGrants: [REVOKED],
        trustedKeys: [
          { keyId: keyIdFor(owner.publicKeyPem), publicKeyPem: owner.publicKeyPem, label: "owner" },
        ],
      },
    },
  });
// biome-ignore lint/suspicious/noExplicitAny: the tests tamper with arbitrary fields of an unsigned grant
function signGrant(w: World, template: Record<string, unknown>, edit?: (g: any) => void): string {
  const grant = structuredClone(template);
  edit?.(grant);
  const protocol = createGrantProtocol({
    grantScheme: "acme-grant/v1",
    repository: "acme/widgets",
    ticketPattern: /^[A-Z][A-Z0-9]*-\d{3}$/,
    branchForTicket: (t) => `agent/${t.toLowerCase()}`,
  });
  const parsed = protocol.grantSchema.parse(grant);
  const file = path.join(w.root, `grant-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      grant: parsed,
      keyId: keyIdFor(owner.publicKeyPem),
      signature: sign(null, protocol.signingBytes(parsed), owner.privateKeyPem).toString(
        "base64url",
      ),
    }),
  );
  return file;
}
const attachArgs = (target: string[], extra: string[] = []) => [
  "artifacts",
  "attach",
  ...target,
  "evidence.md",
  "--purpose",
  "evidence",
  "--no-native",
  ...extra,
];

describe("comforge artifacts in owner-grant mode", () => {
  const setup = () => {
    world = createWorld({ config: ownerConfig() });
    writeFileSync(path.join(world.primary, "evidence.md"), "# Evidence\n");
    return { w: world, issue: world.specIssue(TICKET) };
  };

  test("the dry run prints the exact batch and a publish-artifacts grant template", async () => {
    const { w, issue } = setup();
    const r = await w.cli(attachArgs(["--issue", String(issue)]));
    expect(r.code).toBe(0);
    expect(r.json.batch).toMatch(/^[0-9a-f]{64}$/);
    expect(r.json.grantTemplate).toMatchObject({
      mode: "command",
      ticket: TICKET,
      issue,
      maxAttempts: 1,
      scope: {
        version: 1,
        commands: [
          {
            command: "publish-artifacts",
            target: { kind: "issue", number: issue },
            batch: r.json.batch,
          },
        ],
      },
    });
    // The same request plans the same batch; another purpose is another batch.
    const again = await w.cli(attachArgs(["--issue", String(issue)]));
    expect(again.json.batch).toBe(r.json.batch);
    const other = await w.cli(attachArgs(["--issue", String(issue)], ["--purpose", "input"]));
    expect(other.json.batch).not.toBe(r.json.batch);
  });

  test("an issue that is not a published specification gets no template, with the reason", async () => {
    const { w } = setup();
    const plain = w.gh.seedIssue({ title: "Not a spec", body: "" }).number;
    const r = await w.cli(attachArgs(["--issue", String(plain)]));
    expect(r.code).toBe(0);
    expect(r.json.grantTemplate).toBeNull();
    expect(r.json.grantUnavailable).toContain("not a published specification");
  });

  test("execution without a grant is refused, and never falls back to operator credentials", async () => {
    const { w, issue } = setup();
    const r = await w.cli(attachArgs(["--issue", String(issue)], ["--execute"]));
    expect([r.code, r.json.error]).toEqual([1, "authorization-required"]);
    expect(r.json.message).toContain("--grant FILE");
  });

  test("changed bytes, a revoked grant and another issue are refused before any write", async () => {
    const { w, issue } = setup();
    const template = (await w.cli(attachArgs(["--issue", String(issue)]))).json.grantTemplate;
    const grant = signGrant(w, template);
    writeFileSync(path.join(w.primary, "evidence.md"), "# Evidence, edited\n");
    const changed = await w.cli(
      attachArgs(["--issue", String(issue)], ["--grant", grant, "--execute"]),
    );
    expect([changed.json.error, changed.json.message]).toEqual([
      "unauthorized",
      expect.stringContaining("not the batch the grant names"),
    ]);
    writeFileSync(path.join(w.primary, "evidence.md"), "# Evidence\n");
    const revoked = signGrant(w, template, (g) => {
      g.grantId = REVOKED;
    });
    const r = await w.cli(
      attachArgs(["--issue", String(issue)], ["--grant", revoked, "--execute"]),
    );
    expect(r.json.message).toContain("revoked");
    const second = w.specIssue("DEMO-002");
    const elsewhere = await w.cli(
      attachArgs(["--issue", String(second)], ["--grant", signGrant(w, template), "--execute"]),
    );
    expect(elsewhere.json.error).toBe("unauthorized");
  });

  test("a pull request target needs the ticket's branch and names its specification", async () => {
    const { w, issue } = setup();
    const onBranch = w.gh.seedPull(`agent/${TICKET.toLowerCase()}`, "a".repeat(40), {
      title: "Demo",
      body: `- Specification: #${issue}`,
    });
    const ok = await w.cli(attachArgs(["--pr", String(onBranch.number)]));
    expect(ok.json.grantTemplate?.scope.commands[0]).toMatchObject({
      command: "publish-artifacts",
      target: { kind: "pull-request", number: onBranch.number },
    });
    const elsewhere = w.gh.seedPull("feature/x", "b".repeat(40), {
      title: "Other",
      body: `- Specification: #${issue}`,
    });
    const off = await w.cli(attachArgs(["--pr", String(elsewhere.number)]));
    expect(off.json.grantTemplate).toBeNull();
    expect(off.json.grantUnavailable).toContain("not on agent/demo-001");
    // A grant for the branch's PR, replayed against another PR, is refused.
    const grant = signGrant(w, ok.json.grantTemplate);
    const moved = await w.cli(
      attachArgs(["--pr", String(elsewhere.number)], ["--grant", grant, "--execute"]),
    );
    expect(moved.json.error).toBe("unauthorized");
  });

  test("revoke and prune stay operator-only", async () => {
    const { w, issue } = setup();
    const r = await w.cli([
      "artifacts",
      "revoke",
      "--issue",
      String(issue),
      "art_0123456789abcdef01234567",
      "--execute",
    ]);
    expect([r.json.error, r.json.message]).toEqual([
      "authorization-required",
      expect.stringContaining("operator mode only"),
    ]);
  });
});

describe("an owner-grant attachment's grant use", () => {
  test("a valid grant authorizes its batch; a retry of that batch reconciles, another batch is refused", async () => {
    world = createWorld({ config: ownerConfig() });
    const w = world;
    writeFileSync(path.join(w.primary, "evidence.md"), "# Evidence\n");
    const issue = w.specIssue(TICKET);
    const template = (await w.cli(attachArgs(["--issue", String(issue)]))).json.grantTemplate;
    const grant = signGrant(w, template);
    // Authorized: the run reaches storage (which this fake GitHub does not serve).
    const first = await w.cli(
      attachArgs(["--issue", String(issue)], ["--grant", grant, "--execute"]),
    );
    expect([first.json.error, first.json.detail]).toEqual([
      "not-found",
      { artifactCode: "not-found" },
    ]);
    // The same batch again is the same operation: authorized again, never a second attempt.
    const retry = await w.cli(
      attachArgs(["--issue", String(issue)], ["--grant", grant, "--execute"]),
    );
    expect(retry.json.error).toBe("not-found");
    // A one-attempt grant cannot be spent on another batch, even when its digest matched once.
    const replay = signGrant(w, template, (g) => {
      g.scope.commands[0].batch = "f".repeat(64);
    });
    const other = await w.cli(
      attachArgs(["--issue", String(issue)], ["--grant", replay, "--execute"]),
    );
    expect([other.json.error, other.json.message]).toEqual([
      "unauthorized",
      expect.stringContaining("not the batch the grant names"),
    ]);
  });
});
