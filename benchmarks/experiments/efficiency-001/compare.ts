/**
 * Cost: none — arithmetic over two measurement files
 *
 * `bun benchmarks/experiments/efficiency-001/compare.ts --baseline FILE --candidate FILE [--out FILE]`
 *
 * The differences between two outputs of measure.ts. Nothing here is a token saving of an
 * agent session: these are sizes and call counts of single components on scripted workloads.
 */
import { readFileSync, writeFileSync } from "node:fs";

export const COMPARISON_SCHEMA = "comforge-efficiency-comparison/v1";

type Totals = { calls: number; refusals: number; textChars: number; structuredChars: number };
type Discovery = {
  profiles: string;
  compactDiscovery: boolean;
  toolset: string | null;
  tools: number;
  chars: number;
  instructionsChars: number;
  capabilitiesChars: number;
};
export interface Measurement {
  label: string;
  tree: {
    cli: string;
    mcp: string;
    source: Record<string, string>;
    quickstartChars: Record<string, number>;
    supports: Record<string, unknown>;
  };
  method: { script: string };
  discovery: Discovery[];
  resume: (Totals & {
    textContent: string;
    route: string;
    endState: string;
    githubWrites: number;
  })[];
  reread: {
    validations: number;
    threeStatusReads: Totals & { firstText: number };
    threeBriefReads: (Totals & { firstText: number; repeatText: number }) | "unsupported";
  }[];
  knowledgeReread: {
    documentChars: number;
    twoReads: Totals;
    twoReadsWithKnown: Totals | "unsupported";
  }[];
  representations: Record<string, unknown>[];
}

const pct = (from: number, to: number) =>
  from === 0 ? null : Math.round((1 - to / from) * 1000) / 10;

