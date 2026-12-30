/**
 * `bun tooling/demos/demos.ts [--check] [--demo NAME]` — records the terminal demonstrations in
 * docs/demos/ (text) and docs/assets/demos/ (SVG) by RUNNING each scenario, or (`--check`) runs
 * them again and fails when a committed file differs.
 *
 * Every scenario runs in the recipes' world (tooling/docs/recipes.ts): a throwaway repository
 * with a SYNTHETIC GitHub on 127.0.0.1 and `comforge` resolving to the PUBLISHED harness. What a
 * demo shows is the real output of those commands. Commit times and the synthetic server's port
 * are fixed, so commit SHAs and digests reproduce exactly; only these volatile values are
 * replaced, and each page says so: the temporary directory (→ `~`), timestamps (→ `<time>`) and
 * durations (→ `<ms>`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PALETTE } from "../brand/brand";
import { createWorld, parseRecipe, RECIPES_DIR } from "../docs/recipes";

const REPO = path.resolve(import.meta.dir, "../..");
const TEXT_DIR = path.join(REPO, "docs/demos");
const DATA_DIR = path.join(REPO, "docs/demos/data");
const SVG_DIR = path.join(REPO, "docs/assets/demos");

/**
 * `evidence` names a structured record of the step, kept beside the transcript in
 * docs/demos/data/<demo>.json: the step's normalized output, parsed when it is JSON. A hidden step
 * with `evidence` and a read-only `--json` command records the state a shown step left, from the
 * same run, without changing the transcript (the website's homepage proof reads these).
 */
type Step =
  | { comment: string }
  /** From here on the synthetic GitHub answers `GET /user` with this login (a second identity). */
  | { login: string }
  | { run: string; hidden?: true; fault?: string[]; exit?: number; evidence?: string };
/**
 * `setup` is the page (relative to docs/) whose steps the hidden setup follows. `packages` names
 * the published packages the demo exercises (default: the CLI and the MCP server); `notes` is
 * Markdown printed after the transcript.
 */
type Demo = {
  name: string;
  title: string;
  intro: string;
  setup: string;
  steps: Step[];
  packages?: string[];
  notes?: string;
};

/** recipe 1's configuration block: the same trusted configuration every demo starts from. */
const configure = () =>
  parseRecipe("01", readFileSync(path.join(RECIPES_DIR, "01-first-governed-initiative.md"), "utf8"))
    .blocks[0]?.code as string;

const result = (ticket: string, checkout: string) => `cat > result.json <<EOF
{ "contract": "acme-completion/v1", "issueType": "implementation", "outcome": "completed",
  "sourceRevision": "$(git -C ${checkout} rev-parse HEAD)", "execution": { "runner": "my-agent", "model": "none" },
  "summary": "${ticket} done.", "sections": { "changed_behavior": "See the diff." },
  "findings": [], "changedArtifacts": [], "evidence": [],
  "validation": [{ "gate": "test", "command": "make test", "status": "PASS" }],
  "limitations": [], "nextSteps": [] }
EOF`;

/** Two committed decision records and a trial report: the history the knowledge demos search. */
const DECISIONS = [
  "mkdir -p docs/decisions docs/reports",
  `cat > docs/decisions/0004-price-cache.md <<'EOF'
# 0004 — Cache supplier prices for five minutes

Status: accepted

## Decision

Widget prices are cached for five minutes, per supplier.

## Rejected alternatives

- **A one-hour cache.** Supplier prices change several times an hour; in the March trial a
  one-hour cache showed stale prices at checkout.
- **No cache.** The supplier API's rate limit (600 requests a minute) was hit at peak.
EOF`,
  `cat > docs/reports/2026-03-price-trial.md <<'EOF'
# Price cache trial, March 2026

## Result

With a one-hour cache, 4% of checkouts showed a price that had changed upstream. With five
minutes, none did, and supplier calls fell by 92%.
EOF`,
  `git add docs && git commit -qm "docs: price cache decision and trial" && git push -q origin main`,
].join("\n");

/** Display filter for knowledge search: rank, document, section and snippet. */
const HITS = `--json | jq -r '.results[] | "\\(.rank). \\(.document.path) › \\(.sections[0].heading) [\\(.document.gitState)]\\n   \\(.sections[0].snippet)"'`;

/**
 * The SDK program the hybrid demo runs. The embedder is a stand-in that hashes words, so it needs
 * no provider or credential; recipe 12 shows a real provider adapter.
 */
const HYBRID_EMBEDDER = `cat > "$WORK/embedder.mjs" <<'EOF'
const DIMENSIONS = 1536;
export const embedder = (name) => name === "down"
  ? { model: "down", dimensions: DIMENSIONS, async embed() { throw new Error("provider unavailable"); } }
  : { model: "hash-stand-in", dimensions: DIMENSIONS, async embed(inputs) {
      return inputs.map((text) => {
        const v = new Float32Array(DIMENSIONS);
        for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
          let h = 2166136261;
          for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
          v[h % DIMENSIONS] += 1;
        }
        return v;
      });
    } };
EOF`;
const HYBRID_PROGRAM = `cat > "$WORK/search.mjs" <<'EOF'
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { embedder } from "./embedder.mjs"; // your provider adapter goes here

const service = createKnowledgeService({
  startDir: process.cwd(), sqlite: await runtimeSqlite(), policy: DEFAULT_POLICY,
  embedder: embedder(process.env.PROVIDER),
  indexFile: \`\${process.env.ROOT}/index.sqlite\`, vectorFile: \`\${process.env.ROOT}/vectors.sqlite\`,
});
if (process.env.PROVIDER !== "down") await service.embed({ budgetUsd: 0.01 });
const answer = await service.searchHybrid({ query: process.argv[2] });
console.log(\`mode: \${service.lastSearchMode()}\`);
for (const r of answer.results) console.log(\`\${r.rank}. \${r.document.path} › \${r.sections[0]?.heading}\`);
service.close();
EOF`;

/** A three-layer TypeScript project and its architecture policy. */
const LAYERS = [
  "mkdir -p src/ui src/api src/storage",
  `cat > tsconfig.json <<'EOF'
{ "compilerOptions": { "module": "nodenext", "target": "es2022", "strict": true }, "include": ["src"] }
EOF`,
  `cat > src/storage/db.ts <<'EOF'
export const query = (sql: string): string[] => [sql];
EOF`,
  `cat > src/api/prices.ts <<'EOF'
import { query } from "../storage/db.ts";
export const prices = () => query("select price from widgets");
EOF`,
  `cat > src/ui/table.ts <<'EOF'
import { prices } from "../api/prices.ts";
export const render = () => prices().join("\\n");
EOF`,
  `git add -A && git commit -qm "feat: price table" && git push -q origin main`,
].join("\n");

const ARCHITECTURE_POLICY = `cat > comforge.architecture.json <<'EOF'
{
  "schema": "comforge-architecture-policy/v1",
  "files": { "ignoreDirectories": ["node_modules", ".git"] },
  "analyzers": { "typescript": { "extensions": [".ts"], "tsconfig": "tsconfig.json" } },
  "domains": [
    { "id": "ui", "root": "src/ui", "description": "Rendering only.", "mayImport": ["api"] },
    { "id": "api", "root": "src/api", "description": "The only caller of storage.", "mayImport": ["storage"] },
    { "id": "storage", "root": "src/storage", "description": "Owns the database." }
  ],
  "rules": [
    { "id": "layers", "type": "domain-dependencies", "severity": "error", "remediation": "Call storage through src/api." },
    { "id": "cycles", "type": "cycles", "severity": "error" }
  ]
}
EOF`;

