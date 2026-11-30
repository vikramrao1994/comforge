/**
 * Cost: none — in-process MCP servers and the CLI on a synthetic repository; no model, no network
 *
 *   bun benchmarks/agent-integration/measure.ts --root DIR --label NAME --out FILE
 *
 * The offline evaluation of the agent integration (intent guidance and routing), run on any
 * Comforge source tree:
 *
 * - routing: the held-out tasks (heldout.json, never tuned against) through `context --task`;
 *   a tree without intent routing records every task as unrouted
 * - start-up footprint per configuration: initialization instructions, the full tool listing
 *   (a client that loads every schema), the deferred view (tool names plus instructions: what a
 *   client with tool search shows at session start), and the skill listing a client would load
 * - availability: listed tools whose calls cannot work in an offline session
 * - command correctness: every `comforge <command>` and MCP tool a recommendation names exists
 *
 * Characters are exact; approxTokens is ceil(chars / 4), an estimate (no tokenizer).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const root = path.resolve(arg("--root") ?? ".");
const label = arg("--label") ?? "tree";
const out = arg("--out");
const size = (t: string) => ({ chars: t.length, approxTokens: Math.ceil(t.length / 4) });

const harness = await import(path.join(root, "packages/mcp/test/harness.ts"));
const cliHarness = await import(path.join(root, "packages/cli/test/harness.ts"));
const contracts = await import(path.join(root, "packages/mcp/src/contracts.ts"));
const agentCommands = await import(path.join(root, "packages/cli/src/commands/agent.ts"));
const intentFile = path.join(root, "packages/cli/src/intent.ts");
const intent = existsSync(intentFile) ? await import(intentFile) : null;
const assetsFile = path.join(root, "packages/cli/src/agentAssets.ts");
const assets = existsSync(assetsFile) ? await import(assetsFile) : null;
const { connect, createWorld, principal } = harness;
const TOOL_NAMES: string[] = contracts.TOOL_NAMES;
const COMMAND_NAMES = new Set<string>(agentCommands.COMMANDS.map((c: { name: string }) => c.name));

// --- routing on the held-out set ----------------------------------------------------------
const heldout = JSON.parse(readFileSync(path.join(import.meta.dir, "heldout.json"), "utf8")) as {
  tasks: [string, string | null][];
};
const routing = (() => {
  const rows = heldout.tasks.map(([task, expected]) => {
    const r = intent ? intent.classifyIntent(task) : null;
    const got: string | null = r?.class ?? null;
    return { expected, got, confidence: r?.confidence ?? "none", ambiguous: r?.ambiguous ?? [] };
  });
  const labelled = rows.filter((r) => r.expected !== null);
  const unlabelled = rows.filter((r) => r.expected === null);
  return {
    supported: intent !== null,
    tasks: rows.length,
    correct: rows.filter((r) => r.got === r.expected).length,
    labelled: {
      total: labelled.length,
      correct: labelled.filter((r) => r.got === r.expected).length,
      wrongClass: labelled.filter((r) => r.got !== null && r.got !== r.expected).length,
      unrouted: labelled.filter((r) => r.got === null).length,
    },
    unlabelled: {
      total: unlabelled.length,
      leftToNativeTools: unlabelled.filter((r) => r.got === null).length,
      falseRoute: unlabelled.filter((r) => r.got !== null).length,
    },
    // A code question sent to a Comforge entry point is the costly false positive.
    navigationSentToComforge: rows.filter(
      (r) => r.expected === "navigation" && r.got !== null && r.got !== "navigation",
    ).length,
    misses: rows
      .map((r, task) => ({ task, ...r }))
      .filter((r) => r.got !== r.expected)
      .map((r) => ({ task: r.task, expected: r.expected, got: r.got, ambiguous: r.ambiguous })),
  };
})();

// --- start-up footprint and availability --------------------------------------------------
const knowledge = {
  source: () => ({ search: async () => ({}), get: async () => ({}), status: async () => ({}) }),
};
const TRACKER = [
  "comforge_issue",
  "comforge_pr",
  "comforge_prs",
  "comforge_comments",
  "comforge_reviews",
  "comforge_artifact",
];
const CONFIGS = [
  { name: "read-only, all tools", profiles: ["read-only"], toolset: null as string | null },
  { name: "read-only, investigation set", profiles: ["read-only"], toolset: "investigation" },
  { name: "read-only, knowledge set", profiles: ["read-only"], toolset: "knowledge" },
  {
    name: "executor+publisher, execution set",
    profiles: ["executor", "publisher"],
    toolset: "execution",
  },
];
const supportsTracker = Boolean(contracts.TRACKER_READS);
const footprint: Record<string, unknown>[] = [];
const world = createWorld();
try {
  for (const c of CONFIGS)
    for (const offline of [false, true]) {
      if (c.toolset && !contracts.TOOLSETS?.[c.toolset]) continue;
      const s = await connect({
        repositories: [world.binding],
        host: world.host(),
        principal: principal(c.profiles),
        transport: "stdio",
        knowledge,
        compactDiscovery: true,
        ...(c.toolset ? { toolset: c.toolset } : {}),
        ...(offline && supportsTracker
          ? { trackerReads: { available: false, reason: "offline" } }
          : {}),
      });
      const list = await s.client.listTools();
      const instructions = s.client.getInstructions() ?? "";
      const names = list.tools.map((t: { name: string }) => t.name);
      footprint.push({
        config: c.name,
        session: offline ? "offline" : "online",
        tools: names.length,
        instructions: size(instructions),
        fullListing: size(JSON.stringify(list)),
        deferredView: size(names.join("\n") + instructions),
        listedButUnusableOffline: offline
          ? names.filter((n: string) => TRACKER.includes(n)).length
          : null,
        intentLines: (instructions.match(/comforge_[a-z_]+/g) ?? []).length,
      });
      await s.close();
    }
} finally {
  world.dispose();
}

// --- skills and command correctness -------------------------------------------------------
const skills = assets
  ? {
      count: assets.SKILLS.length,
      listing: size(
        assets.SKILLS.map(
          (s: { name: string; description: string }) => `${s.name}: ${s.description}`,
        ).join("\n"),
      ),
      bodies: size(assets.SKILLS.map((s: { body: string }) => s.body).join("\n")),
    }
  : { count: 0, listing: size(""), bodies: size("") };
const recommendationText = [
  ...(intent
    ? (Object.values(intent.DEFAULT_INTENTS) as { start: string[] }[]).flatMap((c) => c.start)
    : []),
  ...(assets ? assets.SKILLS.map((s: { body: string }) => s.body) : []),
].join("\n");
const namedCommands = [...recommendationText.matchAll(/comforge ([a-z-]+)/g)].map(
  (m) => m[1] as string,
);
const namedTools = [...recommendationText.matchAll(/(comforge_[a-z_]+)/g)].map(
  (m) => m[1] as string,
);
const correctness = {
  commandsNamed: new Set(namedCommands).size,
  unknownCommands: [...new Set(namedCommands)].filter((c) => !COMMAND_NAMES.has(c)),
  toolsNamed: new Set(namedTools).size,
  unknownTools: [...new Set(namedTools)].filter((t) => !TOOL_NAMES.includes(t)),
};

// --- the CLI's routed answer ---------------------------------------------------------------
const cliWorld = cliHarness.createWorld();
let routedSize: unknown = null;
try {
  const r = await cliWorld.cli(["context", "--task", "Why was the importer rewritten?"]);
  routedSize = r.code === 0 ? size(r.out) : { refused: r.json?.error ?? r.code };
} finally {
  cliWorld.dispose();
}

const result = {
  schema: "comforge-agent-integration-measurement/v1",
  label,
  tree: {
    cli: JSON.parse(readFileSync(path.join(root, "packages/cli/package.json"), "utf8")).version,
    mcp: JSON.parse(readFileSync(path.join(root, "packages/mcp/package.json"), "utf8")).version,
  },
  heldout: createHash("sha256")
    .update(readFileSync(path.join(import.meta.dir, "heldout.json")))
    .digest("hex"),
  script: createHash("sha256")
    .update(readFileSync(import.meta.path))
    .digest("hex"),
  routing,
  footprint,
  skills,
  correctness,
  cliContextWithoutManifest: routedSize,
  method: "exact characters; approxTokens = ceil(chars/4), not a tokenizer; no model, no network",
};
const text = `${JSON.stringify(result, null, 2)}\n`;
if (out) writeFileSync(out, text);
else process.stdout.write(text);
