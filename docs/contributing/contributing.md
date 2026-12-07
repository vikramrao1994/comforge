# Contributing

```sh
bun install                 # workspace (candidates); also installs the Husky hooks (.husky)
bun run harness:install     # the published harness, isolated in harness/
bun run release:candidates ensure   # sibling candidates, when a package pins a release that is versioned but not yet published
bun run validate            # everything CI runs, except the OS/runtime matrix
```

| Command | Runs |
|---|---|
| `bun run lint` | Biome |
| `bun run typecheck` | each package under its own tsconfig, then tooling and tests |
| `bun run test` | every package and repository test (`--isolate`) |
| `bun run disclosure` | the public-disclosure scan of the whole tree |
| `bun run validate` | every repository validator; [what enforces what](enforcement.md) lists each one and the rule it holds |

Git hooks (Husky, installed by `bun install` through the `prepare` script):

| Hook | Runs |
|---|---|
| `pre-commit` | Biome on the staged files; the disclosure, routing and skills validators (routing reads the manifest with the published harness, so run `bun run harness:install` first) |
| `commit-msg` | commitlint (`commitlint.config.ts`): Conventional Commits, a package id or a repository area as scope, footers up to 200 characters |
| `pre-push` | `lint`, `typecheck` and `validate` |

They are fast local feedback; CI is the gate. `HUSKY=0` skips them, for example in a scratch
clone. Commit types never choose a version: release intents do.

Rules:

- A change to a package's shipped files needs a reviewed **release intent**
  (`release-intents/*.json`); the planner refuses otherwise ([release governance](release-governance.md)).
- Public API changes follow semver; removing or renumbering an exit or error code is breaking
  (`tests/cli/contracts.test.ts`).
- Agents: start from [`CLAUDE.md`](../../CLAUDE.md) and the routed skill in `skills/`.
- Never commit credentials, personal data or private repository content; `bun run disclosure`
  and CI refuse them.