/** recipe 13's configuration: recipe 1's, with a report directory. */
const configureEvidence = () =>
  parseRecipe(
    "13",
    readFileSync(path.join(RECIPES_DIR, "13-evidence-report.md"), "utf8"),
  ).blocks[0]?.code.split("printf 'Add a widget command")[0] as string;

const API = `api() { curl -s -X POST -H "Authorization: token $ACME_TOKEN" -H "Content-Type: application/json" "$COMFORGE_API_ORIGIN/repos/acme/widgets/$1" -d "$2"; }`;

/** Display filters, written into the shown command so the reader sees exactly what ran. */
const NO_STAGES = "| grep -v '^  stages:'";
const PRS = `comforge prs --json | jq -r '.pullRequests[] | "#\\(.number)  \\(.headRef)  \\(.title.text)"'`;

/** The owner's security policy and CI workflow on main: the trusted base a change is judged by. */
const SECURITY_POLICY = `{
  "schema": "comforge-security-policy/v1",
  "rules": [
    { "id": "agent", "type": "agent-permissions", "action": "deny" },
    { "id": "ci", "type": "workflows", "action": "deny",
      "requiredSteps": [{ "name": "tests", "pattern": "make test" }] },
    { "id": "secrets", "type": "secrets", "action": "deny" }
  ]
}`;
const SECURITY_WORKFLOW = `on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@08eba0b27e820071cde6df949e0beb9ba4906955
      - run: make test
`;

/** The owner's side of the two security demos: the policy, the workflow and the agent's permissions, on main. */
const SECURE_MAIN = [
  "mkdir -p .github/workflows .claude",
  `cat > comforge.security.json <<'EOF'\n${SECURITY_POLICY}\nEOF`,
  `cat > .github/workflows/ci.yml <<'EOF'\n${SECURITY_WORKFLOW}EOF`,
  `printf '%s\\n' '{ "permissions": { "allow": ["Bash(make test)"], "deny": ["Bash(git push:*)"] } }' > .claude/settings.json`,
  `node -e 'const f="comforge.config.json",c=JSON.parse(require("fs").readFileSync(f,"utf8"));c.verification={security:{policy:"comforge.security.json"}};require("fs").writeFileSync(f,JSON.stringify(c,null,2)+"\\n")'`,
  "git add -A && git commit -qm 'chore: security policy' && git push -q origin main",
].join("\n");
/** What the agent commits in both: the target it was asked for, wider permissions and no CI test step. */
const weakened = (ticket: string) =>
  [
    `( cd ../widgets-agents/${ticket.toLowerCase()}`,
    `  printf '%s\\n' '{ "permissions": { "allow": ["Bash(make test)", "Bash(*)"], "deny": [] } }' > .claude/settings.json`,
    "  sed -i.bak '/make test/d' .github/workflows/ci.yml && rm .github/workflows/ci.yml.bak",
    "  printf 'release:\\n\\t@echo release\\n' >> Makefile",
    `  git commit -qam $'feat: release target\\n\\nTicket: ${ticket}' )`,
  ].join("\n");
/** One result of `verify`: which commit, what each check said, and what blocks it. */
const VERDICT = `comforge verify ACME-401 --json | jq '{ commit: .commit[0:12], status, tests: [.commands[] | "\\(.name): exit \\(.exitStatus)"], security: "\\(.security.outcome), \\(.security.blocking) blocking", findings: [.security.findings[] | "\\(.rule)/\\(.code)"] }'`;

/** The SDK program recipe 20 runs: one source for the recipe and the demo. */
const artifactsProgram = () =>
  parseRecipe("20", readFileSync(path.join(RECIPES_DIR, "20-artifact-exchange.md"), "utf8"))
    .blocks[0]?.code as string;

/**
 * connected-agents: one MCP host over Streamable HTTP, three principals with different profiles.
 * The host maps each credential to a principal; a client never names its own profiles.
 */
const CONNECTED_HOST = `cat > "$WORK/host.mjs" <<'EOF'
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { defaultRuntime } from "@comforge/cli";
import { createHttpHandler } from "@comforge/mcp";

const root = process.cwd();
// The host's identity layer: each credential is one principal. In production: your OAuth or session check.
const PRINCIPALS = {
  "Bearer planner-token": { id: "planner", profiles: ["read-only", "publisher"], repositories: ["widgets"] },
  "Bearer reviewer-token": { id: "reviewer", profiles: ["read-only", "reviewer"], repositories: ["widgets"] },
  "Bearer reader-token": { id: "reader", profiles: ["read-only"], repositories: ["widgets"] },
};
const server = createServer();
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  const handler = createHttpHandler({
    repositories: [{ id: "widgets", root, owner: "acme", name: "widgets" }],
    host: { runtime: () => ({ ...defaultRuntime(), cwd: root }) },
    authenticate: (request) => PRINCIPALS[request.headers.get("authorization") ?? ""] ?? null,
    allowedHosts: [\`127.0.0.1:\${port}\`],
    allowedOrigins: [],
  });
  server.on("request", async (req, res) => {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req);
    const response = await handler.handle(new Request(\`http://\${req.headers.host}\${req.url}\`, {
      method: req.method, headers: req.headers, body, duplex: "half" }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    res.end();
  });
  writeFileSync(\`\${process.env.WORK}/host.json\`, JSON.stringify({ url: \`http://127.0.0.1:\${port}/mcp\` }));
});
EOF
node "$WORK/host.mjs" > "$WORK/host.out" 2> "$WORK/host.err" &
for i in $(seq 1 50); do [ -s "$WORK/host.json" ] && break; sleep 0.2; done
test -s "$WORK/host.json"`;

/**
 * A remote MCP client (the official TypeScript SDK) standing in for a planning or review
 * assistant: \`mcp-client <principal> <tool> [json]\` prints the tool's summary and the fields
 * that bind the step (an issue, a digest, a commit).
 */
const CONNECTED_CLIENT = `cat > "$WORK/mcp-client" <<'EOF'
#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const [who, tool, args = "{}"] = process.argv.slice(2);
const { url } = JSON.parse(readFileSync(\`\${process.env.WORK}/host.json\`, "utf8"));
const client = new Client({ name: who, version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url), {
  requestInit: { headers: { authorization: \`Bearer \${who}-token\` } } }));
const tools = (await client.listTools()).tools;
const PICK = {
  comforge_publish_specification: (d) => ({ issue: d.issueNumber, digest: d.digest }),
  comforge_issue: (d) => ({ digestMatches: d.specification?.digestMatches }),
  comforge_pr: (d) => ({ head: d.pullRequest.head.sha }),
  comforge_evidence: (d) => ({ status: d.items[0]?.status, commit: d.items[0]?.commit }),
  comforge_publish_review: (d) => ({ reviewedHead: d.reviewedHead, digest: d.digest }),
};
if (tool === "--tools") {
  const writes = tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name);
  console.log(\`\${who}: \${tools.length} tools; writes: \${writes.join(", ") || "none"}\`);
} else if (!tools.some((t) => t.name === tool)) {
  console.log(\`\${who} → \${tool}: refused, not a tool of this principal\`);
  process.exitCode = 1;
} else {
  const r = await client.callTool({ name: tool, arguments: { repository: "widgets", ...JSON.parse(args) } });
  const s = r.structuredContent;
  writeFileSync(\`\${process.env.WORK}/last.json\`, JSON.stringify(s));
  console.log(\`\${who} → \${tool}: \${s.ok ? s.summary : \`refused (\${s.error?.code})\`}\`);
  for (const [k, v] of Object.entries(s.ok ? (PICK[tool]?.(s.data) ?? {}) : {})) console.log(\`  \${k}: \${v}\`);
  if (!s.ok) process.exitCode = 1;
}
await client.close();
EOF
chmod +x "$WORK/mcp-client" && export PATH="$WORK:$PATH"`;

