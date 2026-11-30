# compact-pilot (exploratory)

Ten live sessions on 2026-11-29 under the owner-signed authorization
`e2e-001-compact-pilot-2026-11-29`. Claude Code 2.1.276, owner's subscription
(`apiKeySource: none` in every session), `claude-sonnet-5-5`, profile
`owner-sandboxed-egress-allowlist`, synthetic `ts-service` fixture. One run per arm and task:
**exploratory, not statistically meaningful, and never pooled with the final stage.**

Outcome: 10 of 10 succeeded (every machine check), 0 policy violations, 0 duplicate writes, no
retry, no quota stop.

| Arm | Task | Total tokens (provider) | Peak context | Wall (s) | API-equivalent USD |
|---|---|---|---|---|---|
| A-vanilla | T7 | 121,633 | 22,609 | 11.4 | 0.050 |
| B-cli | T7 | 134,400 | 24,626 | 12.0 | 0.056 |
| C-mcp | T7 | 204,565 | 30,911 | 15.8 | 0.068 |
| D-lexical | T7 | 265,070 | 44,251 | 18.3 | 0.108 |
| E-hybrid¹ | T7 | 282,610 | 39,139 | 18.8 | 0.094 |
| A-vanilla | T10 | 135,752 | 20,863 | 15.4 | 0.051 |
| B-cli | T10 | 154,402 | 23,924 | 20.2 | 0.066 |
| C-mcp | T10 | 262,132 | 31,456 | 20.3 | 0.079 |
| D-lexical | T10 | 279,482 | 33,169 | 23.0 | 0.129 |
| E-hybrid¹ | T10 | 281,790 | 33,776 | 20.9 | 0.084 |

¹ **Arm E did not run hybrid retrieval.** Its single embedding call per run (the corpus index)
returned no provider usage, which the host logs only for a failed call. A failed index leaves no
vectors, so every search was the package's lexical fallback. The cause was not recorded: the
host's log was removed with the run's world, and the provider status was not copied into the
record. The runner now records each call's status and whether the index was built. E's numbers
here are a lexical-fallback measurement, not a hybrid one.

What it shows, and does not:
- **Every interface works under the sandbox.** C, D and E connected their MCP servers (24 or
  27 tools); D and E used the knowledge tools on T7; B used the CLI.
- **On these two small tasks, every arm succeeded.** The MCP arms read more context than A and
  B, mostly from tool discovery and from tools the agent chose to call. That is a property of
  these runs, not a general claim: one run per cell, synthetic fixtures, tasks easy enough that
  ordinary tools also succeed.
- **Egress.** Only `api.anthropic.com` and (E) `api.openai.com` were allowed. In both E runs the
  MCP host also tried `api.github.com`, and the proxy denied it. C and D's hosts made the same
  attempt without the proxy, and the sandbox blocked it silently. No task depended on it.
- **Client.** It printed `unrecognized_model` for `claude-sonnet-5-5` on stderr every session,
  ran it, and reported it.

Dollar figures are API-equivalent estimates from the protocol's stated list prices, not
subscription charges. Arm E's embedding cost: no successful embedding call was recorded.
