/**
 * Cost: none — a synthetic corpus, the real knowledge index (lexical), in-process servers
 *
 * `bun benchmarks/experiments/efficiency-001/scale.ts --root DIR --label NAME --out FILE`
 *
 * The real-scale half of efficiency-001: a generated, public corpus of the size the knowledge
 * index was built for (1,228 documents; the index's own document and section counts are
 * recorded), indexed by the measured tree's own @comforge/knowledge and read through its own
 * MCP server. Identical queries, options and profiles run in each tree; every answer's content
 * is hashed so compare.ts can require the two trees to return the same documents and text.
 *
 * No model, tokenizer, embedding or network. Characters and bytes are exact; latency is
 * wall-clock on the machine that ran it and is not comparable across machines.
 */
import { createHash } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const root = path.resolve(arg("--root") ?? ".");
const label = arg("--label") ?? "tree";
const out = arg("--out");
const DOCUMENTS = Number(arg("--documents") ?? 1228);
const TARGET_SECTIONS = Number(arg("--sections") ?? 26081);

const harness = await import(path.join(root, "packages/mcp/test/harness.ts"));
const contracts = await import(path.join(root, "packages/mcp/src/contracts.ts"));
const { createCheckoutKnowledge } = await import(path.join(root, "packages/mcp/src/knowledge.ts"));
const { connect, createWorld, principal } = harness;
const supportsBrief = Boolean(contracts.INPUTS.comforge_context.shape?.initiative);
const supportsKnown = Boolean(contracts.INPUTS.comforge_knowledge_get.shape?.known);

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10;

// --- the corpus: deterministic, public, and the same bytes in every tree -------------------

const WORDS =
  "retrieval ranking index cache invalidation gateway boundary authority scope digest revision freshness evidence validation delivery publication recovery ledger snapshot pagination budget latency fallback embedding lexical hybrid section outline heading citation decision supersede constraint migration rollback provenance attestation sandbox isolation credential redaction telemetry sampling benchmark fixture harness protocol schedule rubric contract schema envelope profile toolset session checkout branch trailer commit review advisory finding severity limitation follow".split(
    " ",
  );
const KINDS = ["report", "audit", "review", "protocol", "architecture", "decision"] as const;
const DOMAINS = ["search", "gateway", "career", "admin", "photo", "factory", "runtime", "release"];
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
function buildCorpus() {
  const files: { path: string; text: string }[] = [];
  const base = Math.floor(TARGET_SECTIONS / DOCUMENTS);
  const extra = TARGET_SECTIONS - base * DOCUMENTS;
  for (let d = 0; d < DOCUMENTS; d++) {
    const rand = lcg(d + 1);
    const word = () => WORDS[Math.floor(rand() * WORDS.length)] as string;
    const sentence = (n: number) => Array.from({ length: n }, word).join(" ");
    const domain = DOMAINS[d % DOMAINS.length] as string;
    const kind = KINDS[d % KINDS.length] as string;
    const ticket = `${domain.toUpperCase()}-${String(d + 1).padStart(4, "0")}`;
    // The document title is the first heading; the rest are its sections.
    const sections = base + (d < extra ? 1 : 0) - 1;
    const lines = [
      `# ${ticket}: ${sentence(5)}`,
      "",
      `Verdict: ${"ABC"[d % 3]}. ${sentence(18)}.`,
      "",
    ];
    for (let s = 0; s < sections; s++) {
      lines.push(`## ${s + 1}. ${sentence(4)}`, "", `${sentence(42)}.`, "");
      if (s % 7 === 3) lines.push(`- ${sentence(9)}`, `- ${sentence(9)}`, "");
    }
    files.push({ path: `docs/${domain}/${ticket}-${kind}.md`, text: lines.join("\n") });
  }
  return files;
}

