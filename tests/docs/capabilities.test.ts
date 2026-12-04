import { describe, expect, test } from "bun:test";
import { type Capability, type CapabilityInputs, capabilityProblems, checkCapabilities } from "../../tooling/docs/capabilities";

const capability = (over: Partial<Capability> = {}): Capability => ({
  id: "artifacts",
  label: "Exchange verified files",
  packages: ["@comforge/artifacts"],
  cli: ["artifacts"],
  mcp: ["comforge_artifacts"],
  guide: "docs/guides/exchange-artifacts.md",
  demos: ["artifact-exchange"],
  recipes: ["docs/recipes/20-artifact-exchange.md"],
  limits: "docs/guides/exchange-artifacts.md#what-each-client-receives",
  ...over,
});

const FILES: Record<string, string> = {
  "docs/guides/exchange-artifacts.md": "# Exchange\n\n## What each client receives\n",
  "docs/recipes/20-artifact-exchange.md": "# Recipe 20\n",
};

/** A consistent repository; each test breaks one thing. */
const inputs = (over: Partial<CapabilityInputs> = {}): CapabilityInputs => ({
  registry: { schema: "comforge-capabilities/v1", capabilities: [capability()], exceptions: [] },
  readme: "[guide](docs/guides/exchange-artifacts.md)\n| [`@comforge/artifacts`](packages/artifacts/README.md) | files |",
  cliCommands: ["artifacts"],
  mcpTools: ["comforge_artifacts"],
  packages: ["@comforge/artifacts"],
  architectureDoc: "`@comforge/artifacts` stores files",
  architectureDiagram: "<text>@comforge/artifacts</text>",
  recordedDemos: ["artifact-exchange"],
  read: (f) => FILES[f] ?? null,
  ...over,
});

const rules = (i: CapabilityInputs) => capabilityProblems(i).map((p) => `${p.rule} ${p.subject}`);

describe("capability coverage", () => {
  test("a consistent registry has no problems", () => {
    expect(capabilityProblems(inputs())).toEqual([]);
  });

  test("a new CLI command or MCP tool must be placed in a capability", () => {
    expect(rules(inputs({ cliCommands: ["artifacts", "share"], mcpTools: ["comforge_artifacts", "comforge_share"] }))).toEqual([
      "cli-unowned share",
      "mcp-unowned comforge_share",
    ]);
  });

  test("a command in two capabilities, or one the contracts do not declare, is refused", () => {
    const twice = capability({ id: "evidence", cli: ["artifacts", "gone"], mcp: [], demos: [], recipes: [] });
    const r = rules(
      inputs({
        registry: { schema: "comforge-capabilities/v1", capabilities: [capability(), twice], exceptions: [] },
      }),
    );
    expect(r).toContain("cli-duplicate artifacts");
    expect(r).toContain("cli-unknown gone");
  });

  test("a guide the README does not link is not discoverable", () => {
    expect(rules(inputs({ readme: "| [`@comforge/artifacts`](packages/artifacts/README.md) | files |" }))).toEqual(["guide-unlinked artifacts"]);
  });

  test("a limits anchor that no heading produces is reported", () => {
    const r = rules(inputs({ read: (f) => (f === "docs/guides/exchange-artifacts.md" ? "# Exchange\n" : (FILES[f] ?? null)) }));
    expect(r).toEqual(["limits-missing artifacts"]);
  });

  test("a demo CI does not re-record against the published harness is reported", () => {
    expect(rules(inputs({ recordedDemos: [] }))).toEqual(["demo-unrecorded artifacts"]);
  });

  test("a package missing from the catalogue, the architecture page or its diagram is reported", () => {
    const r = rules(inputs({ packages: ["@comforge/artifacts", "@comforge/new"] }));
    expect(r.filter((x) => x.startsWith("catalogue"))).toEqual(["catalogue @comforge/new", "catalogue @comforge/new", "catalogue @comforge/new"]);
  });

  test("an exception accepts one named problem; an unused or unexplained one is itself a problem", () => {
    const accepted = inputs({
      recordedDemos: [],
      registry: {
        schema: "comforge-capabilities/v1",
        capabilities: [capability()],
        exceptions: [{ rule: "demo-unrecorded", subject: "artifacts", reason: "recorded by hand until X" }],
      },
    });
    expect(rules(accepted)).toEqual([]);
    const stale = inputs({
      registry: {
        schema: "comforge-capabilities/v1",
        capabilities: [capability()],
        exceptions: [{ rule: "demo-unrecorded", subject: "artifacts", reason: "" }],
      },
    });
    expect(rules(stale)).toEqual(["exception artifacts", "exception-unused artifacts"]);
  });

  test("this repository's registry is complete", async () => {
    expect(await checkCapabilities()).toEqual([]);
  });
});
