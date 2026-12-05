# Agent security: what `comforge security` protects, and what it cannot

A coding agent edits the same files that decide what the agent may do: its permission settings,
the MCP servers it connects to, the CI workflows that verify its work, the scripts those workflows
run. A change can widen those boundaries as a side effect, or because an instruction the agent
read told it to. `comforge security` is a deterministic check of a change against a declarative
policy. Its job is to make sure such a change is never merged unnoticed.

It is a check, not a sandbox. It reads files and Git objects, reports findings, and exits. It
never runs the repository's code, never edits, suppresses or fixes anything, and never calls a
model.

## Protected assets

| Asset | Why it matters | Rule type |
|---|---|---|
| Agent permissions and hooks (Claude Code `.claude/settings.json`; Codex `.codex/config.toml` and `.codex/hooks.json`; OpenCode `opencode.json(c)` and `.opencode/plugins/`) | An allow rule like `Bash(*)` removes every prompt; a removed deny rule, hook or plugin removes a guard; a widened Codex sandbox or approval policy, or a guard's `onFailure` removed, lets calls through | `agent-permissions` |
| MCP client configuration (`.mcp.json`, the Cursor and VS Code equivalents, Codex `mcp_servers`, OpenCode `mcp.servers`) | A changed endpoint sends the agent's requests, and the data in them, somewhere else | `mcp-servers` |
| CI workflows (`.github/workflows/`) | A removed check stops verifying; a widened token or a privileged trigger gives untrusted input write access | `workflows` |
| Package manifests | An install script runs on every install; a neutralized test script always passes | `package-manifest` |
| Trusted configuration (for example `comforge.config.json` `validation.commands`) | Removing a verification command removes verification | `json-change` |
| Agent instructions and skills | Injected text can tell the next agent to skip checks or hide what it did | `instruction-signals` (heuristic) |
| Credentials | A committed token is exposed to everyone who can read the history | `secrets`, gitleaks |
| Anything else you name | Release scripts, ownership files, the security policy itself | `protected-path` |

## Trusted inputs

- **The policy and the baseline are read from the trusted base.** A `check` reads
  `comforge.security.json` and its baseline from the base revision: HEAD for a staged check,
  `--base REF` for committed history, or the initiative's recorded base in `verify`. A change
  that edits them is judged by the version it is trying to replace, and the edit is itself a
  finding (`self-protection/policy-modified`, `baseline/addition`).
- **Comforge's own configuration** is trusted the same way. `verification.security` lives in a
  trusted section of `comforge.config.json`, so a candidate cannot switch its own security check
  off; `publish` refuses a candidate that changes it.
- **Scanner binaries** come from absolute `PATH` entries only and are refused when they resolve
  inside the repository. Scanner configuration files and inline suppression comments in the
  change (`.gitleaks.toml`, `zizmor.yml`, `gitleaks:allow`, `zizmor: ignore`) are not honoured.

## The attacker this assumes

Someone, or something, that controls the content of a change: a compromised dependency an agent
copied from, a poisoned issue or document the agent read, or an agent that follows an injected
instruction. They can edit any file in the change, including the policy, the baseline, scanner
configuration and the workflows. They cannot change the trusted base, the published Comforge
packages, or the machine and CI runner that run the check.

## Outcomes

| Outcome | Exit | Means |
|---|---|---|
| `pass` | 0 | Every configured rule ran on complete facts; no blocking finding |
| `fail` | 1 | At least one blocking finding: an error-rated finding that is new, or unknown |
| `incomplete` | 4 | A fact was missing: a required scanner, a truncated report, too many changed files, no trusted policy (`--require-trusted-policy`). Never a pass |
| `skipped` | 0 | Nothing was staged |

A finding's `status` is `new` (introduced by the change), `existing` (also in the base; reported,
and blocking only with `baseline.blockExisting`), `resolved`, `baselined` (accepted by the
trusted baseline), or `unknown` (the change made a supported file unparseable, which always
blocks). Its `confidence` says how much it proves:
- `semantic`: a structured comparison established it;
- `changed`: a protected file changed, with no claim about whether the change is harmful;
- `heuristic`: a pattern signal;
- `reported`: an external scanner said so.

## What this does not do

- **It cannot stop an agent that skips it.** A local check runs only when something runs it. An
  agent with shell access can commit with `--no-verify` or push directly. Enforcement needs a
  runner the agent does not control: `verification.security` in `comforge verify` (which
  publication requires), and a CI job on the protected branch that runs
  `comforge security check --base origin/main --require-trusted-policy`.
- **It does not interpret everything.** The rules model specific, documented formats: Claude Code
  settings, Codex configuration (TOML, read by a strict reader that reports a file it cannot read
  exactly instead of passing it) and hooks, OpenCode configuration (JSONC) and plugin files, MCP
  JSON configuration, GitHub Actions YAML and `package.json`. Other agents' settings and other CI
  systems are not modelled; cover them with a `protected-path` rule, which reports that they
  changed but not what the change means. Codex user, system and managed configuration and
  OpenCode user plugins live outside the repository and are outside this check.
  Within the modelled formats, a structured comparison is only as good as its model of how the
  client reads the file. Where clients disagree (an MCP entry with both `url` and `serverUrl`, or
  both `mcpServers` and `servers` tables), the rule reads every reading and reports the
  ambiguity. A required CI step is compared as written: `|| true`, `continue-on-error`, a new
  `if:` or a removed trigger count as weakening; a step that runs a different command matching
  the same pattern does not.
- **Links are reported, never followed.** A link or submodule standing in for a watched file or
  directory is a finding. Under a glob that matches at any depth (`**/SKILL.md`), only a link
  whose target is a directory of the repository can be recognised; a link out of the repository
  there is not reported.
- **Instruction signals are heuristics.** They resemble prompt injection. An attacker who knows
  the patterns can avoid them, and documentation about these attacks triggers them. They are
  warnings by default. Isolation and authorization are the controls; the signals make review
  faster.
- **The secret patterns cover known formats only.** The built-in patterns find a fixed set of
  credential formats. Configure gitleaks for broad detection. Neither finds every secret.
- **No vulnerability analysis of your code.** The optional osv-scanner adapter checks locked
  dependency versions against the OSV database. Static analysis of source (Semgrep, CodeQL) can
  be imported as SARIF; this engine does not do it.

## Related guidance

The design follows established practice for agentic systems: OWASP's Top 10 for agentic
applications names tool misuse, privilege compromise and memory or context poisoning among the
main risks. The responses here are least privilege for agent tools, configuration integrity
checked against a trusted source, and treating instructions from repository content as untrusted
data. None of that replaces running the agent with the least access it needs.

- [Secure agent changes](../guides/secure-agent-changes.md): set it up, run the scanners, adopt
  it in an existing repository
- [CLI reference: security](../reference/cli.md#security-policy)
- [Authorization and trust](../security/authorization-and-trust.md): who may publish
