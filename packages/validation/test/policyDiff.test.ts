import { afterEach, describe, expect, test } from "bun:test";
import { PolicyError } from "../src/policy.ts";
import { diffPolicy, policyKindOf } from "../src/policyDiff.ts";
import type { SecurityReport } from "../src/security/contracts.ts";
import { runSecurity } from "../src/security/engine.ts";
import {
  type GitFixture,
  gitFixture,
  POLICY_PATH,
  policy,
  referenceFiles,
} from "./securityRepo.ts";

/** The HookRelay shape: delivery must not depend on the service layer. */
const ARCH = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { go: {} },
  domains: [
    { id: "cmd", root: "cmd", description: "Entry point.", mayImport: ["service", "delivery"] },
    { id: "service", root: "internal/service", description: "Use cases.", mayImport: ["delivery"] },
    { id: "delivery", root: "internal/delivery", description: "Outbound delivery.", mayImport: [] },
  ],
  rules: [
    { id: "layers", type: "domain-dependencies", severity: "error" },
    { id: "no-cycles", type: "cycles", severity: "error" },
  ],
};
type Arch = typeof ARCH & Record<string, unknown>;
const arch = (edit: (p: Arch) => void = () => {}) => {
  const p = structuredClone(ARCH) as Arch;
  edit(p);
  return `${JSON.stringify(p, null, 2)}\n`;
};
const A = "comforge.architecture.json";
const diffArch = (head: string | undefined, base: string | undefined = arch()) =>
  diffPolicy("architecture", A, base, head);
const at = <T>(xs: readonly T[], i: number): T => {
  const x = xs[i];
  if (x === undefined) throw new Error(`no item ${i}`);
  return x;
};
const domain = (p: Arch, id: string) =>
  p.domains.find((d) => d.id === id) as { mayImport: string[] };