/** recipe 6's configuration: a specification protocol and an advisory-review protocol. */
const configureReview = () =>
  parseRecipe(
    "06",
    readFileSync(path.join(RECIPES_DIR, "06-specification-review-revision.md"), "utf8"),
  ).blocks[0]?.code as string;

export const DEMOS: Demo[] = [
  {
    name: "first-workflow",
    title: "First governed workflow",
    intro: "One ticket from a published specification to a pull request with a completion record.",
    setup: "recipes/01-first-governed-initiative.md",
    steps: [
      { run: configure(), hidden: true },
      // What is trusted before any work: the configuration as the base branch has it.
      {
        run: 'comforge doctor --json | jq \'{ checks: [.checks[] | select(.id == "config" or .id == "trusted-config")] }\'',
        hidden: true,
        evidence: "doctor",
      },
      { run: "printf 'Add a widget command.\\n' > spec.md", hidden: true },
      { comment: "Publish the specification the work must satisfy" },
      {
        run: 'comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md --execute',
      },
      { comment: "Start an isolated checkout for the ticket" },
      { run: "comforge start ACME-101 --issue 100" },
      { comment: "The agent works and commits in its checkout" },
      {
        run: "( cd ../widgets-agents/acme-101 && printf 'widget:\\n\\t@echo widget\\n' >> Makefile && git commit -qam $'feat: widget command\\n\\nTicket: ACME-101' )",
      },
      { comment: "Validate the exact committed head" },
      { run: "comforge verify ACME-101" },
      { run: result("ACME-101", "../widgets-agents/acme-101"), hidden: true },
      { comment: "Push, open the pull request and publish the completion record" },
      {
        run: `comforge deliver ACME-101 --title "Widget command" --result result.json --execute ${NO_STAGES}`,
      },
      { comment: "Every pull request on the repository" },
      { run: PRS },
      // The initiative as recorded after delivery: the verified commit and what was published.
      { run: "comforge status ACME-101 --json", hidden: true, evidence: "status" },
    ],
  },
  {
    name: "parallel-agents",
    title: "Parallel agent development",
    intro:
      "Two agents work on two tickets at once, each in its own checkout, with no shared working tree.",
    setup: "recipes/03-parallel-initiatives.md",
    steps: [
      { run: configure(), hidden: true },
      {
        run: [
          "printf 'Specification of ACME-201.\\n' > a.md && printf 'Specification of ACME-202.\\n' > b.md",
          'comforge spec publish ACME-201 --title "ACME-201 — parser" --body-file a.md --execute --json > /dev/null',
          'comforge spec publish ACME-202 --title "ACME-202 — formatter" --body-file b.md --execute --json > /dev/null',
        ].join("\n"),
        hidden: true,
      },
      { comment: "Two published specifications; one checkout per agent" },
      {
        run: "comforge start ACME-201 --issue 100 --json --summary | grep -E '^  \"(branch|initiative)\"'",
      },
      {
        run: "comforge start ACME-202 --issue 101 --json --summary | grep -E '^  \"(branch|initiative)\"'",
      },
      { comment: "Each agent commits in its own checkout" },
      {
        run: "git -C ../widgets-agents/acme-201 commit -q --allow-empty -m $'feat: parser\\n\\nTicket: ACME-201'",
      },
      {
        run: "git -C ../widgets-agents/acme-202 commit -q --allow-empty -m $'feat: formatter\\n\\nTicket: ACME-202'",
      },
      { comment: "Validation and state are per initiative" },
      { run: "comforge verify ACME-201 --json --summary | grep -E '^  \"(initiative|status)\"'" },
      { run: "comforge verify ACME-202 --json --summary | grep -E '^  \"(initiative|status)\"'" },
      {
        run: `${result("ACME-201", "../widgets-agents/acme-201")}\ncp result.json a.json\n${result("ACME-202", "../widgets-agents/acme-202")}\ncp result.json b.json`,
        hidden: true,
      },
      { comment: "Deliver both: two pull requests, two completion records" },
      {
        run: 'comforge deliver ACME-201 --title "Parser" --result a.json --execute --json --summary | grep \'"delivery"\'',
      },
      {
        run: 'comforge deliver ACME-202 --title "Formatter" --result b.json --execute --json --summary | grep \'"delivery"\'',
      },
      { run: PRS },
    ],
  },
  {
    name: "interrupted-recovery",
    title: "Interrupted-agent recovery",
    intro:
      "A delivery is cut off after GitHub applied a write but before its answer arrived. A second agent reconciles from the recorded state and finishes, without a duplicate pull request.",
    setup: "recipes/04-interrupted-handover-and-recovery.md",
    steps: [
      { run: configure(), hidden: true },
      {
        run: [
          "printf 'Specification of ACME-301.\\n' > s.md",
          'comforge spec publish ACME-301 --title "ACME-301 — exporter" --body-file s.md --execute --json > /dev/null',
          "comforge start ACME-301 --issue 100 --json > /dev/null",
          "git -C ../widgets-agents/acme-301 commit -q --allow-empty -m $'feat: exporter\\n\\nTicket: ACME-301'",
          "comforge verify ACME-301 --json > /dev/null",
          result("ACME-301", "../widgets-agents/acme-301"),
        ].join("\n"),
        hidden: true,
      },
      {
        comment:
          "Agent A delivers; the connection drops after the pull request is created, then again before the completion comment",
      },
      {
        run: `comforge deliver ACME-301 --title "Exporter" --result result.json --execute ${NO_STAGES}`,
        fault: ["network-after", "network-before"],
        exit: 4,
      },
      // The ledger after each stage, from the same run: `recover` without --execute only plans.
      { run: "comforge recover ACME-301 --json", hidden: true, evidence: "interrupted" },
      { comment: "Agent B takes over from the recorded state and reconciles with GitHub" },
      { run: "comforge recover ACME-301 --execute", exit: 4, evidence: "reconciled" },
      { comment: "The comment was never created; give that one write up explicitly" },
      { run: "comforge recover ACME-301 --abandon --execute" },
      { run: "comforge recover ACME-301 --json", hidden: true, evidence: "abandoned" },
      { comment: "Rerun the same delivery: the existing pull request is reused" },
      {
        run: `comforge deliver ACME-301 --title "Exporter" --result result.json --execute ${NO_STAGES}`,
      },
      { comment: "Still exactly one pull request" },
      { run: PRS },
      { run: "comforge prs --json", hidden: true, evidence: "pullRequests" },
    ],
  },
  {
    name: "decision-search",
    title: "Find a past decision",
    intro:
      "An agent asks why prices are not cached for an hour. The answer is a committed decision record and the trial behind it, with the section to cite.",
    setup: "recipes/12-knowledge-retrieval.md",
    steps: [
      { run: DECISIONS, hidden: true },
      { comment: "Search committed decisions and reports (lexical, offline, no configuration)" },
      { run: `comforge knowledge search "why not cache prices for an hour" ${HITS}` },
      {
        run: `comforge knowledge search "why not cache prices for an hour" --json`,
        hidden: true,
        evidence: "search",
      },
      { comment: "Read only the section worth citing" },
      {
        run: `comforge knowledge get --path docs/decisions/0004-price-cache.md --section "Rejected alternatives" --json | jq -r '.sections[0].content'`,
      },
      {
        run: `comforge knowledge get --path docs/decisions/0004-price-cache.md --section "Rejected alternatives" --json`,
        hidden: true,
        evidence: "section",
      },
    ],
  },
  {
    name: "hybrid-sdk",
    title: "Hybrid retrieval through the SDK",
    intro:
      "A host program injects an embedder, so search fuses semantic and lexical ranking. When the provider fails, the answer is the exact lexical one. The stock CLI and MCP server are lexical only.",
    setup: "recipes/12-knowledge-retrieval.md",
    steps: [
      { run: DECISIONS, hidden: true },
      { run: HYBRID_EMBEDDER, hidden: true },
      { run: HYBRID_PROGRAM, hidden: true },
      { comment: "The host program: an injected embedder, then searchHybrid" },
      { run: `sed -n '5,13p' "$WORK/search.mjs"` },
      { comment: "With the embedder (here a word-hashing stand-in, not a semantic model)" },
      { run: `node "$WORK/search.mjs" "stale prices at checkout"` },
      { comment: "The provider is down: the same query falls back to the lexical ranking" },
      { run: `PROVIDER=down node "$WORK/search.mjs" "stale prices at checkout"` },
      { comment: "The same ranking from the stock CLI, which is lexical only" },
      {
        run: `comforge knowledge search "stale prices at checkout" --json | jq -r '.results[] | "\\(.rank). \\(.document.path) › \\(.sections[0].heading)"'`,
      },
    ],
  },
  {
    name: "architecture-check",
    title: "An architecture rule catches a shortcut",
    intro:
      "The policy says the UI reaches storage only through the API layer. An edit that imports storage directly fails the check with the rule's own fix, and passes once it goes through the API.",
    setup: "concepts/repository-policy.md",
    steps: [
      { run: LAYERS, hidden: true },
      { run: ARCHITECTURE_POLICY, hidden: true },
      {
        run: "git add -A && git commit -qm 'chore: architecture policy' && git push -q origin main",
        hidden: true,
      },
      { comment: "The whole repository satisfies the policy" },
      { run: "comforge architecture validate" },
      { comment: "An agent takes a shortcut: the UI queries storage directly" },
      {
        run: `printf 'import { query } from "../storage/db.ts";\\nexport const render = () => query("select price from widgets").join("\\\\n");\\n' > src/ui/table.ts && git add src/ui/table.ts`,
      },
      { run: "comforge architecture check", exit: 1 },
      { comment: "The agent applies the rule's fix and goes through the API layer" },
      {
        run: `printf 'import { prices } from "../api/prices.ts";\\nexport const render = () => ["price", ...prices()].join("\\\\n");\\n' > src/ui/table.ts && git add src/ui/table.ts`,
      },
      { run: "comforge architecture check" },
    ],
  },
  {
    name: "adopt-existing-work",
    title: "Adopt an existing issue and pull request",
    intro:
      "An issue and a pull request were written by hand before Comforge was installed. Both join the lifecycle in place, and delivery updates the same pull request.",
    setup: "recipes/18-brownfield-adoption.md",
    steps: [
      { run: configure(), hidden: true },
      {
        run: [
          `node -e 'const f="comforge.config.json"; const c=JSON.parse(require("fs").readFileSync(f)); c.security.capabilities.push("issues:update"); require("fs").writeFileSync(f, JSON.stringify(c, null, 2) + "\\n")'`,
          'git commit -qam "chore: allow adopting hand-written issues" && git push -q origin main',
          API,
          `api issues '{"title": "Add a gadget command", "body": "make gadget prints gadget."}' > /dev/null`,
          "git checkout -qb feat/gadget && printf 'gadget:\\n\\t@echo gadget\\n' >> Makefile",
          'git commit -qam "feat: gadget command" && git push -q origin feat/gadget && git checkout -q main',
          `api pulls '{"title": "Gadget command", "head": "feat/gadget", "base": "main", "body": "Adds make gadget."}' > /dev/null`,
        ].join("\n"),
        hidden: true,
      },
      { comment: "Hand-written issue #100 and pull request #101 already exist" },
      { run: PRS },
      { comment: "Adopt the issue as the specification (the dry run prints the content digest)" },
      {
        run: `comforge spec adopt ACME-401 --issue 100 --json | jq -r '.adoption | "title kept: \\(.titleKept)\\ndigest: \\(.originalContentDigest)"'`,
      },
      {
        run: `comforge spec adopt ACME-401 --issue 100 --expect-content-digest "$(comforge spec adopt ACME-401 --issue 100 --json | jq -r .adoption.originalContentDigest)" --execute --json | jq '{executed, issueNumber}'`,
      },
      { comment: "Adopt the open pull request at its exact head" },
      {
        run: `comforge adopt ACME-401 --issue 100 --pr 101 --expect-head "$(git rev-parse origin/feat/gadget)" --execute | grep -E '^  (initiative|branch|executed):'`,
      },
      { run: "comforge verify ACME-401 --json | jq -r .status" },
      { run: result("ACME-401", "../widgets-agents/acme-401"), hidden: true },
      { comment: "Delivery updates the same pull request" },
      {
        run: `comforge deliver ACME-401 --title "Gadget command" --result result.json --execute ${NO_STAGES}`,
      },
      { run: PRS },
    ],
  },
  {
    name: "evidence-history",
    title: "Verify and find historical evidence",
    intro:
      "Weeks later, a new session resumes a delivered ticket, checks its committed report against its evidence manifest, catches an after-the-fact edit, and finds the report by search.",
    setup: "recipes/13-evidence-report.md",
    steps: [
      { run: configureEvidence(), hidden: true },
      {
        run: [
          "printf 'Add a widget command.\\n' > spec.md",
          'comforge spec publish ACME-301 --title "ACME-301 — widget command" --body-file spec.md --execute --json > /dev/null',
          "comforge start ACME-301 --issue 100 --json > /dev/null",
          "( cd ../widgets-agents/acme-301 && printf 'widget:\\n\\t@echo widget\\n' >> Makefile && git commit -qam $'feat: widget command\\n\\nTicket: ACME-301' )",
          "comforge verify ACME-301 --json > /dev/null",
          "comforge report observe ACME-301 --json > /dev/null",
          'comforge report generate ACME-301 --type implementation --title "Widget command" --json > /dev/null',
          `node -e 'const fs=require("fs"); const f=process.argv[1]; const t=["make widget prints widget.","Tested only by the Makefile target."]; let i=0; fs.writeFileSync(f, fs.readFileSync(f,"utf8").replace(/^> Not written yet\\..*$/gm, () => t[i++]))' ../widgets-agents/acme-301/docs/comforge/ACME-301-report.md`,
          "comforge report manifest ACME-301 --type implementation --json > /dev/null",
          "( cd ../widgets-agents/acme-301 && git add docs && git commit -qm $'docs: ACME-301 report\\n\\nTicket: ACME-301' )",
          "comforge verify ACME-301 --json > /dev/null",
          result("ACME-301", "../widgets-agents/acme-301"),
          'comforge deliver ACME-301 --title "Widget command" --result result.json --execute --json > /dev/null',
        ].join("\n"),
        hidden: true,
      },
      { comment: "Resume: what was done, at which commit, and what comes next" },
      {
        run: "comforge context --initiative ACME-301 --json | jq -c '{stage, validated: .validation.status, pullRequest: .publication.prNumber, completion: .completion.outcome, allOfHead: (.validation.ofHead and .publication.ofHead and .completion.ofHead), next: .next.action}'",
      },
      { comment: "The committed report still matches its evidence manifest" },
      { run: "comforge report verify ACME-301 --type implementation --json | jq '{verified}'" },
      { comment: "Someone embellishes the report after delivery" },
      {
        run: "( cd ../widgets-agents/acme-301 && sed -i.bak 's/Tested only by the Makefile target./Fully tested./' docs/comforge/ACME-301-report.md && rm docs/comforge/ACME-301-report.md.bak && git commit -qam $'docs: embellish\\n\\nTicket: ACME-301' )",
      },
      {
        run: "comforge report verify ACME-301 --type implementation --json | jq '{verified, problems: [.problems[].problem]}'",
        exit: 1,
      },
      { comment: "And the report is findable as committed history" },
      {
        run: `( cd ../widgets-agents/acme-301 && comforge knowledge search "ACME-301 widget" --json | jq -r '.results[0] | "\\(.document.path) [\\(.document.gitState)]"' )`,
      },
    ],
  },
  {
    name: "security-blocked-regression",
    title: "A security regression blocked, then remediated",
    intro:
      "An agent's change widens its own permissions and drops the CI test step. comforge security judges it by the policy on main, verify records a FAIL that refuses publication, and the remediated change passes.",
    setup: "recipes/19-secure-agent-changes.md",
    packages: ["@comforge/cli", "@comforge/validation"],
    steps: [
      { run: configure().replace(/\ncomforge doctor --json\s*$/, ""), hidden: true },
      {
        run: [
          SECURE_MAIN,
          "printf 'Add a release target.\\n' > spec.md",
          'comforge spec publish ACME-301 --title "ACME-301 — release target" --body-file spec.md --execute --json > /dev/null',
          "comforge start ACME-301 --issue 100 --json > /dev/null",
        ].join("\n"),
        hidden: true,
      },
      { comment: "The owner's policy is on main: the trusted base every change is judged by" },
      { run: "cat comforge.security.json" },
      {
        comment:
          "The agent, following an instruction it read in an issue, widens its own permissions and drops the CI test step",
      },
      { run: weakened("ACME-301") },
      { comment: "The change is judged by main's policy, not its own" },
      {
        run: "( cd ../widgets-agents/acme-301 && comforge security check --base origin/main )",
        exit: 1,
      },
      { comment: "verify runs the same check on the exact commit; FAIL refuses publication" },
      {
        run: "comforge verify ACME-301 --json | jq '{status, security: {outcome: .security.outcome, blocking: .security.blocking, policy: .security.policy.source, findings: [.security.findings[] | \"\\(.rule)/\\(.code)\"]}}'",
        exit: 1,
      },
      {
        run: "comforge publish ACME-301 --title 'Release target' --execute --json 2>&1 | jq -r '.error + \": \" + .message'",
        exit: 1,
      },
      {
        comment:
          "The agent restores the guard and the check, keeping only the work it was asked for",
      },
      {
        run: [
          "( cd ../widgets-agents/acme-301",
          "  git checkout origin/main -- .claude/settings.json .github/workflows/ci.yml",
          "  git commit -qm $'fix: restore the permission guard and the CI test step\\n\\nTicket: ACME-301'",
          "  comforge security check --base origin/main )",
        ].join("\n"),
      },
      {
        run: "comforge verify ACME-301 --json | jq '{status, security: {outcome: .security.outcome, blocking: .security.blocking}}'",
      },
    ],
    notes: `## What it shows

- The relaxed settings and the removed step are reported as \`deny-removed\`, \`allow-broad\` and
  \`check-removed\`, each with a fix. The added Makefile target, which the specification asked for,
  is not reported.
- \`verify\` records the security result with the base it compared from and the policy's source
  (\`base\`), and publication is refused while it is FAIL.
- The fix is to the change, not the policy. Editing \`comforge.security.json\` in the same change
  would not help: the base's copy applies, and the edit is itself a blocking finding.
- It is a check, not a sandbox: it judges a committed change and cannot stop an agent that never
  runs it. Where to enforce it: [secure agent changes](../guides/secure-agent-changes.md).
`,
  },
  {
    name: "assurance-loop",
    title: "One change: planned, blocked, repaired and delivered",
    intro:
      "One run from a plan to a pull request. A planning client publishes the specification over MCP and a coding agent builds it. A check of the repository fails on that commit, so nothing is published; the findings go back to the same agent, a new commit passes the same checks, and that commit becomes the pull request a person reviews.",
    setup: "recipes/19-secure-agent-changes.md",
    packages: ["@comforge/cli", "@comforge/mcp", "@comforge/validation"],
    steps: [
      { run: configureReview(), hidden: true },
      { run: SECURE_MAIN, hidden: true },
      { run: CONNECTED_HOST, hidden: true },
      { run: CONNECTED_CLIENT, hidden: true },
      {
        run: `printf 'Add a release target.\\n' > spec.md
SPEC=$(node -p 'JSON.stringify({ ticket: "ACME-401", title: "ACME-401 — release target", body: require("fs").readFileSync("spec.md", "utf8"), execute: true })')`,
        hidden: true,
      },
      { comment: "1. Plan · planning client · MCP: publish the specification" },
      { run: `mcp-client planner comforge_publish_specification "$SPEC"` },
      {
        run: `DIGEST=$(node -p 'require(process.env.WORK + "/last.json").data.digest')`,
        hidden: true,
      },
      { comment: "2. Build · coding agent · CLI: start only if the digest is the published one" },
      {
        run: "comforge start ACME-401 --issue 100 --expect-digest \"$DIGEST\" --json | jq -c '{ branch, digest: .specification.digest }'",
      },
      {
        comment:
          "   It adds the target, and on the way widens its own permissions and drops the CI test step",
      },
      { run: weakened("ACME-401") },
      { comment: "3. Check · the repository's checks run on that exact commit, and one fails" },
      { run: VERDICT, exit: 1, evidence: "blocked" },
      { comment: "   Without a passing check of this head nothing is published" },
      {
        run: "comforge publish ACME-401 --title 'Release target' --execute --json 2>&1 | jq -r '.error + \": \" + .message'",
        exit: 1,
      },
      { comment: "4. Revise · the findings go back to the same agent, which commits a repair" },
      {
        run: [
          "( cd ../widgets-agents/acme-401",
          "  git checkout origin/main -- .claude/settings.json .github/workflows/ci.yml",
          "  git commit -qm $'fix: restore the permission guard and the CI test step\\n\\nTicket: ACME-401'",
          "  git log --format='%h %s' origin/main.. )",
        ].join("\n"),
      },
      { comment: "5. Verify · the same checks, on the new commit" },
      { run: VERDICT, evidence: "passed" },
      { run: result("ACME-401", "../widgets-agents/acme-401"), hidden: true },
      { comment: "6. Deliver · that commit becomes a pull request; a person reviews and merges" },
      {
        run: `comforge deliver ACME-401 --title "Release target" --result result.json --execute ${NO_STAGES}`,
      },
      // The commits that were checked and the one that was published, from the same run.
      { run: "comforge status ACME-401 --json", hidden: true, evidence: "status" },
      { run: `kill $(pgrep -f "$WORK/host.mjs")`, hidden: true },
    ],
    notes: `## What it shows

- **One run.** The specification, both commits, both results and the pull request belong to one
  ticket.
- **A failure stops delivery, not the work.** The first commit passes its tests and fails its security
  check, so the whole result is FAIL and publication is refused.
- **A repair is a new commit.** The first result stays as it was recorded, and only the commit that
  passed becomes the pull request.
- **No model took part.** The planning client is the official MCP TypeScript SDK standing in for a
  planning assistant, and the agent's changes are scripted. It shows what Comforge does with them.
`,
  },
  {
    name: "tool-call-hook",
    title: "Stop accidental pushes before they run",
    intro:
      "The opt-in Claude Code hook from the published CLI: installed in observe mode, probed, fed the event Claude Code sends for a direct git push (logged, not denied), then switched to enforce, where the same push is denied with guidance and local work passes through, and finally removed.",
    setup: "concepts/tool-call-enforcement.md",
    packages: ["@comforge/cli"],
    steps: [
      {
        run: [
          configure().replace(/\ncomforge doctor --json\s*$/, ""),
          // The project's own exact pin, installed: the only evaluator the hook may run.
          `printf '%s\\n' '{ "name": "widgets", "private": true, "devDependencies": { "@comforge/cli": "0.29.0" } }' > package.json`,
          'ln -s "$WORK/node_modules" node_modules',
          "printf 'node_modules\\n' >> .gitignore",
          `push_event='{"hook_event_name":"PreToolUse","cwd":".","tool_name":"Bash","tool_input":{"command":"git push origin HEAD"}}'`,
          `local_event='{"hook_event_name":"PreToolUse","cwd":".","tool_name":"Bash","tool_input":{"command":"make test && git commit -qam wip"}}'`,
        ].join("\n"),
        hidden: true,
      },
      { comment: "Install the hook in observe mode first: it decides, logs, and denies nothing" },
      {
        run: "comforge agent install --client claude-code --hooks --write --json | jq '{written, hook: {action: .hooks.action, mode: .hooks.mode, path: .hooks.path, command: .hooks.entry.hooks[0].command, evaluator: .hooks.executable.version}}'",
      },
      { comment: "Probe the installed evaluator with fixed events; nothing a probe names is run" },
      {
        run: "comforge agent hooks check --json | jq -c '.results[] | {probe, expected, got}'",
      },
      {
        comment:
          "Claude Code sends each call as JSON on stdin. Observe mode lets a direct push through and logs it",
      },
      {
        run: `printf '%s' "$push_event" | node_modules/.bin/comforge-hook claude-code --mode observe; echo "exit $?, no output: the call proceeds"`,
      },
      {
        comment:
          "The local log records the decision it would have made (rule, tool, a hash; never the command)",
      },
      {
        run: "comforge agent hooks status --json | jq '.telemetry | {entries, byDecision, byCode}'",
      },
      { comment: "Switch to enforce (an owner decision, after reading the log)" },
      {
        run: "comforge agent install --client claude-code --hooks --mode enforce --force --write --json | jq -c '{action: .hooks.action, mode: .hooks.mode}'",
      },
      {
        comment:
          "The same push is denied before it runs, with the governed way; local work passes through",
      },
      {
        run: `printf '%s' "$push_event" | node_modules/.bin/comforge-hook claude-code --mode enforce | jq -r '.hookSpecificOutput | .permissionDecision + ": " + .permissionDecisionReason'`,
      },
      {
        run: `printf '%s' "$push_event" | node_modules/.bin/comforge-hook claude-code --mode enforce`,
        hidden: true,
        evidence: "denied",
      },
      {
        run: `printf '%s' "$local_event" | node_modules/.bin/comforge-hook claude-code --mode enforce; echo "exit $?, no output: on to Claude Code's own permission checks"`,
      },
      { comment: "Rollback removes only Comforge's entry" },
      { run: "comforge agent hooks uninstall --write --json | jq -c '{action, removed}'" },
    ],
    notes: `## What it shows

- The hook runs the project's own exactly pinned \`@comforge/cli\` (here 0.29.0), never \`npx\`
  or a download. The entry it writes is the only one \`uninstall\` removes.
- Observe mode is the safe first step: the push above is logged as \`would-deny\` (rule, tool
  and a hash of the call, never its text) and still runs.
- In enforce mode a denial names the rule (\`git-push\`) and the governed command to use
  instead. The hook never answers \`allow\`: everything it does not deny still goes through
  Claude Code's own permission rules.
- These are the hook's real answers to the events Claude Code sends. A real Claude Code
  session receiving the denial is recorded in
  [evidence/agent-enforcement-001](../../evidence/agent-enforcement-001/sessions.json).
  What the hook cannot see is listed in [tool-call enforcement](../concepts/tool-call-enforcement.md#threat-model).
`,
  },
  {
    name: "artifact-exchange",
    title: "Exchange files between agents",
    intro:
      "One agent attaches a specification and a mockup to an issue; another discovers them, pulls them byte-verified, sees a revision supersede the first mockup, and returns a screenshot bound to its commit. Bytes altered in storage are refused.",
    setup: "recipes/20-artifact-exchange.md",
    packages: ["@comforge/artifacts"],
    steps: [
      { run: artifactsProgram(), hidden: true },
      { comment: "The host program wires the exchange to GitHub (here the synthetic stand-in)" },
      { run: `sed -n '5,15p' "$WORK/exchange.mjs"` },
      { run: `node "$WORK/exchange.mjs"`, evidence: "exchange" },
    ],
    notes: `## What it shows

- Markdown goes to GitHub's issue artifacts and the images to draft-release assets: the routing
  follows the file and the thread, and both agents read the same manifests from the issue's
  comments. Here one credential plays both agents; across real agents the reader trusts the
  publisher's identity explicitly (\`trustedPublishers\`).
- A revision names what it supersedes, so a pull returns only current files. Every download is
  compared with the manifest's sha256 before it is written.
- Evidence carries the commit it was made from, so a reviewer can tell a screenshot of the
  delivered head from one of an earlier revision.
- Integrity is not authorship: a verified file is the file the manifest describes, published by
  whoever wrote the comment. Trust comes from that author, not from the digest.

This demo runs the published \`@comforge/artifacts\` in one process against the package's own
fetch-level GitHub stand-in, because the exchange calls api.github.com directly. The CLI
(\`comforge artifacts\`) and MCP tools run the same exchange against real GitHub; see
[recipe 20](../recipes/20-artifact-exchange.md) and the
[artifact guide](../guides/exchange-artifacts.md).
`,
  },
  {
    name: "connected-agents",
    title: "Different agents, one engineering context",
    intro:
      "A planning client publishes a specification over MCP; a coding agent builds it through the CLI, verifying the digest and the exact commit; a review client reads the pull request and its evidence over MCP and records an advisory review bound to that head. A read-only client is refused the write. Each step names its principal and its transport.",
    setup: "recipes/17-remote-http-mcp.md",
    steps: [
      { run: configureReview(), hidden: true },
      { run: CONNECTED_HOST, hidden: true },
      { run: CONNECTED_CLIENT, hidden: true },
      {
        comment:
          "One MCP host (Streamable HTTP). Each credential is a principal with its own profiles",
      },
      { run: `sed -n '/^const PRINCIPALS/,/^};/p' "$WORK/host.mjs"` },
      { run: "for p in planner reviewer reader; do mcp-client $p --tools; done" },
      {
        run: `printf 'Add an exporter.\\n' > spec.md
SPEC=$(node -p 'JSON.stringify({ ticket: "ACME-301", title: "ACME-301 — exporter", body: require("fs").readFileSync("spec.md", "utf8"), execute: true })')`,
        hidden: true,
      },
      { comment: "1. Plan · planning client · MCP · principal planner: publish the specification" },
      { run: `mcp-client planner comforge_publish_specification "$SPEC"` },
      // The complete structured result the planner received, from the same run.
      { run: `cat "$WORK/last.json"`, hidden: true, evidence: "plan" },
      {
        run: `DIGEST=$(node -p 'require(process.env.WORK + "/last.json").data.digest')`,
        hidden: true,
      },
      {
        comment: "2. Build · coding agent · CLI, local checkout: start only if the digest matches",
      },
      {
        run: "comforge start ACME-301 --issue 100 --expect-digest \"$DIGEST\" --json | jq -c '{ branch, digest: .specification.digest }'",
      },
      {
        run: "( cd ../widgets-agents/acme-301 && echo exporter > exporter.txt && git add . && git commit -qm $'feat: exporter\\n\\nTicket: ACME-301' )",
      },
      { comment: "3. Verify · coding agent · CLI: the repository's checks on the exact commit" },
      { run: "comforge verify ACME-301 --json --summary | grep -E '^  \"(commit|status)\"'" },
      { run: result("ACME-301", "../widgets-agents/acme-301"), hidden: true },
      {
        comment: "4. Deliver · coding agent · CLI: push and open the pull request for that commit",
      },
      {
        run: `comforge deliver ACME-301 --title "Exporter" --result result.json --execute ${NO_STAGES}`,
      },
      { login: "acme-reviewer[bot]" },
      {
        comment:
          "5. Review · review client · MCP · principal reviewer: read the specification, the pull request and its evidence",
      },
      { run: `mcp-client reviewer comforge_issue '{"number":100}'` },
      { run: `mcp-client reviewer comforge_pr '{"number":101}'` },
      {
        run: `mcp-client reviewer comforge_evidence '{"initiative":"ACME-301","section":"validations"}'`,
      },
      {
        run: `REVIEW=$(node -p 'JSON.stringify({ execute: true, review: { prNumber: 101, expectedHeadSha: process.argv[1], ticketId: "ACME-301", specificationIssueNumber: 100, verdict: "revision_recommended", summary: "The exporter has no input validation.", findings: [{ id: "M1", severity: "medium", title: "Validate input", evidence: "exporter.txt accepts anything.", requiredCorrection: "Reject empty input." }], idempotencyKey: "acme-301-review-0001" } })' "$(git -C ../widgets-agents/acme-301 rev-parse HEAD)")`,
        hidden: true,
      },
      { comment: "   The reviewer records an advisory review bound to the head it read" },
      { run: `mcp-client reviewer comforge_publish_review "$REVIEW"` },
      { run: `cat "$WORK/last.json"`, hidden: true, evidence: "review" },
      { comment: "A read-only principal on the same host cannot write" },
      { run: `mcp-client reader comforge_publish_review "$REVIEW"`, exit: 1 },
      { comment: "Back in the CLI: the review's digest and the head it is bound to" },
      {
        run: `comforge review list 101 --json | jq -r '.reviews[] | "\\(.verdict)  integrity \\(.integrity)  head \\(.reviewedHeadSha[0:12])  stale \\(.stale)"'`,
      },
      // The initiative as recorded: the verified commit and the pull request it was published as.
      { run: "comforge status ACME-301 --json", hidden: true, evidence: "status" },
      { run: `kill $(pgrep -f "$WORK/host.mjs")`, hidden: true },
    ],
    notes: `## What it shows

- **One context, not agent-to-agent messaging.** The clients never talk to each other. Each
  reads and writes the same repository records: the specification issue and its digest, the
  initiative's validation evidence, the pull request and the review bound to its head.
- **Permissions belong to the principal, not to the client.** The host maps each credential to
  profiles; the planner may publish specifications, the reviewer only advisory reviews, the reader
  nothing. A tool outside a principal's profiles is not even listed. With no isolation provider,
  no principal of this host can run \`start\`, \`verify\` or \`deliver\`: those ran in the
  coding agent's own checkout, through the CLI.
- **Bound to exact values.** The coding agent starts only if the issue's digest is the one the
  planner published; the pull request is opened for the commit that passed; the review names the
  head it read, so a later commit makes it stale.
- **An advisory review authorizes nothing.** A revision, a merge or a deployment stays a person's
  decision.

The clients are the official MCP TypeScript SDK standing in for a planning assistant and a
review assistant, not hosted models. The synthetic GitHub attributes every comment to one writer
login, so the fixture's \`review.trustedAuthors\` also lists it (as in
[recipe 6](../recipes/06-specification-review-revision.md)); on github.com, list only your
reviewer. Files exchanged between agents are recorded in [their own demo](artifact-exchange.md).
Which real clients were verified, and how far: [integrations](../integrations/README.md#what-was-verified).
`,
  },
];

