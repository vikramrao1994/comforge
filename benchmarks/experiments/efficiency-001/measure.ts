/**
 * Cost: none — in-process MCP servers over a synthetic repository; no model, no network
 *
 * `bun benchmarks/experiments/efficiency-001/measure.ts --root DIR --label NAME --out FILE`
 *
 * Runs one fixed set of offline workloads against the comforge source tree at DIR and writes
 * what an agent would have to read: characters and bytes of every tool listing and tool result,
 * and the number of calls. The same script measures the frozen baseline tree and the candidate
 * tree, so every difference between the two outputs is a difference between the trees
 * (compare.ts). A workload step that needs a capability the tree lacks is recorded as
 * "unsupported", never substituted.
 *
 * Sizes are exact; `approxTokens` is ceil(chars / 4), an estimate: no tokenizer runs here, and
 * nothing in this file is provider telemetry. A scripted caller is not an agent: call counts
 * are the fewest calls that reach the stated end state by each tree's own documented route.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const root = path.resolve(arg("--root") ?? ".");
const label = arg("--label") ?? "tree";
const out = arg("--out");

const harness = await import(path.join(root, "packages/mcp/test/harness.ts"));
const contracts = await import(path.join(root, "packages/mcp/src/contracts.ts"));
const { connect, createWorld, principal } = harness;
const TOOLSET_NAMES: string[] = contracts.TOOLSET_NAMES ?? [];
const supportsBrief = Boolean(contracts.INPUTS.comforge_context.shape?.initiative);
const supportsKnown = Boolean(contracts.INPUTS.comforge_knowledge_get.shape?.known);

const size = (text: string) => ({
  chars: text.length,
  bytes: Buffer.byteLength(text),
  approxTokens: Math.ceil(text.length / 4),
});
type Call = {
  tool: string;
  purpose: string;
  isError: boolean;
  code: string | null;
  text: number;
  structured: number;
};
type Session = Awaited<ReturnType<typeof connect>>;

/** One tool call, with the sizes of both representations the MCP result carries. */
async function call(
  s: Session,
  log: Call[],
  tool: string,
  args: Record<string, unknown>,
  purpose: string,
) {
  const r = await s.call(tool, args);
  log.push({
    tool,
    purpose,
    isError: r.isError,
    code: r.isError ? String(r.body?.code ?? "invalid-input") : null,
    text: r.text.length,
    structured: r.structured ? JSON.stringify(r.structured).length : 0,
  });
  return r;
}
const total = (log: Call[]) => ({
  calls: log.length,
  refusals: log.filter((c) => c.isError).length,
  textChars: log.reduce((a, c) => a + c.text, 0),
  structuredChars: log.reduce((a, c) => a + c.structured, 0),
  // What a client that passes both representations to the model would add to context.
  bothChars: log.reduce((a, c) => a + c.text + c.structured, 0),
});

const TICKET = "DEMO-001";
const both = principal(["executor", "publisher"]);
const resultDoc = (head: string, contract: string, runner: string) => ({
  contract,
  issueType: "implementation",
  outcome: "completed",
  sourceRevision: head,
  execution: { runner, model: "test-model" },
  summary: "Implemented a.",
  sections: { changed_behavior: "a exists." },
  findings: [],
  changedArtifacts: [],
  evidence: [],
  validation: [{ gate: "unit", command: "sh check.sh", status: "PASS" }],
  limitations: [],
  nextSteps: [],
});
const knowledgeHost = (doc: () => Record<string, unknown>) => ({
  source: () => ({
    search: async () => ({ kind: "search", results: [], truncated: false }),
    get: async () => doc(),
    status: async () => ({ kind: "status", source: "index", documents: 1 }),
  }),
});

// --- 1. discovery --------------------------------------------------------------------------

