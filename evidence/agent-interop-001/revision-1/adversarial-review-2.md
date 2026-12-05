# Second adversarial review — resume path and OpenCode identity

An independent read-only reviewer (Claude Opus, run as a subagent with scratch-only write access) reviewed the
revision commits `9959f01` and `8ffd115` on Comforge `feat/agent-interop`. Six findings were proven with
reproducers that the reviewer ran; F7 and F8 came from reading the code. All were fixed in
`6755159`, with regression tests in `packages/cli/test/agentInterop.test.ts` and
`packages/cli/test/brief.test.ts`.

| # | Severity | Finding | Fix |
|---|---|---|---|
| F1 | High | A configured MCP server named after a declared GitHub server's tools (`mygit_push` beside `mygit`) won the longest-name match, so GitHub writes such as `push_files`, `create_or_update_file`, `create_branch`, `add_issue_comment` and `delete_file` passed the OpenCode hook. | With configured names only real servers are candidates, and every candidate that is GitHub's is judged (the most severe answer wins). Without them, only the shortest GitHub-by-name prefix counts, so reads such as `github_get_issue` still pass. |
| F2 | Medium | When `ctx.mcp.list` threw synchronously, the plugin's setup failed. OpenCode then skipped the plugin, so no call was checked, even with fail-closed. | The hook registers first, and the listing runs inside a guarded promise. Tested with the real generated source and a throwing listing, a throwing getter and a missing listing. |
| F3 | Medium | Any read error fell back to the kept copy. An edited specification padded past the read limit, or a deleted issue, was shown as "GitHub not reachable" with no blocker. | Only an unreachable GitHub falls back to the kept copy: a network error, a rate limit or a server error. Not found, too large, wrong target and an edited specification are blockers. |
| F4 | Low | A closed specification issue was shown as checked against GitHub. | A closed specification is reported as `stale` and its text is withheld. |
| F5 | Low | An `adopt` dry run wrote the kept copy, although a dry run should write nothing. | The copy is kept only on executing paths. |
| F6 | Low | The kept copy followed a dangling symlink out of `.git` and was world-readable (0644). | The copy is written to a temporary file opened with `wx` and mode 0600, then renamed into place. Symlinks are refused, and a copy that no longer verifies is replaced. |
| F7 | Low | The handover skill turned any pull request comment into work, including comments from people outside the repository. | The skill now prefers verified advisory reviews. Otherwise it acts only on comments from OWNER, MEMBER or COLLABORATOR, and only within the specification; anything else is reported to the owner. |
| F8 | Info | Reported commit subjects carried no trust label. | Labelled `untrusted`. |

Checked and found sound by the reviewer:

- **Paths:** no digest path traversal; kept copies are per repository, so nothing leaks across repositories.
- **Kept copies:** a substituted copy is withheld, whether edited, for another ticket, under another title or malformed.
- **Mismatch:** on a digest mismatch the text is withheld without falling back to the copy.
- **Digest and bounds:** the `known` digest covers the text and its freshness; size bounds hold.
- **OpenCode names:** collisions resolve to the governed reading; odd listing shapes fall back to the name rules.

The reviewer's first reproducer wrote one file into the reviewed repository by mistake. The reviewer deleted it at
once, and `git status` was clean afterwards.
