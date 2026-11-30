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
};
export interface Measurement {
  label: string;
  tree: {
    cli: string;
    mcp: string;
    source: Record<string, string>;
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
    resume,
    reread,
    knowledge,
    representations: { baseline: baseline.representations, candidate: candidate.representations },
  };
}

if (import.meta.main) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const read = (f: string | undefined) => {
    if (!f) throw new Error("usage: compare.ts --baseline FILE --candidate FILE [--out FILE]");
    return JSON.parse(readFileSync(f, "utf8")) as Measurement;
  };
  const text = `${JSON.stringify(compare(read(arg("--baseline")), read(arg("--candidate"))), null, 2)}\n`;
  const out = arg("--out");
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
}
