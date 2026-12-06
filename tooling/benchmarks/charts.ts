/**
 * Benchmark charts (docs/assets/charts/*.svg), rendered from the same evidence as
 * docs/benchmarks/summary.md and written or checked with it (`bun run benchmarks:summary`,
 * `bun run benchmarks:check`). No number in a chart is typed here: every bar is read from
 * evidence/benchmarks/*.json, and every chart names its unit, versions and kind of comparison.
 *
 * Each chart carries its own background and switches palette with prefers-color-scheme, so it
 * stays legible whichever theme the page around it uses.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PALETTE } from "../brand/brand";
import { aggregate, loadGuided } from "./guided";

const L = PALETTE.light;
const D = PALETTE.dark;

const REPO = path.resolve(import.meta.dir, "../..");
export const CHART_DIR = "docs/assets/charts";
const read = <T>(rel: string) => JSON.parse(readFileSync(path.join(REPO, rel), "utf8")) as T;

type Role = "baseline" | "comforge" | "larger";
/** `display` replaces the printed value (the bar length is always `value`). */
type Bar = { label: string; value: number; role: Role; display?: string };
type Group = { label: string; bars: Bar[] };
type Chart = { title: string; subtitle: string; unit: string; groups: Group[]; notes: string[] };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (x: number) => x.toLocaleString("en-US");
const SANS = `ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

/** Horizontal bars, one row per bar, groups separated; labels left, values at the bar's end. */
export function barChart(c: Chart): string {
  const width = 760;
  const labelW = 190;
  const plotW = width - labelW - 160;
  const max = Math.max(...c.groups.flatMap((g) => g.bars.map((b) => b.value)));
  const barH = 18;
  let y = 74;
  const body: string[] = [];
  for (const g of c.groups) {
    body.push(`<text x="24" y="${y}" class="group">${esc(g.label)}</text>`);
    y += 10;
    for (const b of g.bars) {
      const w = Math.max(2, Math.round((b.value / max) * plotW));
      body.push(
        `<text x="${labelW + 8}" y="${y + 13}" class="label" text-anchor="end">${esc(b.label)}</text>`,
        `<rect x="${labelW + 16}" y="${y}" width="${w}" height="${barH}" rx="3" class="${b.role}"><title>${esc(`${g.label} — ${b.label}: ${b.display ?? `${n(b.value)} ${c.unit}`}`)}</title></rect>`,
        `<text x="${labelW + 22 + w}" y="${y + 13}" class="value">${esc(b.display ?? n(b.value))}</text>`,
      );
      y += barH + 6;
    }
    y += 22;
  }
  const legendY = y - 4;
  const legend = (
    [
      ["baseline", "baseline"],
      ["comforge", "Comforge (smaller)"],
      ["larger", "Comforge larger (counterexample)"],
    ] as const
  ).filter(([role]) => c.groups.some((g) => g.bars.some((b) => b.role === role)));
  let lx = 24;
  for (const [role, text] of legend) {
    body.push(
      `<rect x="${lx}" y="${legendY}" width="12" height="12" rx="2" class="${role}"/>`,
      `<text x="${lx + 18}" y="${legendY + 10}" class="note">${esc(text)}</text>`,
    );
    lx += 30 + text.length * 6.6;
  }
  y = legendY + 34;
  for (const note of c.notes) {
    body.push(`<text x="24" y="${y}" class="note">${esc(note)}</text>`);
    y += 17;
  }
  const height = y + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t s"><title id="t">${esc(c.title)}</title><desc id="s">${esc(`${c.subtitle} ${c.groups.map((g) => `${g.label}: ${g.bars.map((b) => `${b.label} ${b.display ?? n(b.value)}`).join(", ")}`).join("; ")}.`)}</desc>
<style>
.bg{fill:${L.canvas};stroke:${L.border}}.title{fill:${L.ink};font:600 16px ${SANS}}.sub,.note{fill:${L.muted};font:12px ${SANS}}
.group{fill:${L.ink};font:600 13px ${SANS}}.label{fill:${L.ink};font:12px ${SANS}}.value{fill:${L.ink};font:600 12px ${SANS}}
.baseline{fill:${L.neutral}}.comforge{fill:${L.accent}}.larger{fill:${L.warning}}
@media (prefers-color-scheme: dark){.bg{fill:${D.canvas};stroke:${D.border}}.title,.group,.label,.value{fill:${D.ink}}.sub,.note{fill:${D.muted}}.baseline{fill:${D.neutral}}.comforge{fill:${D.accent}}.larger{fill:${D.warning}}}
</style>
<rect class="bg" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8"/>
<text x="24" y="30" class="title">${esc(c.title)}</text>
<text x="24" y="50" class="sub">${esc(c.subtitle)}</text>
${body.join("\n")}
</svg>
`;
}

