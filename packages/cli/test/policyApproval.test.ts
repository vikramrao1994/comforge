import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { baseConfig, createWorld, type World } from "./harness.ts";

// Policy change governance at verify: a relaxed policy is FAIL until the owner accepts it for the
// exact head, with a rationale. Only policy-change findings can be accepted; a missing
// authorization accepts nothing; a grant for another commit or without the capability is refused.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";

const SECURITY = JSON.stringify({
  schema: "comforge-security-policy/v1",
  rules: [
    { id: "agent", type: "agent-permissions", action: "deny" },
    { id: "policy", type: "policy-change", action: "deny" },
  ],
});
const ARCH = (mayImport: string[]) =>
  `${JSON.stringify(
    {
      schema: "comforge-architecture-policy/v1",
      domains: [
        { id: "service", root: "src/service", description: "Use cases.", mayImport: ["delivery"] },
        { id: "delivery", root: "src/delivery", description: "Delivery.", mayImport },
      ],
      rules: [{ id: "layers", type: "domain-dependencies", severity: "error" }],
    },
    null,
    2,
  )}\n`;

function write(dir: string, file: string, content: string) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
}

function governedWorld(security: Record<string, unknown>): World {
  const w = createWorld({
    config: baseConfig({
      verification: { security: { policy: "comforge.security.json" } },
      security,
    }),
  });
  write(w.primary, "comforge.security.json", SECURITY);
  write(w.primary, "comforge.architecture.json", ARCH([]));
  w.sh(w.primary, "git", "add", "-A");
  w.sh(w.primary, "git", "commit", "--quiet", "-m", "policies");
  w.sh(w.primary, "git", "push", "--quiet", "origin", "main");
  return w;
}

async function relaxed(w: World, extra: Record<string, string> = {}) {
  const issue = w.specIssue(TICKET);
  const { checkout } = (await w.cli(["start", TICKET, "--issue", String(issue)])).json;
  for (const [f, c] of Object.entries({
    "comforge.architecture.json": ARCH(["service"]),
    ...extra,
  }))
    write(checkout, f, c);
  w.sh(checkout, "git", "add", "-A");
  w.sh(checkout, "git", "commit", "--quiet", "-m", `feat: share builder\n\nTicket: ${TICKET}`);
  return { checkout: checkout as string, head: w.sh(checkout, "git", "rev-parse", "HEAD") };
}

const credentials = { source: "env", variable: "ACME_TOKEN" };

describe("operator mode", () => {
  test("a relaxation is FAIL; with a rationale the operator's acceptance is recorded for that head", async () => {
    world = governedWorld({ credentials, authorization: { mode: "operator" } });
    const { head } = await relaxed(world);
    const fail = await world.cli(["verify", TICKET]);
    expect([fail.code, fail.json.status]).toEqual([1, "FAIL"]);
    expect(fail.json.security.policyChangeOnly).toBe(true);
    expect(fail.json.security.findings.map((f: { code: string }) => f.code)).toEqual(["relaxed"]);
    const noReason = await world.cli(["verify", TICKET, "--grant", "x.json"]);
    expect(noReason.json.error).toBe("usage");
    const ok = await world.cli([
      "verify",
      TICKET,
      "--reason",
      "delivery reuses the request builder",
    ]);
    expect([ok.code, ok.json.status]).toEqual([0, "PASS"]);
    expect(ok.json.security).toMatchObject({
      outcome: "fail",
      head,
      approval: { mode: "operator", reason: "delivery reuses the request builder" },
    });
    expect(ok.json.security.approval.findings).toHaveLength(1);
  });

  test("any other blocking finding keeps the result FAIL whatever the rationale", async () => {
    world = governedWorld({ credentials, authorization: { mode: "operator" } });
    await relaxed(world, {
      ".claude/settings.json": JSON.stringify({ permissions: { allow: ["Bash(*)"] } }),
    });
    const r = await world.cli(["verify", TICKET, "--reason", "trust me"]);
    expect([r.code, r.json.status]).toEqual([1, "FAIL"]);
    expect(r.json.security.policyChangeOnly).toBe(false);
    expect(r.json.security.approval).toBeUndefined();
  });
});