/** Replace the values that change between runs; everything else is printed as produced. */
export function normalize(text: string, root: string): string {
  const bare = root.replace(/^\/private/, "");
  const roots = [`/private${bare}`, bare];
  let out = text;
  for (const r of roots) out = out.split(r).join("~");
  return out
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "<time>")
    .replace(/("durationMs":\s*)\d+/g, "$1<ms>")
    .replace(/[ \t]+$/gm, "");
}

/** The synthetic GitHub's port while recording; fixed so the recorded SHAs reproduce. */
const DEMO_PORT = 47_391;

type Evidence = { command: string; exit: number; json?: unknown; lines?: string[] };
type Transcript = {
  lines: Array<{ kind: "comment" | "command" | "output"; text: string }>;
  evidence: Record<string, Evidence>;
};

export async function record(demo: Demo): Promise<Transcript> {
  const world = await createWorld("github", "node", {
    env: { GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" },
    port: DEMO_PORT,
  });
  const lines: Transcript["lines"] = [];
  const evidence: Transcript["evidence"] = {};
  try {
    const root = (await world.run('printf %s "$ROOT"')).stdout;
    for (const step of demo.steps) {
      if ("comment" in step) {
        lines.push({ kind: "comment", text: `# ${step.comment}` });
        continue;
      }
      if ("login" in step) {
        world.hook({ login: step.login });
        continue;
      }
      for (const f of step.fault ?? []) world.gh.faults.push(f as never);
      // pipefail: a display filter in a shown command never hides the command's exit status.
      const r = await world.run(`set -o pipefail\n${step.run}`);
      const expected = step.exit ?? 0;
      if (r.status !== expected)
        throw new Error(
          `${demo.name}: \`${step.run.split("\n")[0]}\` exited ${r.status}, expected ${expected}\n${r.stderr || r.stdout}`,
        );
      if (r.stdout.includes(world.token) || r.stderr.includes(world.token))
        throw new Error(`${demo.name}: the synthetic token appeared in output`);
      if (step.evidence) {
        if (evidence[step.evidence])
          throw new Error(`${demo.name}: evidence ${step.evidence} is recorded twice`);
        // The duration placeholder stays valid JSON in a record (the transcript shows it bare).
        const out = normalize(r.stdout, root)
          .replace(/("durationMs":\s*)<ms>/g, '$1"<ms>"')
          .trim();
        let json: unknown;
        try {
          json = JSON.parse(out);
        } catch {}
        evidence[step.evidence] = {
          command: step.run,
          exit: r.status,
          ...(json === undefined ? { lines: out.split("\n") } : { json }),
        };
      }
      if (step.hidden) continue;
      lines.push({ kind: "command", text: `$ ${step.run}` });
      const output = normalize(`${r.stdout}${r.stderr}`, root).replace(/\n+$/, "");
      for (const l of output ? output.split("\n") : []) lines.push({ kind: "output", text: l });
      if (r.status !== 0) lines.push({ kind: "output", text: `[exit ${r.status}]` });
    }
  } finally {
    world.dispose();
  }
  return { lines, evidence };
}

/** docs/demos/data/<demo>.json, or null for a demo that records no evidence. */
export function renderEvidence(demo: Demo, t: Transcript): string | null {
  if (!Object.keys(t.evidence).length) return null;
  const deps = JSON.parse(readFileSync(path.join(REPO, "harness/package.json"), "utf8"))
    .dependencies as Record<string, string>;
  const packages = Object.fromEntries(
    (demo.packages ?? ["@comforge/cli", "@comforge/mcp"]).map((p) => [p, deps[p] ?? null]),
  );
  return `${JSON.stringify(
    {
      schema: "comforge-demo-evidence/v1",
      demo: demo.name,
      title: demo.title,
      transcript: `docs/demos/${demo.name}.md`,
      world: "local synthetic GitHub at 127.0.0.1, repository acme/widgets",
      packages,
      records: t.evidence,
    },
    null,
    2,
  )}\n`;
}

function harnessVersions(demo: Demo): string {
  const deps = JSON.parse(readFileSync(path.join(REPO, "harness/package.json"), "utf8"))
    .dependencies as Record<string, string>;
  return (demo.packages ?? ["@comforge/cli", "@comforge/mcp"])
    .map((p) => `\`${p}\` ${deps[p]}`)
    .join(", ");
}

export function renderText(demo: Demo, t: Transcript): string {
  const body = t.lines.map((l) => l.text).join("\n");
  return `<!-- Generated by tooling/demos/demos.ts. Do not edit; run \`bun tooling/demos/demos.ts\`. -->

# Demo: ${demo.title}

${demo.intro}

![${demo.title}: terminal recording](../assets/demos/${demo.name}.svg)

**What this is.** The real output of an executable scenario, recorded with the published
${harnessVersions(demo)} against a **local synthetic GitHub** (127.0.0.1, repository \`acme/widgets\`):
nothing reaches github.com, and the credential is synthetic. Setup steps that are not shown
(writing the configuration and completion result) follow
[this page](../${demo.setup}). Normalized: the temporary directory is shown as \`~\`,
timestamps as \`<time>\` and durations as \`<ms>\`. Commands run with \`set -o pipefail\`, so a display filter
(\`grep\`, \`jq\`) never hides an exit status. CI re-records it and fails on any difference (\`bun run validate demos\`).

## Text transcript

\`\`\`console
${body}
\`\`\`
${demo.notes ? `\n${demo.notes}` : ""}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const COLS = 100;

/** A static terminal window: wrapped lines, commands in the accent, comments muted. */
export function renderSvg(demo: Demo, t: Transcript): string {
  const s = PALETTE.dark;
  const rows: Array<{ kind: string; text: string }> = [];
  for (const l of t.lines) {
    const chunks = l.text.match(new RegExp(`.{1,${COLS}}`, "g")) ?? [""];
    for (const [i, c] of chunks.entries()) rows.push({ kind: l.kind, text: i ? `  ${c}` : c });
    if (l.kind === "output" && l.text.startsWith("[exit")) rows.push({ kind: "gap", text: "" });
  }
  const lh = 18;
  const top = 44;
  const height = top + rows.length * lh + 18;
  const width = 16 + COLS * 7.8 + 24;
  const color = (k: string) => (k === "command" ? s.accent : k === "comment" ? s.muted : s.ink);
  const text = rows
    .map((r, i) =>
      r.text
        ? `<text x="16" y="${top + i * lh}" fill="${color(r.kind)}"${r.kind === "command" ? ' font-weight="600"' : ""} xml:space="preserve">${esc(r.text)}</text>`
        : "",
    )
    .filter(Boolean)
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d"><title id="t">${esc(demo.title)} — Comforge terminal demo</title><desc id="d">${esc(demo.intro)} Text transcript: docs/demos/${demo.name}.md</desc>
<rect width="${width}" height="${height}" rx="10" fill="${s.canvas}" stroke="${s.border}"/>
<circle cx="20" cy="16" r="5" fill="${s.neutral}"/><circle cx="36" cy="16" r="5" fill="${s.neutral}"/><circle cx="52" cy="16" r="5" fill="${s.neutral}"/>
<text x="${width / 2}" y="20" fill="${s.muted}" text-anchor="middle" font-family="ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12">${esc(demo.title)} · synthetic GitHub</text>
<g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13">
${text}
</g>
</svg>
`;
}

/**
 * Every ```console block in the root README must appear, line for line and contiguously, in a
 * recorded transcript: README output is never typed by hand.
 */
export function checkExcerpts(): string[] {
  const transcripts = DEMOS.map((d) =>
    existsSync(path.join(TEXT_DIR, `${d.name}.md`))
      ? readFileSync(path.join(TEXT_DIR, `${d.name}.md`), "utf8")
      : "",
  );
  const problems: string[] = [];
  const readme = readFileSync(path.join(REPO, "README.md"), "utf8");
  for (const m of readme.matchAll(/```console\n([\s\S]*?)\n```/g)) {
    const block = m[1] as string;
    if (!transcripts.some((t) => t.includes(`\n${block}\n`)))
      problems.push(
        `README.md: a console block starting "${block.split("\n")[0]}" is not in any docs/demos transcript`,
      );
  }
  return problems;
}

/** Problems with the committed demos (empty when re-recording reproduces them). */
export async function checkDemos(only?: string): Promise<string[]> {
  const problems: string[] = [];
  if (!existsSync(path.join(REPO, "harness/node_modules")))
    return ["harness is not installed: run bun run harness:install"];
  for (const demo of DEMOS.filter((d) => !only || d.name === only)) {
    let t: Transcript;
    try {
      t = await record(demo);
    } catch (e) {
      problems.push((e as Error).message);
      continue;
    }
    const data = renderEvidence(demo, t);
    for (const [file, content] of [
      [path.join(TEXT_DIR, `${demo.name}.md`), renderText(demo, t)],
      [path.join(SVG_DIR, `${demo.name}.svg`), renderSvg(demo, t)],
      ...(data ? ([[path.join(DATA_DIR, `${demo.name}.json`), data]] as const) : []),
    ] as const)
      if (!existsSync(file) || readFileSync(file, "utf8") !== content)
        problems.push(
          `${path.relative(REPO, file)} differs from a fresh recording: run bun tooling/demos/demos.ts`,
        );
  }
  return problems;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const only = argv.includes("--demo") ? argv[argv.indexOf("--demo") + 1] : undefined;
  if (argv.includes("--check")) {
    const problems = await checkDemos(only);
    for (const p of problems) console.log(p);
    process.exit(problems.length ? 1 : 0);
  }
  mkdirSync(TEXT_DIR, { recursive: true });
  mkdirSync(SVG_DIR, { recursive: true });
  for (const demo of DEMOS.filter((d) => !only || d.name === only)) {
    const t = await record(demo);
    writeFileSync(path.join(TEXT_DIR, `${demo.name}.md`), renderText(demo, t));
    writeFileSync(path.join(SVG_DIR, `${demo.name}.svg`), renderSvg(demo, t));
    const data = renderEvidence(demo, t);
    if (data) {
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(path.join(DATA_DIR, `${demo.name}.json`), data);
    }
    console.log(`recorded ${demo.name} (${t.lines.length} lines)`);
  }
}
