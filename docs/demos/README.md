# Demos

Each demo is the real output of commands run against the published packages pinned in
`harness/`, in a throwaway repository whose GitHub is a local synthetic server. Nothing reaches
github.com and no credential is real. CI re-records every demo on each pull request and fails if
a byte differs (`bun run validate demos`). Each page has the full text transcript, says which
setup steps are not shown, and lists the values it normalizes.

| Demo | Shows |
|---|---|
| [Find a past decision](decision-search.md) | a lexical search and a section read, offline |
| [Hybrid retrieval through the SDK](hybrid-sdk.md) | an injected embedder, then the exact lexical fallback when the provider is down |
| [An architecture rule catches a shortcut](architecture-check.md) | a layering violation failed with its fix, then passed |
| [Adopt an existing issue and pull request](adopt-existing-work.md) | `spec adopt`, `adopt`, and delivery to the same pull request |
| [Verify and find historical evidence](evidence-history.md) | a resumed ticket, a verified report, a caught edit |
| [First governed workflow](first-workflow.md) | specification to pull request with a completion record |
| [Parallel agent development](parallel-agents.md) | two tickets, two checkouts, two pull requests |
| [Interrupted-agent recovery](interrupted-recovery.md) | a lost write reconciled, with no duplicate pull request |
| [A security regression blocked, then remediated](security-blocked-regression.md) | an agent's change that widens its permissions and drops a CI check is blocked at `verify`, judged by `main`'s policy, and passes once fixed |
| [One change: planned, blocked, repaired and delivered](assurance-loop.md) | one ticket from a plan over MCP to a pull request: the first commit fails a check and is not published, the repair passes the same checks and is |
| [Stop accidental pushes before they run](tool-call-hook.md) | the Claude Code hook from the published CLI: installed in observe mode, a direct push logged and allowed, then denied with guidance in enforce mode while local work passes through, and removed |
| [Different agents, one engineering context](connected-agents.md) | a planning client publishes a specification over MCP, a coding agent builds it through the CLI against that digest and the verified commit, a review client reads the evidence over MCP and records a review bound to the head; a read-only principal is refused the write |
| [Exchange files between agents](artifact-exchange.md) | attach, discover, pull verified, supersede, commit-bound evidence and a tampered file refused, through the published `@comforge/artifacts` SDK against the package's own GitHub stand-in |

Some demos also keep structured evidence beside the transcript, in `data/<demo>.json`
(`comforge-demo-evidence/v1`): the complete `--json` output of a step, or a read-only snapshot of
the state a step left, from the same run. CI compares it byte for byte like the transcript. The
website's homepage reads its recorded proof from it (`apps/website/lib/proofs.ts`).

Sources: `tooling/demos/demos.ts`. Regenerate with `bun tooling/demos/demos.ts`.
