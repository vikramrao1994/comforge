import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONNECTIONS,
  DEFAULT_OPTIONS,
  INSTALL_GUIDE,
  ONBOARDING_GUIDE,
  type PromptOptions,
  parseOptions,
  renderPrompt,
  toQuery,
  unavailableReason,
} from "../../app/utils/setupPrompt";
import { buildAdoption, type CatalogInput, semverAtLeast } from "../../lib/adoption";

// The catalog as the CLI ships it, with fixed release states: these tests do not depend on which
// versions happen to be recorded.
// The catalog the CLI generates into the docs (docs/reference/inventory/adoption.json).
const catalog = JSON.parse(
  readFileSync(
    new URL("../../../../docs/reference/inventory/adoption.json", import.meta.url),
    "utf8",
  ),
) as CatalogInput;
const FIRST = catalog.capabilities[0] as CatalogInput["capabilities"][number];
const released = (cli: string, validation: string) =>
  buildAdoption(catalog, [
    { name: "@comforge/cli", released: cli },
    { name: "@comforge/validation", released: validation },
    { name: "@comforge/knowledge", released: "0.1.2" },
    { name: "@comforge/mcp", released: "0.13.0" },
  ]).data;
/** Everything released: the onboarding CLI and validation are on npm. */
const ALL = released("0.20.0", "0.7.0");
/** Today's npm: the onboarding release is not out yet. */
const OLD = released("0.19.0", "0.6.0");
/** An earlier link's recommended prompt, unless a test names another. */
const opts = (o: Partial<PromptOptions> = {}): PromptOptions => ({
  ...DEFAULT_OPTIONS,
  profile: "recommended",
  capabilities: [],
  ...o,
});
/** npm with the one reviewed plan, and npm just before it. */
const NEXT = released("0.32.0", "0.8.0");
const TODAY = released("0.31.0", "0.8.0");

describe("the catalog (lib/adoption.ts)", () => {
  it("marks a capability released only when every required version is on npm", () => {
    const state = Object.fromEntries(OLD.capabilities.map((c) => [c.id, c.released]));
    expect(state).toMatchObject({
      "agent-skills": true,
      knowledge: true,
      architecture: false,
      validation: false,
      // TDD itself is in the published cli 0.19.0; its recovery and focused runs are not.
      tdd: true,
      "tdd-recovery": false,
      "tdd-focused-runs": false,
    });
    expect(ALL.capabilities.every((c) => c.released)).toBe(true);
    expect(semverAtLeast("0.10.0", "0.9.9")).toBe(true);
    expect(semverAtLeast("0.9.9", "0.10.0")).toBe(false);
  });

  it("refuses an unknown package; test-driven development is carried only as an opt-in outside every profile", () => {
    const { problems } = buildAdoption(
      { ...catalog, capabilities: [{ ...FIRST, requires: { "@comforge/nope": "1.0.0" } }] },
      [],
    );
    expect(problems.join("\n")).toContain("@comforge/nope");
    const tddIds = ALL.capabilities.filter((c) => /tdd/.test(c.id));
    expect(tddIds.map((c) => c.id)).toEqual(["tdd", "tdd-recovery", "tdd-focused-runs"]);
    for (const c of tddIds) expect([c.optIn, c.profiles]).toEqual([true, []]);
    const notOptIn = buildAdoption(
      { ...catalog, capabilities: [{ ...FIRST, id: "tdd", optIn: false, profiles: [] }] },
      [{ name: "@comforge/cli", released: "0.20.0" }],
    );
    expect(notOptIn.problems.join("\n")).toContain("only ever opt-in");
    const inProfile = buildAdoption(
      {
        ...catalog,
        capabilities: [{ ...FIRST, id: "tdd", optIn: true, profiles: ["recommended"] }],
      },
      [{ name: "@comforge/cli", released: "0.20.0" }],
    );
    expect(inProfile.problems.join("\n")).toContain("cannot be in a profile");
  });
});