export function compare(baseline: Measurement, candidate: Measurement) {
  if (baseline.method.script !== candidate.method.script)
    throw new Error("the two files were measured by different versions of measure.ts");
  const row = (d: Discovery[], profiles: string, compact: boolean, toolset: string | null) =>
    d.find(
      (x) => x.profiles === profiles && x.compactDiscovery === compact && x.toolset === toolset,
    );
  const discovery = candidate.discovery.map((c) => {
    // Each candidate listing against the baseline's listing for the same profiles and mode.
    const b = row(baseline.discovery, c.profiles, c.compactDiscovery, null);
    return {
      profiles: c.profiles,
      compactDiscovery: c.compactDiscovery,
      toolset: c.toolset,
      tools: { baseline: b?.tools ?? null, candidate: c.tools },
      chars: { baseline: b?.chars ?? null, candidate: c.chars },
      reductionPercent: b ? pct(b.chars, c.chars) : null,
    };
  });
  // Session start for three representative entry points: what a client reads before its first
  // useful call. The baseline's instructions ask for comforge_capabilities first; a tool set's
  // instructions name the repositories, so that call is optional there.
  const ENTRY_POINTS = [
    { name: "read-only knowledge", profiles: "read-only", toolset: "knowledge" },
    { name: "investigation and review", profiles: "read-only+reviewer", toolset: "review" },
    { name: "execution and publication", profiles: "executor+publisher", toolset: "execution" },
  ];
  const sessionStart = ENTRY_POINTS.flatMap((e) => {
    const b = row(baseline.discovery, e.profiles, true, null);
    const c = row(candidate.discovery, e.profiles, true, e.toolset);
    const unset = row(candidate.discovery, e.profiles, true, null);
    if (!b || !c || !unset) return [];
    const start = (d: Discovery, capabilities: boolean) =>
      d.chars + d.instructionsChars + (capabilities ? d.capabilitiesChars : 0);
    return [
      {
        entryPoint: e.name,
        profiles: e.profiles,
        toolset: e.toolset,
        baseline: {
          catalog: b.chars,
          instructions: b.instructionsChars,
          capabilitiesCall: b.capabilitiesChars,
          total: start(b, true),
          calls: 1,
        },
        candidateWithToolset: {
          catalog: c.chars,
          instructions: c.instructionsChars,
          capabilitiesCall: 0,
          total: start(c, false),
          calls: 0,
        },
        candidateWithoutToolset: { total: start(unset, true), calls: 1 },
        reductionPercent: pct(start(b, true), start(c, false)),
        // Loading a quickstart as instructions adds its whole length to either side.
        withMcpQuickstart: {
          baseline: start(b, true) + (baseline.tree.quickstartChars["packages/mcp/llms.txt"] ?? 0),
          candidate:
            start(c, false) + (candidate.tree.quickstartChars["packages/mcp/llms.txt"] ?? 0),
        },
      },
    ];
  });
  const resume = candidate.resume.map((c) => {
    const b = baseline.resume.find((x) => x.textContent === c.textContent);
    if (!b) throw new Error(`no baseline resume run for textContent ${c.textContent}`);
    return {
      textContent: c.textContent,
      sameEndState: b.endState === c.endState,
      endState: { baseline: b.endState, candidate: c.endState },
      route: { baseline: b.route, candidate: c.route },
      calls: { baseline: b.calls, candidate: c.calls },
      refusals: { baseline: b.refusals, candidate: c.refusals },
      textChars: {
        baseline: b.textChars,
        candidate: c.textChars,
        reductionPercent: pct(b.textChars, c.textChars),
      },
      structuredChars: {
        baseline: b.structuredChars,
        candidate: c.structuredChars,
        reductionPercent: pct(b.structuredChars, c.structuredChars),
      },
      githubWrites: { baseline: b.githubWrites, candidate: c.githubWrites },
    };
  });
  const reread = candidate.reread.map((c) => {
    const brief = c.threeBriefReads;
    return {
      validations: c.validations,
      statusFirstReadChars: c.threeStatusReads.firstText,
      briefFirstReadChars: brief === "unsupported" ? null : brief.firstText,
      // Negative: the first brief is larger than the first status read.
      firstReadReductionPercent:
        brief === "unsupported" ? null : pct(c.threeStatusReads.firstText, brief.firstText),
      threeReadsChars: {
        status: c.threeStatusReads.textChars,
        briefWithKnown: brief === "unsupported" ? null : brief.textChars,
        reductionPercent:
          brief === "unsupported" ? null : pct(c.threeStatusReads.textChars, brief.textChars),
      },
      equivalent: false,
    };
  });
  const knowledge = candidate.knowledgeReread.map((c) => {
    const b = baseline.knowledgeReread.find((x) => x.documentChars === c.documentChars);
    const k = c.twoReadsWithKnown;
    return {
      documentChars: c.documentChars,
      twoReadsChars: {
        baseline: b?.twoReads.textChars ?? null,
        candidateWithoutKnown: c.twoReads.textChars,
        candidateWithKnown: k === "unsupported" ? null : k.textChars,
      },
      // The digest field every answer now carries: a cost when `known` is never used.
      addedCharsWithoutKnown: b ? c.twoReads.textChars - b.twoReads.textChars : null,
      reductionPercentWithKnown:
        b && k !== "unsupported" ? pct(b.twoReads.textChars, k.textChars) : null,
    };
  });
  return {
    schema: COMPARISON_SCHEMA,
    baseline: baseline.tree,
    candidate: candidate.tree,
    measureScript: candidate.method.script,
    labels: {
      scope:
        "single components on scripted offline workloads; not an agent, a session or an end-to-end saving",
      chars: "exact characters of what the tool returns",
      tokens: "no tokenizer ran; no token count is reported here",
      calls: "the fewest calls by each tree's own route to the same end state",
    },
    discovery,
    sessionStart,
    quickstartChars: {
      baseline: baseline.tree.quickstartChars,
      candidate: candidate.tree.quickstartChars,
    },
    resume,
    reread,
    knowledge,
    representations: { baseline: baseline.representations, candidate: candidate.representations },
  };
}

export const SCALE_COMPARISON_SCHEMA = "comforge-efficiency-scale-comparison/v1";
type Sum = { calls: number; chars: number; ms: number };
type Rows = Sum & { rows: { name: string; chars: number; content: string }[] };
type Again = (Sum & { hits: number; misses: number }) | "unsupported";
export interface ScaleMeasurement {
  tree: Record<string, unknown>;
  method: { script: string; runtime: string };
  knowledge: {
    corpus: { files: number; bytes: number; digest: string };
    index: Record<string, unknown>;
    searches: Rows;
    reads: { requests: number; first: Rows };
    repeat: Again;
    repeatKnown: Again;
    afterEdit: Again;
    afterEditKnown: Again;
    reExpansion: { chars: number; ms: number };
  };
  initiatives: Record<string, Sum | number | string | null>;
}