type Historical = {
  versions: string;
  tokenizer: string;
  results: { id: string; tokens?: Record<string, unknown> }[];
};
type Size = { chars: number; calls?: number };
type Measurements = {
  versions: Record<string, string>;
  discovery: Record<string, Size & { tools: number }>;
  tasks: Record<string, unknown>[];
};

/**
 * The guided campaign as an index of vanilla (= 100) per metric, so three units share one
 * zero-origin scale; each bar prints its absolute value. Read through `aggregate()`, the same
 * function the benchmark page and the README headline use.
 */
function guidedChart(): string {
  const { arms } = aggregate(loadGuided());
  type Totals = (typeof arms)["A"];
  const metric = (
    label: string,
    get: (a: Totals) => number,
    show: (x: number) => string,
  ): Group => ({
    label,
    bars: (
      [
        ["vanilla Claude Code", "A"],
        ["passive (MCP only)", "B"],
        ["guided (MCP, skills, guidance)", "C"],
      ] as const
    ).map(([name, a]) => {
      const index = (100 * get(arms[a])) / get(arms.A);
      const role: Role = a === "A" ? "baseline" : index <= 100 ? "comforge" : "larger";
      return {
        label: name,
        value: index,
        role,
        display: `${show(get(arms[a]))} (${index.toFixed(1)})`,
      };
    }),
  });
  return barChart({
    title: "Guided agent on one real repository: six tasks, one repetition",
    subtitle:
      "Sum over six tasks as an index of vanilla = 100, absolute value first. Lower is less.",
    unit: "index",
    groups: [
      metric(
        "Input-equivalent tokens (input + cache writes + cache reads)",
        (a) => a.inputEquivalent,
        (x) => `${(x / 1e6).toFixed(2)}M`,
      ),
      metric(
        "Cache-neutral cost at list rates (hypothetical, not billed)",
        (a) => a.cacheNeutralUsd,
        (x) => `$${x.toFixed(2)}`,
      ),
      metric(
        "Elapsed time",
        (a) => a.wallMs,
        (x) => `${(x / 60000).toFixed(2)} min`,
      ),
    ],
    notes: [
      `Blind quality (mean of two assessors, 1-5): vanilla ${arms.A.quality.toFixed(2)}, passive ${arms.B.quality.toFixed(2)}, guided ${arms.C.quality.toFixed(2)}.`,
      "Lexical retrieval only, no embedding calls. Vanilla scored highest on the security task.",
      "Exploratory: one model, one private repository, no significance. Method: docs/benchmarks/guided-integration-001.md",
    ],
  });
}

type CaseStudy = {
  measurements: Array<{
    id: string;
    label: string;
    kind: "net" | "gross";
    unit: string;
    before?: number;
    after?: number;
    removed?: number;
  }>;
};

/**
 * The reference consumer's measured changes. Only net before/after pairs are drawn, each as an
 * index of its own "before" so different scopes never share an axis; gross removals are notes.
 */
function caseStudyChart(): string {
  const c = read<CaseStudy>("evidence/case-study/reference-consumer.json");
  const net = c.measurements.filter((m) => m.kind === "net");
  const gross = c.measurements.filter((m) => m.kind === "gross");
  return barChart({
    title: "The reference consumer: measured changes while adopting Comforge",
    subtitle: "Net change in each scope, as an index of its own before = 100. Lower is smaller.",
    unit: "index",
    groups: net.map((m) => {
      const before = m.before as number;
      const after = m.after as number;
      return {
        label: m.label,
        bars: [
          {
            label: "before",
            value: 100,
            role: "baseline" as const,
            display: `${n(before)} ${m.unit}`,
          },
          {
            label: "after",
            value: (100 * after) / before,
            role: "comforge" as const,
            display: `${n(after)} (${(100 * (after / before - 1)).toFixed(1)}%)`,
          },
        ],
      };
    }),
    notes: [
      ...gross.map(
        (m) => `Gross, not net: ${m.label.toLowerCase()}, ${n(m.removed as number)} ${m.unit}.`,
      ),
      "Archiving was done by the consumer's own tool; Comforge verifies the manifests. Clone and history do not shrink.",
      "Private source: not reproducible from this repository. Evidence: evidence/case-study/reference-consumer.json",
    ],
  });
}

