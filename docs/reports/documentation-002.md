# Documentation 002 — product documentation and benchmark-backed launch

The documentation revamp after the guided benchmark: the README as a product landing page, the
guided-integration campaign published with its method and limits, every component figure traced
to its source, the adoption path verified in a fresh repository, and the recipes indexed by task.
No product functionality changed, no model ran, and nothing was published to npm.

## A — Audit (baseline `387a646`, recorded before editing)

Inventory: 99 documentation files (67 under `docs/`, the root README and `llms.txt`, six package
READMEs and `llms.txt` files, 18 skills), 8,270 lines of Markdown outside the skills. The structure
(getting started, recipes, concepts, reference, benchmarks, security, troubleshooting,
contributing) was sound and is kept; nothing is moved, so no link breaks.

| Finding | Evidence | Decision |
|---|---|---|
| The harness the recipes and demos run on was two releases behind | `harness/` pinned cli 0.9.0 and mcp 0.7.1; npm and the release baseline are at 0.11.0 and 0.9.0 | Adopt 0.11.0 and 0.9.0 in `harness/`, re-run every recipe and re-record the demos |
| 32 "unreleased" labels on shipped features | `--agent`, `--toolset`, `--offline`, `context --initiative`, `knowledge get --known`, `agent install`, intent routing, MCP guidance; the cli and mcp sources equal their release commits | Remove them. The historical e2e diagnosis keeps its wording and notes the release that shipped each fix |
| The README's benchmark section showed only older releases and the synthetic negative result | cli 0.9.0 and mcp 0.7.1 figures; no live campaign on a real repository | Lead with the guided campaign's generated headline, the counterexamples and a link to the method. Keep the negative result in the evidence table |
| No public evidence for the guided campaign | The results lived only in the reference consumer's private repository | Publish per-run numbers (no text) in `evidence/benchmarks/guided-integration-001/`, generate every table from them, and check them in CI |
| The private report's citation and trap statements were wrong | It said 278 of 288 citations and "no trap was entered". The assessments give 278 of 285 (two answers cited fewer than 8) and 12 superseded claims noted (8 vanilla, 3 passive, 1 guided) | Publish the corrected values here. The consumer's report is corrected in its own pull request |
| A planning figure had no source | "90.4% fewer serialized characters for live conditional retrieval": no committed evidence in either repository | Not published, and stated as such on the benchmarks page |
| A rounded headline differed from the exact data | Elapsed time "27.8%": the exact values are −27.6% (harness wall clock) and −27.9% (client-reported); the guided cost is $15.88, not $15.89 | Compute from unrounded per-run values only |
| The quickstart omitted a hard requirement | In a fresh repository, `comforge-mcp` refused to start until the configuration was on the fetched base branch | Make "commit and push the configuration" a numbered step and say why |
| Recipes covered governance, but not the agent-setup and benchmark tasks | The requested twelve tasks mapped onto existing recipes except tool sets plus `known` digests, and the public benchmark fixture | Add recipes 15 and 16; index all recipes by task; no duplicate recipe |
| Diagrams were static images or ASCII | `architecture.svg`, `lifecycle.svg` and an ASCII package graph | Add Mermaid diagrams for the system, knowledge investigation, the governed lifecycle and the adoption layers. Keep the SVGs for the demos |
| Package READMEs did not say where each package fits | Each described itself only | One orientation paragraph per package, with absolute links for npm. Each has a `bump: none` intent |

### Component figures: source check

