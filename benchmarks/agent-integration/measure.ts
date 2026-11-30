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

// --- routing: per set, per class -----------------------------------------------------------
const LABELS = [
  "history",
  "handover",
  "review",
  "navigation",
  "implementation",
  "delivery",
  "mixed",
  "none",
];
const loadSet = (file: string) =>
  existsSync(path.join(import.meta.dir, file))
    ? (
        JSON.parse(readFileSync(path.join(import.meta.dir, file), "utf8")).tasks as [
          string,
          string | null,
        ][]
      ).map(([t, l]) => [t, l === null || l === "none" ? "none" : l] as [string, string])
    : null;
const heldout = { tasks: loadSet("heldout.json") ?? [] };
function evaluate(tasks: [string, string][]) {
  const rows = tasks.map(([task, expected]) => {
    const r = intent ? intent.classifyIntent(task) : null;
    // A tree without "mixed" can only answer a single class or none.
    const got: string = r?.class ?? (r && r.confidence === "low" ? "abstain" : "none");
    return { expected, got };
  });
  const perClass = Object.fromEntries(
    LABELS.map((l) => {
      const support = rows.filter((r) => r.expected === l).length;
      const predicted = rows.filter((r) => r.got === l).length;
      const tp = rows.filter((r) => r.expected === l && r.got === l).length;
      return [
        l,
        {
          support,
          predicted,
          correct: tp,
          recall: support ? tp / support : null,
          precision: predicted ? tp / predicted : null,
        },
      ];
    }),
  );
  const confusion: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    confusion[r.expected] ??= {};
    (confusion[r.expected] as Record<string, number>)[r.got] =
      ((confusion[r.expected] as Record<string, number>)[r.got] ?? 0) + 1;
  }
  const routed = (l: string) => l !== "none" && l !== "abstain";
  return {
    tasks: rows.length,
    correct: rows.filter((r) => r.got === r.expected).length,
    abstentions: rows.filter((r) => r.got === "abstain").length,
    wrongRoutes: rows.filter((r) => routed(r.got) && r.got !== r.expected).length,
    nativeFallback: {
      tasks: rows.filter((r) => r.expected === "none").length,
      keptNative: rows.filter((r) => r.expected === "none" && !routed(r.got)).length,
    },
    codeQuestionsSentToComforge: rows.filter(
      (r) => r.expected === "navigation" && routed(r.got) && r.got !== "navigation",
    ).length,
    perClass,
    confusion,
  };
}
const routing = {
  supported: intent !== null,
  sets: Object.fromEntries(
    [
      ["holdout-v2 (sealed, written by an independent agent)", "holdout-v2.json"],
      ["heldout (v1; known since the first measurement, now regression data)", "heldout.json"],
      ["dev-v2 (development: tuned against)", "dev-v2.json"],
    ].flatMap(([name, file]) => {
      const t = loadSet(file as string);
      return t ? [[name, evaluate(t)]] : [];
    }),
  ),
  note: "confidence labels describe score margins, not probabilities",
};

// --- futile first steps in a fresh, offline clone ------------------------------------------
// A scripted follower takes a recommendation's first step. In a fresh clone without network,
// a lifecycle read finds no state and a GitHub read has no tracker: count the steps that would
// fail, with the session's availability known (state, tracker unavailable) and unknown.
const futile = (() => {
  if (!intent) return { supported: false };
  const FAILS =
    /comforge (?:context --initiative|status|deliver|recover|cleanup)|comforge_status|comforge_context with initiative|comforge_issue|comforge_pr\b/;
  const sets = [
    heldout.tasks,
    ...(existsSync(path.join(import.meta.dir, "holdout-v2.json"))
      ? [
          JSON.parse(readFileSync(path.join(import.meta.dir, "holdout-v2.json"), "utf8")).tasks as [
            string,
            string | null,
          ][],
        ]
      : []),
  ];
  const tasks = sets.flat().map(([t]) => t);
  const count = (availability: Record<string, boolean>) =>
    tasks.filter((t) => {
      const first =
        intent.classifyIntent(t, intent.DEFAULT_INTENTS, availability).recommendation?.start?.[0] ??
        "";
      return FAILS.test(first);
    }).length;
  return {
    supported: true,
    tasks: tasks.length,
    availabilityUnknown: count({}),
    availabilityKnown: count({ state: false, tracker: false }),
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
  futileFirstSteps: futile,
  footprint,
  skills,
  correctness,
  cliContextWithoutManifest: routedSize,
  method: "exact characters; approxTokens = ceil(chars/4), not a tokenizer; no model, no network",
};
const text = `${JSON.stringify(result, null, 2)}\n`;
if (out) writeFileSync(out, text);
else process.stdout.write(text);