/** The real-scale comparison: parity first, then sizes, calls and latency. */
export function compareScale(baseline: ScaleMeasurement, candidate: ScaleMeasurement) {
  if (baseline.method.script !== candidate.method.script)
    throw new Error("the two files were measured by different versions of scale.ts");
  if (baseline.knowledge.corpus.digest !== candidate.knowledge.corpus.digest)
    throw new Error("the two trees were measured on different corpora");
  const same = (a: Rows, b: Rows) =>
    a.rows.length === b.rows.length && a.rows.every((r, i) => r.content === b.rows[i]?.content);
  const b = baseline.knowledge;
  const c = candidate.knowledge;
  const chars = (x: Again) => (x === "unsupported" ? null : x.chars);
  const known = c.repeatKnown;
  const edited = c.afterEditKnown;
  const firstCost = c.reads.first.chars - b.reads.first.chars;
  return {
    schema: SCALE_COMPARISON_SCHEMA,
    baseline: baseline.tree,
    candidate: candidate.tree,
    scaleScript: candidate.method.script,
    runtime: candidate.method.runtime,
    labels: {
      scope:
        "scripted reads of a synthetic corpus through the real lexical index; not an agent, a session or an end-to-end saving",
      chars: "exact characters of tool results",
      latency: "wall-clock on one machine; indicative only",
      tokens: "no tokenizer ran; no token count is reported",
    },
    corpus: { ...c.corpus, index: { baseline: b.index, candidate: c.index } },
    parity: {
      // The same documents in the same order for every search, and the same text for every read.
      searchResults: same(b.searches, c.searches),
      readContent: same(b.reads.first, c.reads.first),
    },
    searches: { baseline: sumOf(b.searches), candidate: sumOf(c.searches) },
    reads: {
      requests: c.reads.requests,
      first: {
        baseline: sumOf(b.reads.first),
        candidate: sumOf(c.reads.first),
        addedChars: firstCost,
      },
      repeat: {
        baseline: chars(b.repeat),
        candidateWithoutKnown: chars(c.repeat),
        candidateWithKnown: chars(known),
        hits: known === "unsupported" ? null : known.hits,
        reductionPercent:
          known === "unsupported" || b.repeat === "unsupported"
            ? null
            : pct(b.repeat.chars, known.chars),
      },
      afterEdit: {
        baseline: chars(b.afterEdit),
        candidateWithKnown: chars(edited),
        hits: edited === "unsupported" ? null : edited.hits,
        misses: edited === "unsupported" ? null : edited.misses,
        reductionPercent:
          edited === "unsupported" || b.afterEdit === "unsupported"
            ? null
            : pct(b.afterEdit.chars, edited.chars),
      },
      // The digest field costs this much per read; one avoided re-read of the average answer repays it.
      breakEven: {
        addedCharsPerRead: Math.round(firstCost / c.reads.requests),
        averageAnswerChars: Math.round(c.reads.first.chars / c.reads.requests),
        note: "known pays for itself when at least one repeated read is of an unchanged answer the caller still holds; a caller that lost the text must read in full again (reExpansion)",
      },
      reExpansion: c.reExpansion,
      latencyMs: {
        firstBaseline: b.reads.first.ms,
        firstCandidate: c.reads.first.ms,
        repeatWithKnown: known === "unsupported" ? null : known.ms,
        note: "known does not reduce latency: the answer is computed in full before the digests are compared",
      },
    },
    initiatives: { baseline: baseline.initiatives, candidate: candidate.initiatives },
  };
}
const sumOf = (r: Sum) => ({ calls: r.calls, chars: r.chars, ms: r.ms });

if (import.meta.main) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const read = <T>(f: string | undefined) => {
    if (!f)
      throw new Error("usage: compare.ts [--scale] --baseline FILE --candidate FILE [--out FILE]");
    return JSON.parse(readFileSync(f, "utf8")) as T;
  };
  const result = process.argv.includes("--scale")
    ? compareScale(
        read<ScaleMeasurement>(arg("--baseline")),
        read<ScaleMeasurement>(arg("--candidate")),
      )
    : compare(read<Measurement>(arg("--baseline")), read<Measurement>(arg("--candidate")));
  const text = `${JSON.stringify(result, null, 2)}\n`;
  const out = arg("--out");
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
}