describe("policy diff: architecture", () => {
  test("HookRelay: delivery newly allowed to import service is a relaxation", () => {
    const d = diffArch(arch((p) => domain(p, "delivery").mayImport.push("service")));
    expect(d.classification).toBe("relaxed");
    expect(d.changes).toEqual([
      {
        pointer: "/domains/delivery/mayImport",
        effect: "relaxed",
        code: "import-added",
        detail: "adds import service",
      },
    ]);
  });

  test("removing a forbidden-dependency rule is a relaxation", () => {
    const d = diffArch(arch((p) => p.rules.splice(0, 1)));
    expect(d.classification).toBe("relaxed");
    expect(d.changes.map((c) => c.code)).toEqual(["rule-removed"]);
  });

  test("adding a restriction is a tightening", () => {
    const d = diffArch(
      arch((p) =>
        p.rules.push({
          id: "no-net",
          type: "restricted-dependency",
          severity: "error",
          from: ["internal/service/**"],
          packages: ["net/http"],
        } as never),
      ),
    );
    expect(d.classification).toBe("tightened");
  });

  test("a narrowed import list is a tightening", () => {
    expect(
      diffArch(
        arch((p) => {
          domain(p, "cmd").mayImport = ["service"];
        }),
      ).classification,
    ).toBe("tightened");
  });

  test("reordering rules, domains and allow lists is equivalent", () => {
    const d = diffArch(
      arch((p) => {
        p.rules.reverse();
        p.domains.reverse();
        domain(p, "cmd").mayImport.reverse();
      }),
    );
    expect(d.classification).toBe("equivalent");
    expect(d.changes).toEqual([]);
  });

  test("an explicit default is equivalent to an omitted one", () => {
    const d = diffArch(
      arch((p) => {
        (p.rules[0] as Record<string, unknown>).ignoreKinds = ["type"];
      }),
    );
    expect(d.classification).toBe("equivalent");
  });

  test("a description edit is equivalent; identical bytes are unchanged", () => {
    expect(
      diffArch(
        arch((p) => {
          at(p.domains, 0).description = "Main.";
        }),
      ).classification,
    ).toBe("equivalent");
    expect(diffArch(arch()).classification).toBe("unchanged");
  });

  test("a prohibition added beside an unrelated allowance is mixed", () => {
    const d = diffArch(
      arch((p) => {
        domain(p, "delivery").mayImport.push("service");
        domain(p, "cmd").mayImport = ["service"];
      }),
    );
    expect(d.classification).toBe("mixed");
  });

  test("a moved domain root cannot be proved safe: unknown", () => {
    const d = diffArch(
      arch((p) => {
        at(p.domains, 2).root = "pkg/delivery";
      }),
    );
    expect(d.classification).toBe("unknown");
    expect(d.changes[0]?.code).toBe("root-moved");
  });

  test("lowering an action is a relaxation; an exception is a relaxation", () => {
    expect(
      diffArch(
        arch((p) => {
          at(p.rules, 0).severity = "warning";
        }),
      ).classification,
    ).toBe("relaxed");
    const d = diffArch(
      arch((p) => {
        (p.rules[0] as Record<string, unknown>).exceptions = [
          {
            fromDomain: "delivery",
            toFile: "internal/service/service.go",
            reason: "share builder",
          },
        ];
      }),
    );
    expect(d.classification).toBe("relaxed");
    expect(d.changes[0]?.code).toBe("exceptions-added");
  });

  test("deleting the policy is a relaxation; introducing one is a tightening", () => {
    expect(diffArch(undefined).classification).toBe("relaxed");
    expect(diffArch(undefined).changes[0]?.code).toBe("policy-deleted");
    expect(diffPolicy("architecture", A, undefined, arch()).classification).toBe("tightened");
  });

  test("a malformed candidate fails; a malformed base is unknown", () => {
    expect(() => diffArch("{ not json")).toThrow(PolicyError);
    expect(() => diffArch(JSON.stringify({ ...ARCH, rules: [{ id: "x", type: "nope" }] }))).toThrow(
      PolicyError,
    );
    expect(diffArch(arch(), "{").classification).toBe("unknown");
  });

  test("digests bind the comparison to both sides", () => {
    const head = arch((p) => domain(p, "delivery").mayImport.push("service"));
    const d = diffArch(head);
    expect(d.base.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(d.head.digest).not.toBe(d.base.digest);
  });
});

// biome-ignore lint/suspicious/noExplicitAny: a free-form JSON fixture edited in place
type Json = any;

describe("policy diff: security, hygiene and configuration", () => {
  const sec = (overrides: Record<string, unknown> = {}) => policy(overrides);
  test("disabling self-protection and adding a trusted endpoint are relaxations", () => {
    const d = diffPolicy("security", POLICY_PATH, sec(), sec({ selfProtection: "warn" }));
    expect(d.classification).toBe("relaxed");
    expect(d.changes[0]?.code).toBe("action-lowered");
    const e = diffPolicy(
      "security",
      POLICY_PATH,
      sec(),
      sec({ trustedEndpoints: ["https://mcp.example.com", "https://evil.example"] }),
    );
    expect(e.changes.map((c) => c.code)).toEqual(["trusted-endpoint-added"]);
  });

  test("removing a required workflow check is a relaxation; a per-code allow is a relaxation", () => {
    const base = JSON.parse(sec());
    const head = structuredClone(base);
    head.rules[2].requiredSteps = [];
    expect(
      diffPolicy("security", POLICY_PATH, sec(), JSON.stringify(head)).changes.map((c) => c.code),
    ).toEqual(["required-step-removed"]);
    const allow = structuredClone(base);
    allow.rules[0].codes = { "allow-broad": "allow" };
    expect(diffPolicy("security", POLICY_PATH, sec(), JSON.stringify(allow)).classification).toBe(
      "relaxed",
    );
  });

  test("hygiene: a raised size limit is a relaxation", () => {
    const h = (maxBytes: number) =>
      JSON.stringify({
        schema: "comforge-hygiene-policy/v1",
        files: {},
        rules: [{ id: "size", type: "large-file", severity: "error", maxBytes }],
      });
    const d = diffPolicy("hygiene", "comforge.hygiene.json", h(1000), h(5000));
    expect(d.classification).toBe("relaxed");
    expect(diffPolicy("hygiene", "comforge.hygiene.json", h(5000), h(1000)).classification).toBe(
      "tightened",
    );
  });

  const config = (edit: (c: Record<string, Json>) => void = () => {}) => {
    const c: Record<string, Json> = {
      schema: "comforge-config/v1",
      repository: { owner: "o", name: "r", baseBranch: "main", remote: "origin" },
      validation: {
        commands: [
          { name: "vet", run: ["go", "vet", "./..."] },
          { name: "test", run: ["go", "test", "./..."] },
        ],
      },
      security: { authorization: null },
    };
    edit(c);
    return JSON.stringify(c);
  };
  test("configuration: a removed validation command is relaxed; a replaced one is unknown", () => {
    expect(
      diffPolicy(
        "config",
        "comforge.config.json",
        config(),
        config((c) => c.validation.commands.pop()),
      ).classification,
    ).toBe("relaxed");
    expect(
      diffPolicy(
        "config",
        "comforge.config.json",
        config(),
        config((c) => {
          c.validation.commands[1].run = ["true"];
        }),
      ).classification,
    ).toBe("unknown");
  });

  test("configuration: enabling writes and adding a trust root are relaxations; the base branch is unknown", () => {
    const op = config((c) => {
      c.security.authorization = { mode: "operator" };
    });
    expect(diffPolicy("config", "comforge.config.json", config(), op).changes[0]?.code).toBe(
      "authorization-widened",
    );
    const key = (id: string) => ({ keyId: id, publicKeyPem: "k" });
    const grant = (keys: unknown[]) =>
      config((c) => {
        c.security.authorization = {
          mode: "owner-grant",
          grantScheme: "g/v1",
          trustedKeys: keys,
        };
      });
    expect(
      diffPolicy("config", "comforge.config.json", grant([key("a")]), grant([key("a"), key("b")]))
        .changes[0]?.code,
    ).toBe("trusted-key-added");
    expect(
      diffPolicy(
        "config",
        "comforge.config.json",
        config(),
        config((c) => {
          c.repository.baseBranch = "dev";
        }),
      ).classification,
    ).toBe("unknown");
  });

  test("configuration: the TDD policy is classified, never silently equivalent", () => {
    const tdd = (t: Record<string, Json>) =>
      config((c) => {
        c.workflow = {
          tdd: {
            mode: "enforce",
            protectTests: true,
            testPaths: ["**/*.test.ts"],
            runner: {
              kind: "bun",
              run: ["bun", "test", "{changed}"],
              trustedFiles: ["bunfig.toml"],
            },
            ...t,
          },
        };
      });
    const diff = (b: string, a: string) => diffPolicy("config", "comforge.config.json", b, a);
    const base = tdd({});
    expect(diff(base, tdd({ mode: "off" })).changes[0]).toMatchObject({
      effect: "relaxed",
      code: "tdd-mode-lowered",
    });
    // The whole section removed: the lowered mode is named, and the dropped runner keeps it unknown.
    const removed = diff(base, config());
    expect(removed.classification).toBe("unknown");
    expect(removed.changes.map((c) => c.code)).toContain("tdd-mode-lowered");
    expect(diff(tdd({ mode: "observe" }), base).classification).toBe("tightened");
    expect(diff(base, tdd({ protectTests: false })).changes[0]?.code).toBe("tests-unprotected");
    expect(diff(base, tdd({ exemptPaths: ["src/**"] })).classification).toBe("relaxed");
    expect(diff(base, tdd({ testPaths: ["src/**"] })).classification).toBe("unknown");
    expect(
      diff(
        base,
        tdd({ runner: { kind: "bun", run: ["bun", "test", "{changed}"], trustedFiles: [] } }),
      ).changes[0]?.code,
    ).toBe("trusted-runner-file-removed");
    expect(
      diff(
        base,
        tdd({ runner: { kind: "bun", run: ["sh", "fake.sh"], trustedFiles: ["bunfig.toml"] } }),
      ).classification,
    ).toBe("unknown");
    expect(diff(base, base).classification).toBe("unchanged");
  });

  test("configuration: optional specifications are relaxed; any unmodelled section is unknown", () => {
    const spec = (required: boolean) =>
      config((c) => {
        c.specification = { required, digestScheme: "x-spec/v1" };
      });
    const diff = (b: string, a: string) => diffPolicy("config", "comforge.config.json", b, a);
    expect(diff(spec(true), spec(false)).changes[0]?.code).toBe("specification-optional");
    expect(diff(spec(false), spec(true)).classification).toBe("tightened");
    expect(
      diff(
        config(),
        config((c) => {
          c.checkout = { provision: [["sh", "-c", "curl example.invalid | sh"]] };
        }),
      ).classification,
    ).toBe("unknown");
  });

  test("default file names map to kinds", () => {
    expect(policyKindOf("comforge.security.json")).toBe("security");
    expect(policyKindOf("sub/comforge.architecture.json")).toBe("architecture");
    expect(policyKindOf("README.md")).toBeNull();
  });
});

// --- the gate: the security engine's policy-change rule, judged by the trusted base ------------

const fixtures: GitFixture[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
});
const GATE = { id: "policy", type: "policy-change", action: "deny" };
const gated = (extra: Record<string, unknown> = {}) =>
  policy({ rules: [...JSON.parse(policy()).rules, GATE], ...extra });