| Figure | Source | Status |
|---|---|---|
| −96.8% characters, repeated `known` reads | [efficiency-001](../benchmarks/efficiency-001.md#results), `evidence/benchmarks/efficiency-001/scale-comparison.json` | verified |
| −55.4% characters, documented CLI session start | efficiency-001, `cli-comparison.json` | verified |
| "about 60% smaller" MCP catalog | efficiency-001 discovery table | **replaced** by the per-tool-set rows: −62.1% (knowledge), −62.8% (execution), −0.9% (investigation), +4.1% without a set |
| Intent holdout 55% → 83.3% | [agent-integration-001](../benchmarks/agent-integration-001.md): 33/60 → 50/60 | verified |
| History recall 38.9% → 88.9% | agent-integration-001: 7/18 → 16/18 | verified |
| Consumer infrastructure 38,322 → 28,649 lines (−25.2%) | the reference consumer's adoption report and inventory (private) | verified there; labelled as its audited tooling, tests, configuration and records, not setup lines |
| 90.4% live conditional retrieval | none found | **not published** |

### Requested recipe tasks → recipes

| Task | Recipe |
|---|---|
| 1 historical investigation, rejected alternatives, sections | 12 |
| 2 resume and handover; history versus live state | 4 |
| 3 review a pull request against its specification and head | 6 |
| 4 governed implementation and delivery | 1, 5 |
| 5 recover an interrupted operation | 4 |
| 6 knowledge index: lexical, injected hybrid, freshness, fallback | 12 |
| 7 read-only MCP, tool sets, skills, native fallback | 2, **15** |
| 8 compact and conditional reads, digests, when to reread | **15** |
| 9 custom multi-repository host, identity, authorization | 7 |
| 10 consumer integrity, readback, rollback | 14 |
| 11 programmatic TypeScript integration with your adapters | 7, 8 |
| 12 the public benchmark fixture offline | **16** |

## B–E — What changed

- **README**: the product landing page. It covers:
  - the guided headline (generated, and checked against the evidence);
  - why Comforge exists, with the four pillars Remember, Coordinate, Govern and Verify, and
    context efficiency as a cross-cutting concern;
  - who it is for, and what it is not;
  - a quickstart verified in a fresh repository, and a governed change;
  - a Mermaid system diagram, the packages and the trust boundaries;
  - recipes by task, and an evidence table with a unit and scope for each figure.
- **Benchmarks**:
  - [`guided-integration-001.md`](../benchmarks/guided-integration-001.md) gives the method, all
    three configurations, the per-task quality and resources, the counterexamples, every stopped
    campaign, the limitations and an offline reproduction path.
  - [`tooling/benchmarks/guided.ts`](../../tooling/benchmarks/guided.ts) renders the tables
    and checks the README headline (part of `bun run validate benchmarks`).
  - The [landing page](../benchmarks/README.md) leads with a table of every campaign and
    component, with units and sources.
- **Adoption**: the [CLI quickstart](../getting-started/quickstart-cli.md) is split into a
  required part and three optional ones. It adds the measured setup
  ([`evidence/documentation-002/quickstart.json`](../../evidence/documentation-002/quickstart.json)),
  pins, upgrade and rollback, offline use and credential custody.
- **Recipes 15 and 16**, executed in CI. The [recipes index](../recipes/README.md) is now by task.
- **Architecture**: four Mermaid diagrams. The [overview](../getting-started/overview.md) states
  how Comforge relates to search, code graphs, compression and orchestration, as scope and not
  as a measured comparison.
- **Packages and agents**: an orientation paragraph in each of the six package READMEs; the root
  and package `llms.txt` match the released contracts.
- **Harness**: cli 0.11.0 and mcp 0.9.0; recipe 14's lock record re-read for those two versions
  (integrity, files and provenance all passed); the three demos re-recorded with unchanged
  output.

## Revision 7 — positioning and onboarding polish

The owner reviewed `d636c9b`. No rewrite and no new benchmark runs were requested.

- **M1, remote HTTP MCP as a product surface.** The README now has "four ways to integrate": CLI,
  MCP stdio, remote MCP over Streamable HTTP, and the TypeScript SDK. It includes a Mermaid
  diagram of the four sharing one set of services across several repositories, and the host's
  responsibilities: authentication, credential custody, isolation, TLS.
  [Recipe 17](../recipes/17-remote-http-mcp.md) runs `createHttpHandler` behind a real HTTP
  listener in CI, with:
  - two principals with different profiles and allowlists;
  - a checkout-backed repository and a checkout-free one;
  - a remote SDK client;
  - an anonymous request refused with 401.

  The reference consumer is described only by verified, sanitized facts. Nothing new was
  implemented.
- **Finding while testing M1:** checkout-free evidence reads ignore `repository.apiOrigin` and
  always call `api.github.com`. Checkout-backed reads use it. It is recorded as a known
  limitation, with the host's `remote.fetchImpl` as the workaround. The code is not changed:
  this revision adds no functionality. During the first attempt, one read carrying the
  recipe's synthetic token reached github.com and was refused with 401. The recipe now routes
  through `fetchImpl`. To let checkout-free hosts verify their configuration bytes, the recipe
  fixture now serves file contents at any revision from its local remote.
- **M2, two quickstart paths**, verified in fresh repositories
  ([`quickstart.json`](../../evidence/documentation-002/quickstart.json), `readOnlyPath`):

  | Step | Needs |
  |---|---|
  | `knowledge search` | no configuration and no remote |
  | `agent install` | no configuration |
  | `context --task` | `comforge.config.json` in the working tree (uncommitted is enough) |
  | `comforge-mcp` | the configuration on the fetched base branch, so a push with your own Git credentials, but no credential for Comforge |

  The governed path is the CI-tested recipe 1 against a synthetic GitHub. It was not run against
  github.com.
- **L1, demo.** The first-workflow recording is back in the README, labelled as a local
  synthetic GitHub. Parallel agents and interrupted recovery are linked.
- **Evidence highlight.** Superseded claims repeated as current (8 vanilla, 3 passive, 1 guided)
  are shown as assessor observations on six tasks. Citation accuracy (91/93, 94/96, 93/96) is
  stated beside it, since guided is not better on that measure.

## Revision 8 — hybrid retrieval as a first-class, provider-independent capability

Documentation only. The contracts are read from the `@comforge/knowledge` 0.1.0 source, which is
identical to the published package. No retrieval code changed, and no embedding or model call was
made.

- **README.** Remember features lexical and hybrid retrieval, with a Mermaid diagram of the exact
  tiers, the BM25 and semantic branches, reciprocal-rank fusion (k = 10, top 100 each) and the
  exact lexical fallback. It states the adoption choice and that the guided campaign was
  lexical-only with zero embedding calls.
- **Canonical contract:** [engineering knowledge](../concepts/engineering-knowledge.md#hybrid-retrieval).
  It covers the `Embedder` interface, the fixed stored format, the local SQLite vector file, the
  budgeted incremental `embed()`, the query limits, the fallback conditions, where hybrid runs,
  data egress and the evidence.
- **[Recipe 12](../recipes/12-knowledge-retrieval.md)** is extended rather than duplicated. All
  steps are executed in CI with deterministic stand-ins:
  - a provider-shaped HTTP adapter against a local stub, with the budget refusal and incremental
    re-embedding;
  - four fallback cases: kill switch, adapter timeout, short vector, no embedder;
  - a paraphrase found only by fusion, while an exact ticket stays first, labelled as mechanism,
    not quality;
  - a lexical-versus-hybrid decision table and a surface table.
- **Package and agent docs:** the `@comforge/knowledge` README and `llms.txt` (`bump: none`
  intent), the CLI reference and the knowledge skill.

**Findings recorded, not changed:**
- The package does not enforce the 2.5 s query timeout itself: it passes `timeoutMs` to the
  adapter, which must honour it. An adapter that ignores it makes the search wait.
- The stored format labels every vector `text-embedding-3-small`, whatever `embedder.model` says.
  Changing models means deleting the vector file.
- Vector storage is the package's own SQLite file, with no external vector-database adapter.
  "Pluggable vector storage" is therefore documented as a local file you place (`vectorFile`) or
  a bundle's vectors file, not as an interface for other databases.

## F — Validation

Recorded in [the pull request](https://github.com/vikramrao1994/comforge/pull/44) with the exact
head. Run locally on the documentation commit:
- every recipe under Node.js and Bun against the published harness;
- `bun run validate`: every validator, including reference, invented, versions, recipes,
  benchmarks, links, excerpts and demos;
- typecheck, lint, and the repository and benchmark tests.

## Limitations

- The guided campaign cannot be reproduced independently: its source is private. The page says
  so, and nobody has reproduced it.
- The quickstart measurement is one machine, one runtime and one package manager.
- Mermaid diagrams render on GitHub, not on npm. Package READMEs link to them and do not
  embed them.
- The benchmark summary page keeps its component measurements at cli 0.9.0 and mcp 0.7.1, the
  versions they were measured with. Re-measuring them is a separate change.
