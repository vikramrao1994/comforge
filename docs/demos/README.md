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

Sources: `tooling/demos/demos.ts`. Regenerate with `bun tooling/demos/demos.ts`.

One page is recorded differently, because what it shows is not yet published:

| Demo | Shows |
|---|---|
| [A security regression blocked, then remediated](security-blocked-regression.md) | an agent's change that widens its permissions and drops a CI check is blocked at `verify`, judged by `main`'s policy, and passes once fixed. Recorded from the workspace candidate with `bun tooling/security/reference.ts --demo`; not re-recorded in CI until the security engine is released |
