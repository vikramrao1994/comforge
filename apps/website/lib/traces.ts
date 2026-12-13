/**
 * Recorded output on the homepage: each chapter of the four layers can show what the published
 * CLI actually printed for its task. Nothing here is typed by hand: `scripts/sync.ts` copies the
 * matching `text [output]` block from the guide that owns the task (whose output is recorded from
 * a run, docs/contributing/writing.md), and `sync:check` fails when the guide changes and the copy
 * does not. The command must appear verbatim on the same page.
 */

export interface TraceSpec {
  /** The chapter it belongs to (components/CapabilityList.vue). */
  key: "knowledge" | "governance" | "artifacts" | "ledger";
  /** The guide that owns the task, repository-relative. */
  source: string;
  /** Text that identifies the `text [output]` block on that page: exactly one block contains it. */
  match: string;
  /** What was run or attempted; must appear verbatim on the page. */
  command: string;
  /** What the reader should notice, in one sentence. */
  notice: string;
}

export const TRACES: TraceSpec[] = [
  {
    key: "knowledge",
    source: "docs/guides/find-decisions.md",
    match: "kind: search",
    command: 'npx comforge knowledge search "why not cache prices for an hour"',
    notice:
      "The answer names the committed decision, its section and line numbers, and whether the index matched HEAD.",
  },
  {
    key: "governance",
    source: "docs/integrations/claude-code.md",
    match: "deny: Comforge tool-call policy (enforce)",
    command: "git push",
    notice: "The hook refused a direct push before it ran, and named the governed route instead.",
  },
  {
    key: "artifacts",
    source: "docs/guides/exchange-artifacts.md",
    match: "read spec.md: text, 53 bytes\nverify mockup.png: verified=false (integrity)",
    command: "node src/main.ts",
    notice:
      "A file whose bytes no longer match its manifest is refused on read: verified=false (integrity).",
  },
  {
    key: "ledger",
    source: "docs/guides/govern-writes.md",
    match: '"state": "indeterminate"',
    command: "npx comforge recover ACME-301 --json",
    notice:
      "A write whose outcome was lost stays indeterminate until it is found on GitHub or abandoned; it is not resent blindly.",
  },
];

export interface Trace extends TraceSpec {
  output: string;
  /** 1-based line of the output fence in the source. */
  line: number;
}

/** The `text [output]` fences of a page, in order, with their opening line. */
export function outputBlocks(md: string): { line: number; text: string }[] {
  const lines = md.split("\n");
  const blocks: { line: number; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^```text \[output\]\s*$/.test(lines[i] as string)) continue;
    const start = i;
    const body: string[] = [];
    for (i++; i < lines.length && !/^```\s*$/.test(lines[i] as string); i++)
      body.push(lines[i] as string);
    blocks.push({ line: start + 1, text: body.join("\n") });
  }
  return blocks;
}

/** One trace from its page, or the reason it cannot be built. */
export function extractTrace(md: string, spec: TraceSpec): { trace: Trace } | { problem: string } {
  const found = outputBlocks(md).filter((b) => b.text.includes(spec.match));
  if (found.length !== 1)
    return {
      problem: `${spec.source}: ${found.length} text [output] blocks contain "${spec.match}", expected one (homepage trace ${spec.key})`,
    };
  const block = found[0] as { line: number; text: string };
  if (!md.includes(spec.command))
    return {
      problem: `${spec.source}: does not contain the command "${spec.command}" (homepage trace ${spec.key})`,
    };
  if (block.text.split("\n").length > 16)
    return {
      problem: `${spec.source}:${block.line}: output block for homepage trace ${spec.key} is over 16 lines`,
    };
  return { trace: { ...spec, output: block.text, line: block.line } };
}