describe("negative cases", () => {
  async function changed(w: World, edit: (checkout: string) => void) {
    const issue = w.specIssue(TICKET);
    const { checkout } = (await w.cli(["start", TICKET, "--issue", String(issue)])).json;
    edit(checkout);
    w.sh(checkout, "git", "add", "-A");
    w.sh(checkout, "git", "commit", "--quiet", "-m", `chore: policies\n\nTicket: ${TICKET}`);
    return checkout as string;
  }
  const codes = (r: { json: { security: { findings: { code: string }[] } } }) =>
    r.json.security.findings.map((f) => f.code);
  const operator = () => governedWorld({ credentials, authorization: { mode: "operator" } });

  test("an operator's acceptance is for one head: a new commit is FAIL again until accepted again", async () => {
    world = operator();
    const { checkout } = await relaxed(world);
    const ok = await world.cli(["verify", TICKET, "--reason", "shared builder"]);
    expect(ok.json.status).toBe("PASS");
    write(checkout, "NOTE.md", "more\n");
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `chore: note\n\nTicket: ${TICKET}`);
    const again = await world.cli(["verify", TICKET]);
    expect([again.code, again.json.status]).toEqual([1, "FAIL"]);
    expect(again.json.security.approval).toBeUndefined();
  });

  test("deleting or renaming a policy is a finding, never a quiet removal", async () => {
    world = operator();
    await changed(world, (c) =>
      world.sh(c, "git", "mv", "comforge.architecture.json", "architecture.json"),
    );
    const r = await world.cli(["verify", TICKET]);
    expect(r.json.status).toBe("FAIL");
    expect(codes(r)).toContain("deleted");
  });

  test("the candidate cannot lower the gate that judges it: the base's policy-change rule still runs", async () => {
    world = operator();
    await changed(world, (c) => {
      // Remove the policy-change rule and relax architecture in the same commit.
      write(
        c,
        "comforge.security.json",
        JSON.stringify({
          schema: "comforge-security-policy/v1",
          rules: [{ id: "agent", type: "agent-permissions", action: "deny" }],
        }),
      );
      write(c, "comforge.architecture.json", ARCH(["service"]));
    });
    const r = await world.cli(["verify", TICKET]);
    expect([r.code, r.json.status]).toEqual([1, "FAIL"]);
    expect(codes(r).length).toBeGreaterThanOrEqual(2);
  });

  test("reordering rules and domains is equivalent: nothing to accept", async () => {
    world = operator();
    await changed(world, (c) => {
      const p = JSON.parse(ARCH([]));
      p.domains.reverse();
      write(c, "comforge.architecture.json", `${JSON.stringify(p, null, 4)}\n`);
    });
    const r = await world.cli(["verify", TICKET]);
    expect([r.code, r.json.status]).toEqual([0, "PASS"]);
    expect(r.json.security.approval).toBeUndefined();
  });
});

test("without security.authorization nobody can accept a relaxation", async () => {
  world = governedWorld({ credentials });
  await relaxed(world);
  const r = await world.cli(["verify", TICKET, "--reason", "please"]);
  expect([r.code, r.json.error]).toEqual([1, "authorization-required"]);
});

describe("owner grants", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const owner = {
    publicKeyPem,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    keyId: keyIdFor(publicKeyPem),
  };
  const security = {
    credentials,
    authorization: {
      mode: "owner-grant",
      grantScheme: "acme-grant/v1",
      trustedKeys: [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem, label: "owner" }],
    },
  };

  async function signed(w: World, head: string, capabilities: string[]) {
    const template = (await w.cli(["grant", "template", TICKET])).json;
    const { publication: _p, ...rest } = template;
    const grant = { ...rest, mode: "validation", validation: { candidateSha: head }, capabilities };
    const grantFile = path.join(w.root, `grant-${capabilities.length}-${head.slice(0, 7)}.json`);
    const keyFile = path.join(w.root, "owner.pem");
    writeFileSync(grantFile, JSON.stringify(grant));
    writeFileSync(keyFile, owner.privateKeyPem);
    const envelope = (
      await w.cli(["grant", "sign", TICKET, "--grant", grantFile, "--key", keyFile])
    ).json;
    const out = `${grantFile}.signed`;
    writeFileSync(out, JSON.stringify(envelope));
    return out;
  }

  test("a validation grant with accept-validation-changes for this head accepts it; nothing else does", async () => {
    world = governedWorld(security);
    const { checkout, head } = await relaxed(world);
    const noGrant = await world.cli(["verify", TICKET, "--reason", "shared builder"]);
    expect(noGrant.json.error).toBe("authorization-required");
    const without = await signed(world, head, []);
    const refused = await world.cli(["verify", TICKET, "--reason", "r", "--grant", without]);
    expect([refused.json.error, refused.json.message]).toEqual([
      "unauthorized",
      expect.stringContaining("accept-validation-changes"),
    ]);
    const grant = await signed(world, head, ["accept-validation-changes"]);
    const ok = await world.cli(["verify", TICKET, "--reason", "shared builder", "--grant", grant]);
    expect([ok.code, ok.json.status]).toEqual([0, "PASS"]);
    expect(ok.json.security.approval).toMatchObject({
      mode: "owner-grant",
      keyId: owner.keyId,
      reason: "shared builder",
    });
    expect(ok.json.security.approval.envelopeDigest).toMatch(/^[0-9a-f]{64}$/);
    // The head moves: the same grant no longer covers it.
    write(checkout, "NOTE.md", "more\n");
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `chore: note\n\nTicket: ${TICKET}`);
    const stale = await world.cli([
      "verify",
      TICKET,
      "--reason",
      "shared builder",
      "--grant",
      grant,
    ]);
    expect([stale.json.error, stale.json.message]).toEqual([
      "unauthorized",
      expect.stringContaining("another commit"),
    ]);
  });
});
