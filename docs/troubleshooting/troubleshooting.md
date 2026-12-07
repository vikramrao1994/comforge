# Troubleshooting

By symptom. Every error code with its cause and fix: [errors](../reference/errors.md).

| Symptom | Likely cause | Fix |
|---|---|---|
| `config-missing` on `start` | the configuration is committed but not on the base branch | push it to the base branch first |
| `config-missing` "does not exist yet" | an empty repository, or the base branch was never pushed | follow the error's `bootstrap` steps; `comforge doctor` reports `lifecycle.ready` and the owner's next action ([recipe 18](../recipes/18-brownfield-adoption.md)) |
| `specification-invalid` "is not a published specification" on `start --issue N` | issue N was written by hand | `comforge spec adopt <TICKET> --issue N` (needs `issues:update`), or publish a new specification (needs `issues:create`); never set `specification.required` to false to get past it |
| `not-found` "is not an initiative branch" on `revise` | the pull request was opened outside the lifecycle | `comforge adopt <TICKET> --issue N --pr P --expect-head SHA`, or carry the commits over with `cherry-pick -x` |
| `restricted-dependency` never fires on a package | `to` matches repository files only | list packages and built-ins in `packages`; a package written in `to` is reported as `policy/unmatched-target` |
| `untrusted-config-change` on `publish` | the candidate edits a trusted configuration section | revert it in the initiative; the owner merges such a change separately |
| `not-found` "has no local state" | a lifecycle command ran inside the initiative's checkout | run lifecycle commands from the primary clone (or `--cwd`) |
| `dirty-checkout` after `verify` | the validation wrote files (`__pycache__/`, build output) | add them to `.gitignore` |
| `validation-missing` on `publish` | no `PASS` on this exact head (a new commit needs a new `verify`) | `comforge verify <ID>` |
| `verify` reports `UNAVAILABLE` (exit 3) | the environment could not validate (a tool missing, snapshot failed) | fix the environment; it is not a test failure |
| exit 4 on `deliver` | it stopped part-way | rerun the same command |
| `stale` "the merged head is not the published one" on `cleanup` | a commit was added to the pull request after publication that is not a clean merge of the base branch (a direct push, a merge of another branch, or a conflict resolved in "Update branch"), or the base has no merge commit for it. Clean "Update branch" merges are accepted and listed in `accepted` | the error's `commit` names the refused commit. Cleanup cannot prove that merge, by design; the owner reviews it. The leftover checkout is local and fully merged: removing the clone frees it. Never edit the initiative record by hand. Next time, update the branch before publication, or with a clean "Update branch" |
| `ambiguous` | a write's answer was lost | `comforge recover <ID> --execute`; if a write stays `indeterminate` after checking GitHub, `recover --abandon --execute` |
| `authorization-required` | no `security.authorization`, or no `--grant` in owner-grant mode | the owner configures authorization or signs a grant |
| `unauthorized` | the grant is for another head, expired or used up | the owner signs a new grant for the current head |
| `credential-missing` | the token variable is unset in this shell | export it where GitHub commands run |
| `profile-denied` (MCP) | the server was launched without the tool's profile | add `--profile executor` / `publisher` / `reviewer` |
| `ledger` / `unsafe-path` | `.git/comforge` is a symlink, foreign-owned or world-writable | fix ownership and permissions; never delete it |
| hard-link probe fails | the filesystem has no hard links (FAT, exFAT, some network mounts) | move the repository, or give the host a SQLite ledger |
| `unsupported-platform` | Windows | macOS or Linux (WSL) |
| a Codex project hook never denies anything | the project is not trusted in Codex, or the hook was not reviewed there: Codex then skips it without a warning | `comforge agent hooks status --client codex` (`review.recorded`); start `codex` in the repository, trust it and approve the hook. A changed hook needs a new review |
| Codex blocks every call with "PreToolUse hook failed" | `--fail-closed` and the hook could not run (no `node_modules`, a nested repository, a submodule) | install dependencies at the working tree's root, or reinstall without `--fail-closed` |
| the resume brief's specification blocker says `unavailable` | the session has no GitHub access (Codex's default sandbox has no network) and no verified copy was kept (an initiative started before cli 0.18.0) | allow network for that session, or read the specification where GitHub is reachable; initiatives started with 0.18.0 keep a digest-checked copy |
| OpenCode runs calls unchecked after installing the plugin | the plugin could not load its adapter (the installed `@comforge/cli` has none, or dependencies are missing) and is not fail-closed | `comforge agent hooks check --client opencode`; reinstall with `--fail-closed` to block instead |
| `mcp-unidentified-write` denies an MCP tool that is not GitHub's | a pull-request-shaped write on a server of unknown identity | reinstall the hook with `--other-servers NAME` for that server (or `--github-servers` if it is GitHub) |

Recovery procedures: [migration and recovery](migration-and-recovery.md) and
[recipe 4](../recipes/04-interrupted-handover-and-recovery.md). What Comforge does not do:
[known limitations](known-limitations.md).
