# repository-001: a benchmark on a real repository

A generic harness for comparing agent setups on questions about **a real, private repository**:
architecture investigation, decision discovery, security review, impact analysis, a historical
pull-request review and a handover reconstruction. The synthetic campaign
([e2e-001](../e2e-001/README.md)) measured overhead on generated fixtures; this one asks whether
real history and retrieval earn their cost in a mature repository.

**This directory holds no plan, no question, no answer key and no result.** Those are private to
the repository being benchmarked and stay at its boundary. Only aggregate, owner-reviewed results
may be published.

## Arms

| Arm | Adds to the same shell, read, search and Git tools |
|---|---|
| A | nothing |
| B | the published `comforge` CLI (exact pin), its `knowledge` command withheld |
| C | the published MCP server (exact pin): read-only, `investigation` tool set, lexical knowledge |
| D | C with hybrid knowledge over a frozen vector snapshot |
| E | C plus the plan's `skills`, rendered by the pinned CLI, and its `guidance` as `.claude/CLAUDE.md`: untracked project assets of the run's checkout |

A plan names the arms it compares (`arms`, default A–D); every task runs once in each. Its
`clientTools` (`ToolSearch`, `Skill`) are given to every arm alike, so C and E differ only in the
treatment files. The MCP arms run offline: the sandbox has no GitHub egress or credential, so the
server leaves its GitHub reads out of discovery. A campaign whose own labels differ maps them in
its protocol (guided-integration-001: its A, B, C are this harness's A, C, E).

No arm is told to use its tool. Each arm's interface note is one sentence, recorded verbatim.

### Controls

- **Nothing the client loads on its own** may survive preparation: `.claude/`, `.mcp.json`,
  `CLAUDE.local.md`, or an instruction file other than the neutral ones that mentions Comforge.
  The plan's `exclude` removes them from the prepared tip; history keeps them, readable alike by
  every arm. Only arm E's treatment adds client-loaded assets, and its installer refuses an
  existing `.claude`, a symlinked exclude file, an unknown name or an existing file.
- **Readiness gates** (`preflight`, and again in `live` before any session starts), for the
  planned arms only: install and pins; boundary; no client-loaded assets; for MCP arms the index,
  connection, server version, exact tool set without GitHub reads or writes, instructions and
  listing digests, and a bounded knowledge probe that must return current results; for B the CLI
  wrapper; for E the treatment. Any failed gate refuses the stage.
- **Frozen plans** carry `expect`: the harness's `benchmarks` tree, client version, MCP tools
  and digests, treatment digests, the client's bundled skills, and each task's prepared tree,
  inventory and index size. The owner's signature binds them through the plan's digest. A
  comparative stage refuses a plan without them.
- **Startup check**: each session's init event must match the arm (model, client version,
  permission mode, the connected server, the exact tools, Comforge skills only in E, the frozen
  bundled skills). A mismatch kills the session at once; the attempt is kept under `invalid/`
  with its trace, never as a result, and the stage stops. The init event lists names: it is not
  proof of the text the model saw.
- **Reads denied** to every session: the private output directory, the source repository, other
  Claude Code transcripts (`~/.claude/projects` except the session's own, `~/.claude/file-history`)
  and the plan's `denyRead` locations (for example key stores).

### Plans signed before these fields

A plan without them keeps its meaning (arms A–D, no client tools, no treatment, no
expectations), so its digest still verifies here. That is schema compatibility, not execution
compatibility: the pinned packages changed, so a campaign signed against earlier pins resumes
only at the harness revision it ran on.

## What a run gets

- **A prepared repository** ([`world.ts`](world.ts)). It is a fresh clone holding only the
  frozen commit's ancestry. The repository's agent instructions are replaced by one neutral
  file, and the plan's exclusions are removed, in one deterministic commit. For a review task,
  the reviewed change's own verdict files are removed from every commit in the range, and the
  revisions are tagged `review-base` and `review-head`. `verifyBoundary` proves there is no
  extra ref, no unreachable object, no reflog, no hidden path recoverable from history, and no
  forbidden text anywhere in history. A failed check stops the stage.
- **The client.** Claude Code runs on the owner's subscription login only (no API key, no
  fallback), under the e2e-001 Seatbelt profile with an egress allowlist: the model host, plus
  the embedding host for arm D. It starts with a fresh session and no user settings, memory,
  hooks or MCP servers other than the arm's own.
- **Outputs** go only to a private directory outside every repository, created 0700: answers,
  sanitized traces, records and the attempt ledger.

## Commands

```sh
bun install --frozen-lockfile                       # in this directory: the exact published pins
bun runner.ts preflight --plan PLAN --source REPO [--out PRIVATE]   # no model, no network
bun runner.ts template  --plan PLAN --stage smoke|comparative --model M > unsigned.json
bun runner.ts sign      --authorization unsigned.json --key OWNER.pem > signed.json   # the owner
bun runner.ts live      --plan PLAN --source REPO --stage S --model M \
  --authorization signed.json --public-key OWNER.pub --out PRIVATE \
  [--vector-seed VECTORS.sqlite --embedding-key-var VAR]
```

`preflight` prepares every task's repository exactly as a run would and proves its boundary. It
builds the index, lists the MCP server's tools, runs a knowledge search, and runs the CLI arm's
wrapper. It needs no model and no network.

## The authorization

[`authorization.ts`](authorization.ts): an Ed25519 signature by the owner's key, which the agent
never holds. It binds:

- the plan's SHA-256, the stage and its exact run count;
- the client and model versions, and the pinned package versions;
- the limits;
- the isolation and its named residuals, plus `embedding-credential-readable-by-agent-tools`
  when arm D runs;
- the embedding cap;
- the approved data boundary: repository, commit, providers, exclusions, retention, and
  aggregate-only publication.

## Limits

- **One run per task and arm** is a case study, not a statistical result.
- **Process isolation is not credential isolation.** The subscription keychain stays reachable
  to the agent's tools; only a separate OS user removes that.
- **A revision without `comforge.config.json`** (older than the repository's Comforge setup) is
  served by the MCP arms with knowledge only. Every lifecycle read refuses as it would on that
  revision.
