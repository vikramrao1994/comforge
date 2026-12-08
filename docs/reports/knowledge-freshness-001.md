# Knowledge freshness 001: remote freshness and report coverage (issue #106)

The remote knowledge host (`mcp.comforge.dev`) answered every read with freshness `unknown` and
`referenceHead: null`. It also kept serving the snapshot of `79d62f6` after later merges, and the
newest engineering report could not be found at all. This initiative audited all three, fixed what
the repository owns, and lists what only the owner can check or do. Specification: issue #106 and
its revision 1. Base: `bad6240`.

**Live acceptance is outstanding.** No production log, deployment record or secret list was read,
and nothing was deployed. Where a cause could only be inferred, this report says so.

## Observed

From the issue (owner's ChatGPT connector, 2026-12-08, 10:23–13:07 UTC): `@comforge/mcp` 0.12.2;
112 documents and 720 sections; `status: unknown`, `referenceHead: null`,
`indexedHead: 79d62f6a7900e320cae0369c38e7fd0b28175f87`. Every other check behaved as intended.

From this repository and the public GitHub API, at `bad6240`:

| Fact | Evidence |
|---|---|
| The repository is public; `GET /repos/vikramrao1994/comforge/commits/main` answers 200 anonymously from a residential address | `gh api repos/vikramrao1994/comforge --jq .visibility`, `curl` with the host's headers |
| GitHub's anonymous REST limit is 60 requests an hour per address | `x-ratelimit-limit: 60` on an anonymous `GET /rate_limit` |
| Before this change, every failed lookup returned `null` with no log line, and each snapshot object retried every 15 s | `src/freshness.ts` at `bad6240` |
| `main` moved three times after `79d62f6`: `b6e9303` (#108, 48 files in watched paths), `9d0e82f` (#109, 7), `bad6240` (#110, 2) | `git diff --name-only` per merge |
| CI succeeded for each of those merges | the CI run for each commit |
| Each of those merges has a `Workers Builds: comforge` check (the website). None has a check from a knowledge-host build, and neither does `79d62f6`, the active snapshot | the commits' check runs, the 14 merges to `main` from 2026-12-07 on |
| 30 completed CI runs on `main` (2026-12-03 to 12-08) took 683–1129 s, 12 of them over 900 s; the deploy gate waits for CI at most 900 s | the CI workflow's runs; `scripts/deploy.ts` |
| `evidence/docs-dx-002/README.md` (the #101/#108 report) was outside the corpus: `comforge.knowledge.json` indexes `docs/` and `skills/`, and the remote bundle takes `docs/` only | `comforge.knowledge.json` (`prefixes`, `bundle.prefixes`); local search for its ticket found nothing |

## Root causes

**1. Freshness `unknown`: inferred, not proven.** The lookup runs in the Worker and leaves
from Cloudflare's shared addresses. If `GITHUB_READ_TOKEN` is not a Worker secret, it is
anonymous, so it shares the 60-an-hour limit of every other anonymous caller on those addresses.
A minute of `unknown` across three minutes of repeated reads fits a 403 rate limit. It fits as
well a missing or rejected token, and a GitHub that refuses Worker traffic. The host made it
impossible to tell these apart. That part is proven, and it is what this change fixes: it
logged nothing, mapped every failure to the same `null`, and retried a persistent failure every
15 s. A token set only as a Workers Builds variable reaches the deploy gate during a build, never
the running Worker. The owner can settle the cause with one log line (see "Owner-only steps").

**2. Snapshot not refreshed after #108: partly proven.** Proven: no knowledge-host build has
posted a check on any merge to `main` since the host's first deployment, while the website's
builds post one on each. Inferred: the Worker is not connected to Workers Builds, so
`79d62f6` was deployed by hand and nothing deploys later merges. Proven independently: even
with a connection, the gate's 900 s wait for CI is shorter than 12 of the last 30 CI runs on
`main`, so a build can refuse a commit whose CI later succeeds.

**3. Report not found: proven.** The report was written under `evidence/`, which no corpus prefix
admits, and nothing checked where reports go.

## Changes

| Change | Where |
|---|---|
| Each freshness lookup writes one metadata-only `knowledge-freshness` line: a closed reason code (`ok`, `rate_limited`, `unauthorized`, `forbidden`, `not_found`, `upstream_error`, `http_error`, `invalid_response`, `timeout`, `network_error`), the HTTP status, `token: present/absent`, GitHub's rate-limit counters, the reuse time and the failure count. Never a token, body, address or query | `apps/knowledge-mcp/src/freshness.ts` |
| One lookup in flight per snapshot object. A failure is reused for 15 s, doubling up to 5 minutes. A rate limit waits for GitHub's reset, within 5 minutes. A failure never reuses an older head | the same |
| No public schema, tool or label changed. The published `snapshot`, `behind` and `unknown` still come from `@comforge/knowledge` 0.1.2 | — |
| Operator guidance: what each label means, the reasons with their actions, the token's exact permissions (Contents: read, Actions: read; one repository) and that freshness needs it as a Worker secret, post-merge refresh and recovery | [host README](../../apps/knowledge-mcp/README.md#freshness) |
| The #101/#108 and #92 reports moved to [docs-dx-002](docs-dx-002.md) and [docs-ts-001](docs-ts-001.md). Raw JSON stays in `evidence/`, whose README now indexes it and links the report, so existing links still resolve | `docs/reports/`, `evidence/*/README.md` |
| `validate knowledge` refuses an `evidence/<initiative>/README.md` over 40 lines. A report goes in `docs/reports/`. `evidence/benchmarks/` is its own collection and is exempt | `tooling/knowledge.ts`, [knowledge map](../contributing/knowledge.md#keeping-it-current) |

`consumer-slim-001`'s README is an index of artifacts (20 lines), not a report, so it stayed.
No report had two owners. No `evidence/**` path was admitted to the corpus.

## Tests

Tested code: `d6c95ce`. This report was committed after it and changes no code. Local only: macOS,
Bun 1.4.1, Wrangler 4.171.0, workerd through `wrangler dev`, no account, no network for freshness.

| Suite | Result |
|---|---|
| Host unit (`bun run test`), including 9 freshness cases: TTL and recovery; each failure class gives `null` with its reason; no old head after a failure; backoff 15, 30, 60, 120, 240, 300, 300, 300 s, then a verified head; rate-limit reset honoured and bounded; 25 concurrent reads, 1 lookup; token sent only when set and never logged; closed log keys; a throwing log sink | 64 pass |
| Host integration in workerd (`bun run test:integration`). Red team: GitHub is now scripted and the label is exactly `snapshot`. New `freshness.test.ts`: a 403 rate-limit answer gives `unknown` with `referenceHead: null` on status, search and get after **1** lookup; `snapshot` after the backoff; `behind` after `main` moves; 3 lookups in total; the log holds `rate_limited` and `token: absent` and no body or secret; the moved report is found by ticket, by path, by outline and by a named section; `evidence/` is not served | 40 pass |
| `typecheck`, `snapshot`, `build`, `hosting:check` | pass |
| `bun run validate` (repository) | pass |
| `bun run test` (repository) | 672 of 673 pass. Recipe 16 fails its install gate on a local, untracked `benchmarks/experiments/repository-001/node_modules` holding newer releases than its pins. That directory predates this change, which touches nothing under `benchmarks/` |
| Snapshot at `48524ec` | 118 documents, 877 sections (production: 112, 720), 7 reports, 0 `evidence/` paths |

Measured in workerd, from Worker logs: the first read 111 ms (import included), warm reads 1–8 ms,
and lookup `durationMs` 0 against the local stand-in. Those are not production latencies.

## Owner-only steps

Run in this order, and record each result as a sanitized output:

1. **Diagnose.** After deploying this change, run `wrangler tail --env production --search
   knowledge-freshness` (or filter Workers Logs), then call `comforge_knowledge_status` once. The
   `reason` and `token` fields name the cause.
2. **Token.** If `reason` is `rate_limited` with `token: absent`, create a fine-grained token for
   this repository only, with Contents: read and Actions: read. Set it as a Worker secret, as in
   the [runbook's step 4](../../apps/knowledge-mcp/README.md#operator-runbook-owner-only) (a
   tagged secret version, then `versions deploy`). Set it as a Workers Builds variable too, for
   the gate. If `reason` is `unauthorized`, replace the secret.
3. **Builds.** In the Cloudflare dashboard, check that the `comforge-knowledge-mcp` Worker is
   connected to this repository, with the settings of runbook step 7. If it is not, either
   connect it or deploy each relevant merge with `bun run deploy:guarded` from a clean checkout
   of `main` after CI passes. If a build refuses with `pending`, re-run it.
4. **Deploy** the merged head through `deploy:guarded`.
5. **Accept.** Compare `git ls-remote https://github.com/vikramrao1994/comforge.git
   refs/heads/main` with `referenceHead` and `indexedHead` from `comforge_knowledge_status`: equal
   and `snapshot`. Status, search and get show the same label. A search for `docs-dx-002`
   returns `docs/reports/docs-dx-002.md`. After the next merge, the label is `behind` until its
   version is active, and `snapshot` afterwards. Over an hour, count the `knowledge-freshness`
   lines: at most one a minute while lookups succeed.

## Limitations

- The cause of `unknown` in production is inferred. Step 1 above proves it or rules it out.
- Whether Workers Builds is connected is inferred from the missing checks, not read from the
  account.
- A search for the ticket with a `COMFORGE-` prefix does not match the report. The index takes the
  ticket from the file name (`docs-dx-002`, upper-cased).
- Without a token, many Workers share the anonymous limit, so a working host can still answer
  `unknown`. That label is honest, and the logs now say why.
- The gate's 900 s wait for CI stays as it is. Raising it would push a build past Workers Builds'
  time limit, which this change did not measure. The recovery is a re-run.