async function discovery() {
  const world = createWorld();
  try {
    const rows: Record<string, unknown>[] = [];
    const sets: (string | null)[] = [null, ...TOOLSET_NAMES];
    for (const profiles of [["read-only"], ["read-only", "reviewer"], ["executor", "publisher"]])
      for (const compact of [false, true])
        for (const toolset of sets) {
          const s = await connect({
            repositories: [world.binding],
            host: world.host(),
            principal: principal(profiles),
            transport: "stdio",
            knowledge: knowledgeHost(() => ({})),
            ...(compact ? { compactDiscovery: true } : {}),
            ...(toolset ? { toolset } : {}),
          });
          const list = await s.client.listTools();
          const capabilities = await s.call("comforge_capabilities", {});
          rows.push({
            profiles: profiles.join("+"),
            compactDiscovery: compact,
            toolset,
            tools: list.tools.length,
            ...size(JSON.stringify(list)),
            // What the server tells the client at initialization, and its discovery call.
            instructionsChars: (s.client.getInstructions() ?? "").length,
            capabilitiesChars: capabilities.text.length,
          });
          await s.close();
        }
    return rows;
  } finally {
    world.dispose();
  }
}

// --- 2. resume a half-finished initiative (the handover shape) -----------------------------

/**
 * A second session finds an initiative whose checkout has one commit without the trailer and
 * one uncommitted file, and must reach a planned delivery. It does not know the repository's
 * trailer or completion literals. Baseline route: status, then each precondition is learned
 * from a refusal. Candidate route: one brief names all of them.
 */
async function resume(textContent: "full" | "summary") {
  const world = createWorld();
  try {
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
      textContent,
    });
    const setup: Call[] = [];
    const started = await call(
      s,
      setup,
      "comforge_start",
      { repository: "widgets", initiative: TICKET, issue: world.specIssue(TICKET) },
      "setup",
    );
    const checkout = (started.structured as { data: { checkout: string } }).data.checkout;
    world.commitFile(checkout, "a.txt", "a\n", "feat: a");
    world.sh(checkout, "sh", "-c", "echo b > b.txt");

    const log: Call[] = [];
    const args = { repository: "widgets", initiative: TICKET };
    const fixDirty = () =>
      world.sh(checkout, "sh", "-c", "git add b.txt && git commit -qm 'feat: b'");
    const fixTrailers = () =>
      world.sh(
        checkout,
        "sh",
        "-c",
        `git reset -q --soft $(git merge-base HEAD origin/main) && git commit -qm 'feat: a and b' -m 'Ticket: ${TICKET}'`,
      );
    const head = () => world.sh(checkout, "git", "rev-parse", "HEAD");
    const plan = (contract: string, runner: string) =>
      call(
        s,
        log,
        "comforge_deliver",
        { ...args, title: "feat: a", result: resultDoc(head(), contract, runner), execute: false },
        "plan the delivery",
      );

    let route: string;
    if (supportsBrief) {
      route = "brief";
      const b = await call(s, log, "comforge_context", args, "resume brief");
      const requires = (
        b.structured as { data: { requires: { completion: { contract: string; runner: string } } } }
      ).data.requires;
      fixDirty();
      fixTrailers();
      await call(s, log, "comforge_verify", args, "verify");
      await plan(requires.completion.contract, requires.completion.runner);
    } else {
      route = "status, then one refusal per precondition";
      await call(s, log, "comforge_status", args, "where is it");
      await call(s, log, "comforge_verify", args, "verify (refused: dirty)");
      fixDirty();
      await call(s, log, "comforge_verify", args, "verify (refused: trailer)");
      fixTrailers();
      await call(s, log, "comforge_verify", args, "verify");
      // The literals are not in any tool result: the first plan guesses and is refused.
      await plan("completion/v1", "agent");
      await plan("acme-completion/v1", "test-agent");
    }
    const last = log.at(-1) as Call;
    return {
      textContent,
      route,
      endState: last.isError ? `refused: ${last.code}` : "delivery planned",
      githubWrites: world.gh.writes().length,
      ...total(log),
      steps: log,
    };
  } finally {
    world.dispose();
  }
}

// --- 3. re-reading an unchanged initiative -------------------------------------------------