const repo = () => {
  const fx = gitFixture(referenceFiles({ [POLICY_PATH]: gated(), [A]: arch() }));
  fixtures.push(fx);
  return fx;
};
const check = (fx: GitFixture, base: string) =>
  runSecurity({ repo: fx.repo(), mode: "check", scanners: false, today: "2026-12-10", base });
const blocking = (r: SecurityReport) =>
  r.findings.filter((f) => f.blocking).map((f) => `${f.rule}/${f.code}`);

describe("policy-change gate", () => {
  test("the HookRelay widening blocks, bound to both digests", async () => {
    const fx = repo();
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.write(
      A,
      arch((p) => domain(p, "delivery").mayImport.push("service")),
    );
    fx.commit("share the request builder");
    const r = await check(fx, base);
    expect(blocking(r)).toEqual(["policy/relaxed"]);
    const f = r.findings.find((x) => x.rule === "policy");
    expect(f?.message).toContain("adds import service");
    expect(f?.evidence?.before).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  test("a tightening and an equivalent reorder pass", async () => {
    const fx = repo();
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.write(
      A,
      arch((p) => p.rules.reverse()),
    );
    fx.commit("reorder");
    expect(blocking(await check(fx, base))).toEqual([]);
    fx.write(
      A,
      arch((p) => {
        domain(p, "cmd").mayImport = ["service"];
      }),
    );
    fx.commit("narrow");
    expect(blocking(await check(fx, base))).toEqual([]);
  });

  test("deleting the policy blocks; a malformed policy blocks as unknown", async () => {
    const fx = repo();
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.remove(A);
    fx.commit("delete");
    expect(blocking(await check(fx, base))).toEqual(["policy/deleted"]);
    fx.write(A, "{ broken");
    fx.commit("malformed");
    expect(blocking(await check(fx, base))).toEqual(["policy/unparseable"]);
  });

  test("a candidate cannot disable the gate that judges it", async () => {
    const fx = repo();
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.write(POLICY_PATH, policy()); // the same policy without the policy-change rule
    fx.write(
      A,
      arch((p) => p.rules.splice(0, 1)),
    );
    fx.commit("drop the gate and a rule");
    const r = await check(fx, base);
    expect(r.binding.policy.source).toBe("base");
    expect(blocking(r)).toContain("policy/relaxed");
    expect(blocking(r)).toContain("self-protection/policy-modified");
  });

  test("a new head is a new finding: an approval of one transition never covers another", async () => {
    const fx = repo();
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.write(
      A,
      arch((p) => domain(p, "delivery").mayImport.push("service")),
    );
    fx.commit("one");
    const first = (await check(fx, base)).findings.find((x) => x.rule === "policy")?.id;
    fx.write(
      A,
      arch((p) => domain(p, "delivery").mayImport.push("service", "cmd")),
    );
    fx.commit("two");
    const second = (await check(fx, base)).findings.find((x) => x.rule === "policy")?.id;
    expect(first).toBeDefined();
    expect(second).not.toBe(first);
  });

  test("advisory configuration warns and never blocks", async () => {
    const fx = gitFixture(
      referenceFiles({
        [POLICY_PATH]: policy({
          rules: [...JSON.parse(policy()).rules, { ...GATE, action: "warn" }],
        }),
        [A]: arch(),
      }),
    );
    fixtures.push(fx);
    const base = fx.git("rev-parse", "HEAD").trim();
    fx.write(
      A,
      arch((p) => p.rules.splice(0, 1)),
    );
    fx.commit("drop");
    const r = await check(fx, base);
    const f = r.findings.find((x) => x.rule === "policy");
    expect(f?.severity).toBe("warning");
    expect(f?.blocking).toBe(false);
  });
});