describe("renderPrompt", () => {
  it("recommended, existing (fixture B shape): inspect, docs, preview before write, owner decides", () => {
    expect(renderPrompt(opts(), ALL)).toMatchInlineSnapshot(`
      "Adopt Comforge in this existing repository, following its official documentation:
      - Onboarding guide: https://comforge.dev/docs/getting-started/onboarding
      - Installation: https://comforge.dev/docs/getting-started/quickstart-cli

      Repository: existing; keep its conventions, files and validation commands.
      Language: detect it from the repository's files.
      Coding agent: Claude Code.
      Setup: Recommended.

      Steps:
      1. Inspect the repository first: languages, manifests, build and test commands, CI and any existing Comforge files. Do not run a script you have not read.
      2. Install the Comforge CLI as the installation documentation describes, pinned to an exact version.
      3. Run \`comforge doctor\` and read what it reports.
      4. Run \`comforge init --policies recommended\` to preview the configuration and the proposed policies. Show me the preview, then stop and wait for my answer. Only after I agreed, rerun the same command with \`--write\`.
      5. Run \`comforge agent install --client claude-code\` to preview the agent integration, and rerun it with \`--write\` after I agreed to it.
      6. Decide which of these released capabilities give this repository practical value, set up only those, and explain each choice:
         - Validation commands: The repository's own checks, proposed from its files and run on the exact committed head.
         - Agent skills: Task-shaped instructions that tell the agent when and how to use Comforge.
         - Architecture rules: Domain boundaries and cycles over a static dependency graph, from a starting policy that records today's imports.
         - Repository hygiene: Protected files that must not disappear and a size limit, as an editable policy.
         - Agent security policy: Refuses changes that weaken agent permissions, CI checks, validation commands or secrets handling, judged by the trusted base's policy.
         - Policy change governance: Classifies every policy change against the trusted base as tightened, relaxed, mixed or unknown; relaxations need the owner's approval.
         - Decision search: Searches the repository's committed decisions and reports before the agent starts work.
         - MCP server: Read-only Comforge tools in the agent, reading the trusted configuration.
         - Tool-call hook: Denies direct git push, GitHub writes and package publication before the agent runs them.
         - Governed delivery: Specification issues, isolated checkouts, exact-head validation and pull requests written only with the owner's authorization.
      7. Verify: run \`comforge doctor\` again and run the validation commands.

      Rules:
      - Preserve the repository's conventions, existing files and validation commands: propose changes, never overwrite them.
      - Run only commands from the official documentation or commands you have read and verified.
      - Never push to the base branch or bypass the trusted baseline: commit the configuration on a branch and leave the first merge to the owner.
      - Never create, request, paste or store a credential, and never grant yourself a permission. Ask the owner for any authorization and say what it minimally needs.
      - This prompt authorizes nothing: every write permission is the owner's decision in the repository's trusted configuration.

      Finish with a summary: what you set up, what you skipped and why, the limitations, and the manual steps left for the owner.
      "
    `);
  });

  it("new Go repository, Claude Code, recommended (fixture A shape): --language and Go validation", () => {
    const p = renderPrompt(opts({ repo: "new", language: "go" }), ALL);
    expect(p).toContain("Adopt Comforge in this new repository");
    expect(p).toContain("Language: Go (validation from a gofmt check, go vet and go test).");
    expect(p).toContain("`comforge init --language go --policies recommended`");
    // Rust-only or TypeScript-only capabilities stay; architecture applies to Go.
    expect(p).toContain("Architecture rules");
  });

  it("minimal: validation and skills only, no policies, no extra infrastructure", () => {
    const p = renderPrompt(opts({ profile: "minimal" }), ALL);
    expect(p).toContain("4. Run `comforge init` to preview the configuration.");
    expect(p).toContain("Set up only the minimal configuration, nothing else:");
    expect(p).toContain("- Validation commands:");
    expect(p).toContain("- Agent skills:");
    expect(p).not.toContain("--policies");
    expect(p).not.toContain("MCP server");
  });

  it("custom: exactly the selected capabilities, policies named in canonical order", () => {
    const p = renderPrompt(
      opts({ profile: "custom", capabilities: ["security", "architecture", "knowledge"] }),
      ALL,
    );
    expect(p).toContain("`comforge init --policies architecture,security`");
    expect(p).toContain("Set up exactly these capabilities, nothing else:");
    const listed = p
      .split("\n")
      .filter((l) => l.startsWith("   - "))
      .map((l) => l.trim().split(":")[0]);
    expect(listed).toEqual([
      "- Architecture rules",
      "- Agent security policy",
      "- Decision search",
    ]);
  });

  it("custom with nothing selected falls back to minimal, and says so", () => {
    const p = renderPrompt(opts({ profile: "custom" }), ALL);
    expect(p).toContain("No capability was selected, so set up only the minimal configuration:");
    expect(p).toContain("- Validation commands:");
  });

  it("another agent: the CLI directly, no agent install, no hook or MCP promise", () => {
    const p = renderPrompt(opts({ agent: "other" }), ALL);
    expect(p).toContain(
      "Another coding agent (no Comforge integration: use the comforge CLI directly)",
    );
    expect(p).not.toContain("agent install");
    expect(p).not.toContain("Tool-call hook");
    expect(p).not.toContain("MCP server");
  });

  it("never offers an unreleased capability or flag", () => {
    const p = renderPrompt(opts({ repo: "new", language: "go" }), OLD);
    expect(p).not.toContain("--policies");
    expect(p).not.toContain("--language");
    expect(p).not.toContain("Architecture rules");
    expect(p).not.toContain("gofmt");
    expect(p).toContain("If the repository has no Go files yet");
    const custom = renderPrompt(opts({ profile: "custom", capabilities: ["architecture"] }), OLD);
    expect(custom).not.toContain("Architecture rules");
    expect(custom).toContain("No capability was selected");
  });

  it("is deterministic, links the docs, solicits no credential and authorizes nothing", () => {
    for (const data of [ALL, OLD])
      for (const repo of ["new", "existing"] as const)
        for (const profile of ["recommended", "minimal", "custom"] as const)
          for (const agent of ["claude-code", "codex", "opencode", "other"]) {
            const o = opts({ repo, profile, agent, capabilities: ["knowledge", "mcp"] });
            const p = renderPrompt(o, data);
            expect(renderPrompt(o, data)).toBe(p);
            expect(p).toContain(ONBOARDING_GUIDE);
            expect(p).toContain(INSTALL_GUIDE);
            expect(p).toContain("This prompt authorizes nothing");
            expect(p).toContain("Never create, request, paste or store a credential");
            expect(p).not.toMatch(/\b(token|password|api key)\s*[:=]/i);
            expect(p.toLowerCase()).not.toMatch(/tdd|test-driven/);
          }
  });
});