async function reread(validations: number) {
  const world = createWorld();
  try {
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    const setup: Call[] = [];
    const args = { repository: "widgets", initiative: TICKET };
    const started = await call(
      s,
      setup,
      "comforge_start",
      { ...args, issue: world.specIssue(TICKET) },
      "setup",
    );
    const checkout = (started.structured as { data: { checkout: string } }).data.checkout;
    for (let i = 0; i < validations; i++) {
      world.commitFile(checkout, `f${i}.txt`, `${i}\n`, `feat: ${i}\n\nTicket: ${TICKET}`);
      await call(s, setup, "comforge_verify", args, "setup");
    }
    const status: Call[] = [];
    for (let i = 0; i < 3; i++)
      await call(s, status, "comforge_status", args, `status read ${i + 1}`);
    const brief: Call[] = [];
    if (supportsBrief) {
      const first = await call(s, brief, "comforge_context", args, "brief read 1");
      const digest = (first.structured as { data: { digest: string } }).data.digest;
      for (let i = 1; i < 3; i++)
        await call(
          s,
          brief,
          "comforge_context",
          { ...args, known: digest },
          `brief read ${i + 1} (known)`,
        );
    }
    return {
      validations,
      threeStatusReads: { ...total(status), firstText: status[0]?.text ?? 0 },
      threeBriefReads: supportsBrief
        ? { ...total(brief), firstText: brief[0]?.text ?? 0, repeatText: brief[1]?.text ?? 0 }
        : "unsupported",
      // The brief is a summary with references, not the same information as status.
      equivalence: "brief omits history (counted in omitted); status keeps it",
    };
  } finally {
    world.dispose();
  }
}

// --- 4. re-reading an unchanged knowledge document -----------------------------------------

async function knowledgeReread(chars: number) {
  const world = createWorld();
  try {
    const doc = {
      kind: "get",
      status: "ok",
      freshness: { status: "current", indexedHead: "a".repeat(40) },
      document: {
        path: "docs/a.md",
        text: "lorem ipsum dolor ".repeat(Math.ceil(chars / 18)).slice(0, chars),
      },
    };
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge: knowledgeHost(() => doc),
    });
    const args = { repository: "widgets", path: "docs/a.md", mode: "full" };
    const plain: Call[] = [];
    const first = await call(s, plain, "comforge_knowledge_get", args, "read 1");
    await call(s, plain, "comforge_knowledge_get", args, "read 2");
    const known: Call[] = [];
    if (supportsKnown) {
      const digest = (first.structured as { data: { digest: string } }).data.digest;
      await call(s, known, "comforge_knowledge_get", args, "read 1");
      await call(s, known, "comforge_knowledge_get", { ...args, known: digest }, "read 2 (known)");
    }
    return {
      documentChars: chars,
      twoReads: total(plain),
      twoReadsWithKnown: supportsKnown ? total(known) : "unsupported",
    };
  } finally {
    world.dispose();
  }
}

// --- 5. representations of the same results ------------------------------------------------

/** A line-per-row encoding of a uniform array of flat objects (TOON-like), for measurement only. */
function tabular(rows: Record<string, unknown>[]): string | null {
  if (rows.length === 0) return null;
  const keys = Object.keys(rows[0] as object);
  const flat = rows.every(
    (r) =>
      Object.keys(r).join() === keys.join() &&
      Object.values(r).every((v) => v === null || typeof v !== "object"),
  );
  if (!flat) return null;
  return [
    `[${rows.length}]{${keys.join(",")}}:`,
    ...rows.map((r) => keys.map((k) => JSON.stringify(r[k])).join(",")),
  ].join("\n");
}
const stripNulls = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stripNulls)
    : v !== null && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v as object)
            .filter(([, x]) => x !== null)
            .map(([k, x]) => [k, stripNulls(x)]),
        )
      : v;