type Row = { name: string; chars: number; ms: number; content: string };
type Session = Awaited<ReturnType<typeof connect>>;
async function timed(s: Session, name: string, tool: string, args: Record<string, unknown>) {
  const t = performance.now();
  const r = await s.call(tool, args);
  const elapsed = ms(t);
  if (r.isError)
    throw new Error(`${name}: ${tool} refused: ${JSON.stringify(r.body).slice(0, 300)}`);
  const data = (r.structured as { data: Record<string, unknown> }).data;
  return {
    r,
    data,
    row: (content: unknown): Row => ({
      name,
      chars: r.text.length,
      ms: elapsed,
      content: sha(JSON.stringify(content)),
    }),
  };
}
const sum = (rows: Row[]) => ({
  calls: rows.length,
  chars: rows.reduce((a, r) => a + r.chars, 0),
  ms: Math.round(rows.reduce((a, r) => a + r.ms, 0) * 10) / 10,
});

async function knowledgeAtScale() {
  const world = createWorld();
  let knowledge: { close(): void } | null = null;
  try {
    const corpus = buildCorpus();
    for (const f of corpus) {
      const file = path.join(world.primary, f.path);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, f.text);
    }
    world.sh(
      world.primary,
      "sh",
      "-c",
      "git add docs && git commit -qm 'docs: corpus' && git push -q origin main",
    );
    const runtime = (b: { root: string }) => world.rt(b.root);
    knowledge = await createCheckoutKnowledge({ repositories: [world.binding], runtime });
    if (!knowledge) throw new Error("the tree's @comforge/knowledge did not load");
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge,
      compactDiscovery: true,
    });
    const repository = "widgets";

    // 1. The first call builds the index: the first-use cost.
    const rssBefore = process.memoryUsage().rss;
    const first = await timed(s, "status (builds the index)", "comforge_knowledge_status", {
      repository,
    });
    const indexFile = path.join(world.primary, ".comforge", "knowledge", "index.sqlite");
    const index = {
      buildMs: first.row(null).ms,
      bytes: statSync(indexFile).size,
      rssDeltaMb: Math.round((process.memoryUsage().rss - rssBefore) / 1e5) / 10,
      documents: first.data.documents ?? null,
      sections: first.data.sections ?? null,
      retrieval: first.data.retrieval ?? null,
    };

    // 2. Twelve fixed searches: words, a phrase, ticket ids, filters, a path prefix.
    const QUERIES: Record<string, unknown>[] = [
      { query: "cache invalidation revision" },
      { query: "gateway boundary authority scope" },
      { query: '"retrieval ranking"' },
      { query: "SEARCH-0001" },
      { query: "GATEWAY-0002" },
      { query: "embedding lexical hybrid fallback", limit: 20 },
      { query: "rollback provenance attestation", sectionsPerDocument: 3 },
      { query: "sandbox isolation credential", docType: ["audit"] },
      { query: "telemetry sampling", domain: ["runtime"] },
      { query: "delivery publication recovery", pathPrefix: "docs/factory/" },
      { query: "", ticket: "RELEASE-0008" },
      { query: "zzzznomatch" },
    ];
    const searches: Row[] = [];
    for (const [i, q] of QUERIES.entries()) {
      const t = await timed(s, `search ${i + 1}`, "comforge_knowledge_search", {
        repository,
        ...q,
      });
      const results = (t.data.results as { document?: { path?: string } }[] | undefined) ?? [];
      searches.push(t.row(results.map((r) => r.document?.path ?? null)));
    }

    // 3. Reads of six documents in three modes, then the same reads again.
    const picks = [0, 1, 7, 100, 613, 1227]
      .filter((i) => i < corpus.length)
      .map((i) => corpus[i]?.path as string);
    // Sections are selected the way an agent does it: by ids taken from the outline answer.
    const sectionIds = new Map<string, string[]>();
    for (const p of picks) {
      const o = await s.call("comforge_knowledge_get", { repository, path: p });
      const outline = (
        (o.structured as { data: { outline?: { sectionId: string }[] } }).data.outline ?? []
      ).map((x) => x.sectionId);
      sectionIds.set(p, outline.slice(1, 3));
    }
    const READS = picks.flatMap((p) => [
      { path: p, mode: "outline" },
      { path: p, mode: "sections", sections: sectionIds.get(p) ?? [] },
      { path: p, mode: "full" },
      { path: p, mode: "full", maxBytes: 40_000 },
    ]);
    // What must be equal between trees: the document and its text. Left out: the freshness and
    // the commit that last touched the file (each run's repository has its own commits), and
    // the candidate's digest field.
    const content = (d: Record<string, unknown>) => {
      const { freshness: _f, digest: _d, document, ...rest } = d;
      const { lastCommit: _c, ...doc } = (document ?? {}) as Record<string, unknown>;
      return { ...rest, document: doc };
    };
    const firstReads: Row[] = [];
    const digests: (string | null)[] = [];
    for (const [i, a] of READS.entries()) {
      const t = await timed(s, `read ${i + 1}`, "comforge_knowledge_get", { repository, ...a });
      firstReads.push(t.row(content(t.data)));
      digests.push(typeof t.data.digest === "string" ? t.data.digest : null);
    }
    const again = async (name: string, useKnown: boolean) => {
      const rows: Row[] = [];
      let hits = 0;
      for (const [i, a] of READS.entries()) {
        const known = useKnown && digests[i] ? { known: digests[i] } : {};
        const t = await timed(s, `${name} ${i + 1}`, "comforge_knowledge_get", {
          repository,
          ...a,
          ...known,
        });
        if (t.data.unchanged === true) hits++;
        rows.push(t.row(t.data.unchanged === true ? "unchanged" : content(t.data)));
      }
      return { ...sum(rows), hits, misses: rows.length - hits };
    };
    const repeat = await again("repeat", false);
    const repeatKnown = supportsKnown ? await again("repeat (known)", true) : "unsupported";

    // 4. One document edited and one unrelated document added: the index moves to a new head.
    const edited = picks[0] as string;
    writeFileSync(
      path.join(world.primary, edited),
      `${corpus[0]?.text}\n## Addendum\n\nrevision supersede constraint.\n`,
    );
    writeFileSync(
      path.join(world.primary, "docs/search/NEW-9999-report.md"),
      "# NEW-9999: added\n\nUnrelated.\n",
    );
    world.sh(
      world.primary,
      "sh",
      "-c",
      "git add docs && git commit -qm 'docs: edit' && git push -q origin main",
    );
    const afterEdit = await again("after edit", false);
    const afterEditKnown = supportsKnown ? await again("after edit (known)", true) : "unsupported";
    // After a miss the caller holds the new answer; expanding from a marker is one plain read.
    const reExpand = await timed(s, "re-expansion", "comforge_knowledge_get", {
      repository,
      path: picks[1],
      mode: "full",
    });

    await s.close();
    return {
      corpus: {
        files: corpus.length,
        bytes: corpus.reduce((a, f) => a + Buffer.byteLength(f.text), 0),
        digest: sha(corpus.map((f) => `${f.path}\0${f.text}`).join("\0")),
        generator:
          "this file: a fixed vocabulary and one linear congruential generator per document",
      },
      index,
      searches: { ...sum(searches), rows: searches },
      reads: { requests: READS.length, first: { ...sum(firstReads), rows: firstReads } },
      repeat,
      repeatKnown,
      afterEdit: {
        ...afterEdit,
        note: "one of six documents edited, one unrelated document added; the index is at a new head",
      },
      afterEditKnown,
      reExpansion: { chars: reExpand.row(null).chars, ms: reExpand.row(null).ms },
    };
  } finally {
    knowledge?.close();
    world.dispose();
  }
}