describe("test-driven development (opt-in)", () => {
  const TDD = /tdd|test-driven/i;
  it("never appears in a recommended or minimal prompt", () => {
    for (const data of [ALL, OLD])
      for (const profile of ["recommended", "minimal"] as const)
        for (const repo of ["new", "existing"] as const) {
          const p = renderPrompt(
            opts({ profile, repo, capabilities: ["tdd", "tdd-recovery", "tdd-focused-runs"] }),
            data,
          );
          expect(p).not.toMatch(TDD);
        }
  });

  it("today's npm: TDD by explicit choice, its next-release features labelled as candidates", () => {
    const p = renderPrompt(opts({ profile: "custom", capabilities: ["tdd"] }), OLD);
    expect(p).toContain(
      "Test-driven development (opt-in, chosen by the owner). It stays off unless the owner chooses it",
    );
    expect(p).toContain("`workflow.tdd` is trusted, so it applies once merged to the base branch");
    expect(p).toContain("`comforge start <TICKET> --issue N --tdd observe`");
    expect(p).toContain("Go has no file selection");
    expect(p).toContain("Playwright have no adapter");
    expect(p).toContain("Codex runs hooks only in a trusted project");
    expect(p).toContain("Recovery, candidate, not yet on npm (cli 0.20.0)");
    expect(p).toContain("Focused runs, candidate, not yet on npm (cli 0.20.0)");
    expect(p).toContain("`comforge --version` reports 0.20.0 or later");
    expect(p).not.toContain("Run `comforge init --tdd off`");
    expect(p).toContain("This prompt authorizes nothing");
    expect(p).toContain("Never create, request, paste or store a credential");
    // A candidate cannot be selected: the link drops it.
    expect(
      parseOptions({ profile: "custom", capabilities: "tdd,tdd-recovery,tdd-focused-runs" }, OLD)
        .capabilities,
    ).toEqual(["tdd"]);
  });

  it("once released: init previews the policy, and nothing is labelled a candidate", () => {
    const p = renderPrompt(
      opts({ profile: "custom", capabilities: ["tdd", "tdd-recovery", "tdd-focused-runs"] }),
      ALL,
    );
    expect(p).toContain(
      "Run `comforge init --tdd off` without `--write` to preview the proposed `workflow.tdd`",
    );
    expect(p).not.toContain("candidate");
    expect(p).toContain("   - Focused runs: `{changed}`");
    expect(p.match(/Test-driven development \(opt-in/g)).toHaveLength(1);
    expect(
      parseOptions({ profile: "custom", capabilities: "tdd-focused-runs,tdd,bogus" }, ALL)
        .capabilities,
    ).toEqual(["tdd", "tdd-focused-runs"]);
  });

  it("Go and Python never get the Bun and Vitest focused runs", () => {
    expect(
      parseOptions({ profile: "custom", language: "go", capabilities: "tdd,tdd-focused-runs" }, ALL)
        .capabilities,
    ).toEqual(["tdd"]);
  });
});

describe("the three paths (#241)", () => {
  const path = (profile: PromptOptions["profile"], o: Partial<PromptOptions> = {}) =>
    opts({ profile, ...o });
  const steps = (p: string) => p.split("\n").filter((l) => /^\d+\. /.test(l));

  it("connected agents is the default; earlier links keep their choice", () => {
    expect(DEFAULT_OPTIONS.profile).toBe("connected");
    expect(NEXT.paths.map((p) => p.id)).toEqual(["assurance", "connected", "factory"]);
    for (const profile of ["assurance", "factory", "recommended", "minimal", "custom"])
      expect(parseOptions({ profile }, NEXT).profile).toBe(profile);
  });

  it("with the release: inspect, plan, the developer's answer, apply, orient, audit, doctor", () => {
    const p = renderPrompt(path("connected"), NEXT);
    const order = [
      "onboarding inspect",
      "onboarding plan --profile connected --agents claude-code`",
      "Ask me whether to apply this plan, then end your turn",
      "When I say yes to that plan, go on at once",
      "onboarding apply ... --expect-digest ... --execute",
      "do not ask a second time",
      "applied-local-draft",
      "comforge orient --task",
      "comforge audit plan --mode quick",
      "local draft until the owner reviews it",
    ].map((s) => p.indexOf(s));
    expect(order.every((at, i) => at > (order[i - 1] ?? -1))).toBe(true);
    expect(p).not.toContain("comforge init");
  });

  it("custom asks for exactly its parts, and waits for the answer before it writes", () => {
    const custom = (capabilities: string[]) =>
      renderPrompt(opts({ profile: "custom", capabilities }), ALL);
    expect(custom(["knowledge"])).not.toContain("agent install");
    expect(custom(["agent-skills"])).toContain("agent install --client claude-code");
    expect(custom(["governed-delivery"])).toContain("comforge init --governed");
    for (const p of [custom(["knowledge"]), custom(["governed-delivery"])])
      expect(p.indexOf("stop and wait for my answer")).toBeLessThan(p.indexOf("--write"));
  });

  it("assurance adds no remote server, and an agent without an integration is promised no skills", () => {
    expect(renderPrompt(path("assurance", { connection: "remote" }), NEXT)).not.toContain(
      "Remote MCP host",
    );
    const other = renderPrompt(path("connected", { agent: "other" }), NEXT);
    expect(other).toContain("Comforge installs no skills or MCP server for it");
    expect(other).not.toContain("your agent gets skills");
  });

  it("Codex is told who writes its protected folders, and no client to widen its sandbox", () => {
    const of = (agent: string) => renderPrompt(path("connected", { agent }), NEXT);
    expect(of("codex")).toContain("expect the status `assisted-required`");
    // One step does both: Codex never asks for a yes that it could not act on.
    expect(of("codex")).toContain("Do not run it yourself first");
    expect(of("codex")).not.toContain("When I say yes to that plan, go on at once");
    expect(of("other")).toContain("--agents none");
    for (const agent of ["claude-code", "opencode"])
      expect(of(agent)).toContain("If the plan's status is `assisted-required`");
    for (const agent of ["claude-code", "codex", "opencode", "other"]) {
      expect(of(agent)).toMatch(/do not ask for wider permissions/i);
      expect(of(agent)).not.toMatch(
        /danger-full-access|--yolo|bypass-permissions|skip-permissions/,
      );
    }
  });

  it("before it: the same order with today's commands, and none of the next release's", () => {
    for (const profile of ["assurance", "connected", "factory"] as const)
      for (const repo of ["new", "existing"] as const) {
        const p = renderPrompt(path(profile, { repo }), TODAY);
        expect(p).not.toMatch(/comforge (onboarding|orient)/);
        expect(p.indexOf("--write")).toBeGreaterThan(p.indexOf("stop and wait for my answer"));
        expect(p).toContain("comforge audit plan --mode quick");
      }
    expect(renderPrompt(path("assurance"), OLD)).not.toContain("comforge audit");
    expect(renderPrompt(path("factory"), TODAY)).toContain("--policies recommended --governed");
  });

  it("assurance names no agent, and nothing opt-in is asked for on any path", () => {
    const p = renderPrompt(path("assurance", { agent: "codex" }), NEXT);
    expect(p).not.toMatch(/codex|--agents|agent install|orient/i);
    for (const data of [NEXT, TODAY])
      for (const profile of ["assurance", "connected", "factory"] as const)
        for (const agent of ["claude-code", "codex", "opencode", "other"]) {
          const text = renderPrompt(path(profile, { agent }), data);
          expect(steps(text).join("\n")).not.toMatch(
            /tdd|test-driven|--hooks|dispatch|verification/i,
          );
          expect(text).toContain("Leave off, unless I ask");
          expect(text).toContain("This prompt authorizes nothing");
          expect(text).not.toMatch(/\b(token|password|api key)\s*[:=]/i);
          if (agent === "other") expect(text).not.toMatch(/--agents (?!none)|agent install/);
        }
  });

  it("a remote host is prepared by the owner on every path", () => {
    expect(renderPrompt(path("connected", { connection: "remote" }), NEXT)).toContain(
      "do not deploy, expose or connect it",
    );
  });

  it("a path cannot name an unknown or an opt-in capability", () => {
    const broken = buildAdoption(
      { ...catalog, paths: [{ id: "x", label: "X", summary: "x", capabilities: ["tdd", "nope"] }] },
      [{ name: "@comforge/cli", released: "0.32.0" }],
    ).problems.join("\n");
    expect(broken).toContain("no path may include it");
    expect(broken).toContain("not a capability");
  });
});

describe("URL state", () => {
  it("round-trips through the query, defaults omitted", () => {
    const o = opts({
      repo: "new",
      language: "rust",
      agent: "codex",
      profile: "custom",
      capabilities: ["architecture", "knowledge"],
    });
    const q = toQuery(o);
    expect(q).toEqual({
      repo: "new",
      language: "rust",
      agent: "codex",
      profile: "custom",
      capabilities: "architecture,knowledge",
    });
    expect(parseOptions(q, ALL)).toEqual(o);
    expect(toQuery(DEFAULT_OPTIONS)).toEqual({});
  });

  it("invalid values fall back to the defaults; unknown, unavailable and unreleased ids are dropped", () => {
    expect(
      parseOptions({ repo: "x", language: "cobol", agent: "<script>", profile: "all" }, ALL),
    ).toEqual({ ...DEFAULT_OPTIONS, capabilities: [] });
    const q = {
      profile: "custom",
      agent: "other",
      capabilities: "knowledge,mcp,nope,agent-hooks,architecture",
    };
    expect(parseOptions(q, ALL).capabilities).toEqual(["architecture", "knowledge"]);
    expect(parseOptions(q, OLD).capabilities).toEqual(["knowledge"]);
    expect(parseOptions({ capabilities: "knowledge" }, ALL).capabilities).toEqual([]);
    expect(parseOptions({ repo: ["new", "existing"] }, ALL).repo).toBe("new");
  });

  it("says why a capability cannot be chosen", () => {
    const cap = (data: typeof ALL, id: string) => {
      const c = data.capabilities.find((x) => x.id === id);
      if (!c) throw new Error(`no ${id}`);
      return c;
    };
    const mcp = cap(ALL, "mcp");
    expect(unavailableReason(mcp, { agent: "other", language: "auto" }, ALL)).toBe(
      "not available for Another coding agent",
    );
    const arch = cap(OLD, "architecture");
    expect(unavailableReason(arch, { agent: "codex", language: "auto" }, OLD)).toContain(
      "next release",
    );
    const archAll = cap(ALL, "architecture");
    expect(unavailableReason(archAll, { agent: "codex", language: "python" }, ALL)).toBe(
      "not available for Python",
    );
  });
});

describe("the connection choice (#165)", () => {
  const opts = (connection: PromptOptions["connection"]): PromptOptions => ({
    ...DEFAULT_OPTIONS,
    capabilities: [],
    connection,
  });
  it("is local by default and offers exactly local and remote", () => {
    expect(DEFAULT_OPTIONS.connection).toBe("local");
    expect(CONNECTIONS.map((c) => c.id)).toEqual(["local", "remote"]);
    expect(renderPrompt(opts("local"), ALL)).not.toContain("Remote MCP host");
  });
  it("adds the host's prerequisites, keeps execution local and asks for no credential", () => {
    const p = renderPrompt(opts("remote"), ALL);
    expect(p).toContain("do not deploy, expose or connect it");
    expect(p).toContain("their own authentication");
    expect(p).toContain("never pasted into a prompt, a chat or the repository");
    expect(p).toContain("Start every principal read-only");
    expect(p).toContain("start, verify and deliver stay local");
    expect(p).toContain("Other clients are untested there");
    // The general rules still close the prompt: no credential is ever requested.
    expect(p).toContain("Never create, request, paste or store a credential");
    expect(p).not.toMatch(/paste (your|the) (token|key|secret)/i);
  });
  it("travels in the URL only as a known value", () => {
    expect(toQuery(opts("remote"))).toMatchObject({ connection: "remote" });
    expect(toQuery(opts("local"))).not.toHaveProperty("connection");
    expect(parseOptions({ connection: "remote" }, ALL).connection).toBe("remote");
    expect(parseOptions({ connection: "https://evil.example" }, ALL).connection).toBe("local");
  });
});