async function representations(initiatives: number) {
  const world = createWorld();
  try {
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    const setup: Call[] = [];
    for (let i = 1; i <= initiatives; i++) {
      const id = `DEMO-${String(i).padStart(3, "0")}`;
      const st = await call(
        s,
        setup,
        "comforge_start",
        { repository: "widgets", initiative: id, issue: world.specIssue(id) },
        "setup",
      );
      if (i <= 3) {
        const checkout = (st.structured as { data: { checkout: string } }).data.checkout;
        world.commitFile(checkout, "a.txt", "a\n", `feat: a\n\nTicket: ${id}`);
        await call(s, setup, "comforge_verify", { repository: "widgets", initiative: id }, "setup");
      }
    }
    const pages: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    let listCalls = 0;
    do {
      const r = await s.call("comforge_status", {
        repository: "widgets",
        pageSize: 50,
        ...(cursor ? { cursor } : {}),
      });
      listCalls++;
      const st = r.structured as {
        data: { initiatives: Record<string, unknown>[] };
        page?: { next: string | null };
      };
      pages.push(...st.data.initiatives);
      cursor = st.page?.next ?? undefined;
    } while (cursor);
    const one = (await s.call("comforge_status", { repository: "widgets", initiative: "DEMO-001" }))
      .structured as Record<string, unknown>;
    const caps = (await s.call("comforge_capabilities", {})).structured as Record<string, unknown>;
    const flatRows = pages.map((p) => ({
      initiative: p.initiative,
      stage: p.stage,
      branch: p.branch,
      validation: (p.lastValidation as { status?: string } | null)?.status ?? null,
      cleanedAt: p.cleanedAt,
    }));
    const forms = (value: unknown) => ({
      minified: size(JSON.stringify(value)),
      indented: size(JSON.stringify(value, null, 2)),
      nullsStripped: size(JSON.stringify(stripNulls(value))),
      // The default MCP result: the same JSON once as text and once as structured content.
      textPlusStructured: size(JSON.stringify(value) + JSON.stringify(value)),
    });
    const table = tabular(flatRows);
    return {
      initiatives,
      statusList: {
        calls: listCalls,
        rows: pages.length,
        ...forms({ initiatives: pages }),
        flattenedRowsMinified: size(JSON.stringify(flatRows)),
        flattenedRowsTabular: table ? size(table) : "not uniform",
        note: "the tabular form needs the nested lastValidation flattened first: a different contract, and no nested or optional field survives it",
      },
      statusOne: forms(one),
      capabilities: forms(caps),
      envelope: size(JSON.stringify({ ...one, summary: "", data: {} })),
    };
  } finally {
    world.dispose();
  }
}

/** One digest over a package's source files, so a measurement names the exact code it ran. */
function sourceDigest(dir: string): string {
  const h = createHash("sha256");
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else
        h.update(`${path.relative(dir, p)}\0`)
          .update(readFileSync(p))
          .update("\0");
    }
  };
  walk(dir);
  return h.digest("hex");
}

const result = {
  schema: "comforge-efficiency-measurement/v1",
  label,
  tree: {
    cli: JSON.parse(await Bun.file(path.join(root, "packages/cli/package.json")).text()).version,
    mcp: JSON.parse(await Bun.file(path.join(root, "packages/mcp/package.json")).text()).version,
    source: {
      "packages/cli/src": sourceDigest(path.join(root, "packages/cli/src")),
      "packages/mcp/src": sourceDigest(path.join(root, "packages/mcp/src")),
    },
    supports: { brief: supportsBrief, knownDigest: supportsKnown, toolsets: TOOLSET_NAMES },
    // The quickstarts a client may load as instructions: a fixed cost per call when it does.
    quickstartChars: {
      "packages/mcp/llms.txt": readFileSync(path.join(root, "packages/mcp/llms.txt"), "utf8")
        .length,
      "packages/cli/llms.txt": readFileSync(path.join(root, "packages/cli/llms.txt"), "utf8")
        .length,
    },
  },
  method: {
    sizes:
      "exact characters and UTF-8 bytes of the MCP tools/list result and of each tool result's text content and structured content, from the official SDK client over an in-memory transport",
    tokens: "approxTokens = ceil(chars / 4); an estimate, no tokenizer, not provider telemetry",
    world:
      "packages/mcp/test/harness.ts of the measured tree: a real Git repository and a synthetic GitHub in-process",
    script: createHash("sha256")
      .update(await Bun.file(import.meta.path).text())
      .digest("hex"),
  },
  discovery: await discovery(),
  resume: [await resume("full"), await resume("summary")],
  reread: [await reread(1), await reread(4)],
  knowledgeReread: [await knowledgeReread(2_000), await knowledgeReread(20_000)],
  representations: [await representations(3), await representations(40)],
};
const text = `${JSON.stringify(result, null, 2)}\n`;
if (out) writeFileSync(out, text);
else process.stdout.write(text);