// --- initiatives at scale: listing, reconstruction, large evidence -------------------------

async function initiativesAtScale(count: number, validations: number) {
  const world = createWorld();
  try {
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["executor", "publisher"]),
      transport: "stdio",
      compactDiscovery: true,
    });
    const repository = "widgets";
    const ids = Array.from({ length: count }, (_, i) => `DEMO-${String(i + 1).padStart(3, "0")}`);
    for (const [i, initiative] of ids.entries()) {
      const st = await s.call("comforge_start", {
        repository,
        initiative,
        issue: world.specIssue(initiative),
      });
      if (st.isError)
        throw new Error(`start ${initiative}: ${JSON.stringify(st.body).slice(0, 200)}`);
      const checkout = (st.structured as { data: { checkout: string } }).data.checkout;
      const rounds = i === 0 ? validations : i < 5 ? 1 : 0;
      for (let v = 0; v < rounds; v++) {
        world.commitFile(checkout, `f${v}.txt`, `${v}\n`, `feat: ${v}\n\nTicket: ${initiative}`);
        await s.call("comforge_verify", { repository, initiative });
      }
    }
    const list = async (pageSize: number) => {
      const rows: Row[] = [];
      let cursor: string | undefined;
      do {
        const t = await timed(s, `list ${pageSize}`, "comforge_status", {
          repository,
          pageSize,
          ...(cursor ? { cursor } : {}),
        });
        rows.push(t.row(t.data));
        cursor =
          ((t.r.structured as { page?: { next: string | null } }).page?.next ?? undefined) ||
          undefined;
      } while (cursor);
      return sum(rows);
    };
    // Reconstructing five initiatives: where each stands and whether its validation is current.
    const five = ids.slice(0, 5);
    const viaStatus: Row[] = [];
    for (const initiative of five) {
      const t = await timed(s, "status", "comforge_status", { repository, initiative });
      viaStatus.push(t.row(null));
    }
    const viaBrief: Row[] = [];
    const briefDigests: string[] = [];
    if (supportsBrief)
      for (const initiative of five) {
        const t = await timed(s, "brief", "comforge_context", { repository, initiative });
        viaBrief.push(t.row(null));
        briefDigests.push(String(t.data.digest));
      }
    const briefKnown: Row[] = [];
    if (supportsBrief)
      for (const [i, initiative] of five.entries()) {
        const t = await timed(s, "brief (known)", "comforge_context", {
          repository,
          initiative,
          known: briefDigests[i],
        });
        briefKnown.push(t.row(null));
      }
    // The first initiative's whole validation history, page by page.
    const evidence: Row[] = [];
    let cursor: string | undefined;
    do {
      const t = await timed(s, "evidence", "comforge_evidence", {
        repository,
        initiative: ids[0],
        section: "validations",
        pageSize: 10,
        ...(cursor ? { cursor } : {}),
      });
      evidence.push(t.row(null));
      cursor =
        ((t.r.structured as { page?: { next: string | null } }).page?.next ?? undefined) ||
        undefined;
    } while (cursor);
    const lists = [await list(10), await list(50)];
    await s.close();
    return {
      initiatives: count,
      validationsOnFirst: validations,
      listPageSize10: lists[0],
      listPageSize50: lists[1],
      fiveViaStatus: sum(viaStatus),
      fiveViaBrief: supportsBrief ? sum(viaBrief) : "unsupported",
      fiveViaBriefKnown: supportsBrief ? sum(briefKnown) : "unsupported",
      validationHistory: sum(evidence),
    };
  } finally {
    world.dispose();
  }
}

const result = {
  schema: "comforge-efficiency-scale/v1",
  label,
  tree: {
    cli: JSON.parse(await Bun.file(path.join(root, "packages/cli/package.json")).text()).version,
    mcp: JSON.parse(await Bun.file(path.join(root, "packages/mcp/package.json")).text()).version,
    knowledge: JSON.parse(await Bun.file(path.join(root, "packages/knowledge/package.json")).text())
      .version,
    supports: { brief: supportsBrief, knownDigest: supportsKnown },
  },
  method: {
    sizes: "exact characters of each tool result's text content (the default: the result JSON)",
    latency:
      "wall-clock milliseconds in-process on the measuring machine; not comparable across machines",
    retrieval: "lexical only; no embedding and no network",
    script: sha(await Bun.file(import.meta.path).text()),
    runtime: `bun ${Bun.version} ${process.platform}-${process.arch}`,
  },
  knowledge: await knowledgeAtScale(),
  initiatives: await initiativesAtScale(30, 25),
};
const text = `${JSON.stringify(result, null, 2)}\n`;
if (out) writeFileSync(out, text);
else process.stdout.write(text);