/** Every chart, keyed by its path under the repository. */
export function charts(): Record<string, string> {
  const h = read<Historical>("evidence/benchmarks/historical.json");
  const m = read<Measurements>("evidence/benchmarks/component-measurements.json");
  const tok = (id: string) => h.results.find((r) => r.id === id)?.tokens as Record<string, never>;
  const histNote = [
    "Historical: release candidates before the current releases; Anthropic token counts per text.",
    "Component-level only — not an end-to-end agent saving. Method and limits: docs/benchmarks/README.md",
  ];
  const retrieval = (id: string, label: string): Group => {
    const t = tok(id) as unknown as { rawGitHub: number; cli: number; mcp: number };
    return {
      label,
      bars: [
        { label: "raw GitHub REST JSON", value: t.rawGitHub, role: "baseline" },
        { label: "CLI --json", value: t.cli, role: "comforge" },
        { label: "MCP tool result", value: t.mcp, role: "comforge" },
      ],
    };
  };
  const pair = (label: string, [before, after]: [number, number], a: string, b: string): Group => ({
    label,
    bars: [
      { label: a, value: before, role: "baseline" },
      { label: b, value: after, role: "comforge" },
    ],
  });
  const disc = tok("compact-discovery") as unknown as Record<string, [number, number]>;
  const cli = tok("cli-compact") as unknown as Record<string, [number, number]>;
  const costs = tok("mcp-costs-more") as unknown as Record<string, { mcp: number; cli: number }>;
  const t0 = m.tasks[0] as { cliJson: Size; cliCompact: Size; mcpText: Size };
  const t2 = m.tasks[2] as { cliJson: Size; cliCompact: Size };
  const d = m.discovery;
  const current = Object.entries(m.versions)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return {
    [`${CHART_DIR}/guided.svg`]: guidedChart(),
    [`${CHART_DIR}/case-study.svg`]: caseStudyChart(),
    [`${CHART_DIR}/retrieval.svg`]: barChart({
      title: "Selective retrieval vs raw GitHub JSON",
      subtitle:
        "Tokens an agent reads for the same information (equivalent content). Lower is smaller.",
      unit: "tokens",
      groups: [
        retrieval("pr-list", "List pull requests"),
        retrieval("issue-comments", "An issue's comments"),
      ],
      notes: [
        "Selective retrieval: the same fields, without the REST envelope. Not reproducible credential-free (needs live GitHub).",
        ...histNote,
      ],
    }),
    [`${CHART_DIR}/compaction.svg`]: barChart({
      title: "Compact output for the same content",
      subtitle: "Tokens before and after the compact flags (equivalent content). Lower is smaller.",
      unit: "tokens",
      groups: [
        pair(
          "MCP discovery, 17 tools",
          disc["executor+publisher (17 tools)"] as [number, number],
          "tools/list",
          "--compact-discovery",
        ),
        pair(
          "MCP discovery, 10 tools",
          disc["read-only"] as [number, number],
          "tools/list",
          "--compact-discovery",
        ),
        pair(
          "CLI, one initiative's full record",
          cli["one initiative"] as [number, number],
          "--json",
          "--json --compact",
        ),
        pair(
          "CLI, every initiative's status",
          cli["every initiative's status"] as [number, number],
          "--json",
          "--json --compact",
        ),
      ],
      notes: histNote,
    }),
    [`${CHART_DIR}/mcp-larger.svg`]: barChart({
      title: "Where MCP costs more than the CLI",
      subtitle:
        "Equivalent initiative state: MCP's envelope and per-call split add tokens. Lower is smaller.",
      unit: "tokens",
      groups: Object.entries(costs).map(([label, v]) => ({
        label: label[0]?.toUpperCase() + label.slice(1),
        bars: [
          { label: "CLI --json (one call)", value: v.cli, role: "baseline" as const },
          { label: "MCP tool results", value: v.mcp, role: "larger" as const },
        ],
      })),
      notes: histNote,
    }),
    [`${CHART_DIR}/current.svg`]: barChart({
      title: `Reproduced with ${current}`,
      subtitle: "Characters of the exact text an agent reads, on those releases. Lower is smaller.",
      unit: "characters",
      groups: [
        pair(
          `MCP discovery, ${d["executor+publisher"]?.tools} tools`,
          [d["executor+publisher"]?.chars ?? 0, d["executor+publisher (compact)"]?.chars ?? 0],
          "tools/list",
          "--compact-discovery",
        ),
        pair(
          `MCP discovery, ${d["read-only"]?.tools} tools`,
          [d["read-only"]?.chars ?? 0, d["read-only (compact)"]?.chars ?? 0],
          "tools/list",
          "--compact-discovery",
        ),
        pair(
          "CLI, every initiative's status",
          [t0.cliJson.chars, t0.cliCompact.chars],
          "--json",
          "--json --compact",
        ),
        pair(
          "CLI, one initiative's record",
          [t2.cliJson.chars, t2.cliCompact.chars],
          "--json",
          "--json --compact",
        ),
        {
          label: "Every initiative's status, equivalent content",
          bars: [
            { label: "CLI --json --compact", value: t0.cliCompact.chars, role: "baseline" },
            { label: `MCP, ${t0.mcpText.calls} calls`, value: t0.mcpText.chars, role: "larger" },
          ],
        },
      ],
      notes: [
        "Synthetic fixture (12 initiatives). Reproduce: bun run benchmarks:measure.",
        "Component-level only — not an end-to-end agent saving. Method and limits: docs/benchmarks/README.md",
      ],
    }),
  };
}
