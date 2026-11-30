# compact-smoke, attempt 1: defective (not a result)

The first live session of the compact schedule, 2026-11-29, under the owner-signed
authorization `e2e-001-compact-smoke-2026-11-29`. Claude Code 2.1.276 on the owner's
subscription (`apiKeySource: none`), model `claude-sonnet-5-5`, under the
`owner-sandboxed-egress-allowlist` profile.

**It is not a result for arm C.** The session's comforge MCP server reported `failed`, so the
agent saw only six built-in tools and answered T7 with ordinary tools. The Seatbelt profile
denies reading `~/Desktop`, and the experiment's checkout (its `host.mjs` and installed
packages) sat under it. The offline tests ran from a temporary directory and missed this.

What the record does show, from a real transcript:

| Check | Observed |
|---|---|
| Subscription login | `apiKeySource: none`; no API key |
| Egress | `api.anthropic.com:443` allowed twice through the proxy; nothing denied |
| Telemetry | complete: 7 turns; 12 input, 24,961 cache-creation, 110,274 cache-read and 1,190 output tokens; peak context 24,963; 12.2 s wall |
| Evaluator | all five T7 checks passed (with ordinary tools) |
| Client warning | `unrecognized_model` for `claude-sonnet-5-5` on stderr; the session ran and reported that model |

Fixes, on the same pull request:
- **Reads.** The profile re-allows reading the experiment's own directory, and only metadata of
  its parent directories (which are still unlistable). It also resolves real paths
  (`/var` → `/private/var`).
- **Offline probe.** The dry run now starts the MCP host inside the live profile.
- **Guard.** A session whose comforge MCP server is not `connected` now stops the run as
  `interface-unavailable` instead of recording it.

This attempt is reported here and is not counted. The stage runs again as attempt 2 under a
new authorization and run directory.
