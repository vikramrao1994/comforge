# Guides

One page per task. Each says what you need before you start, gives numbered steps with the
commands or code and their real output, shows how to check the result, and lists the errors you
may hit. The end-to-end script CI runs for each task is a [recipe](../recipes/README.md).

| Guide | You get |
|---|---|
| [Search your repository's decisions](find-decisions.md) | your agent cites the decision and the trial behind it, instead of guessing |
| [Add hybrid retrieval](hybrid-retrieval.md) | paraphrases find the right decision too, with your embedding provider, a budget and an exact fallback (TypeScript) |
| [Enforce architecture](enforce-architecture.md) | layering and ownership rules that fail a change, in CI and in hooks |
| [Block security regressions](secure-agent-changes.md) | a change that widens agent permissions, repoints an MCP server, weakens CI or commits a credential is blocked, judged by the trusted base's policy |
| [Govern agent writes](govern-writes.md) | every GitHub write is a plan until someone you chose executes it, and an interrupted one is reconciled |
| [Run an initiative test-first](run-test-first.md) | each acceptance criterion's tests are proven to fail before the code is written and to pass after, by runs Comforge executes |
| [Verify evidence](verify-evidence.md) | delivered work you can check and resume weeks later |
| [Exchange files between agents](exchange-artifacts.md) | specifications, mockups and screenshots move through issues and pull requests, verified byte for byte, with what each client receives |
| [Set up a repository](../getting-started/onboarding.md) | a new or existing repository gets a configuration and starting policies that keep its conventions, merged through the owner's review |
| [Govern policy changes](govern-policy-changes.md) | a change that relaxes an architecture, hygiene or security policy blocks until the owner accepts it for that exact commit |
| [Adopt existing work](../getting-started/existing-repository.md) | open issues and pull requests join the lifecycle in place |

Setting up a coding agent or the SDK: [integrations](../integrations/README.md). New to
Comforge? Start with the [quickstart](../getting-started/quickstart-cli.md).
