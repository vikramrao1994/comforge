# Skills

Portable agent skills (`SKILL.md` with `name` and `description` frontmatter). Agents select one through `context/routing.json` (`bun tooling/route.ts "<task>"`) instead of loading all of them.

## Consumer skills — using Comforge in a repository

| Skill | Use when |
|---|---|
| [`comforge-install`](comforge-install/SKILL.md) | Install Comforge in a repository and verify the environment before first use. |
| [`comforge-configure`](comforge-configure/SKILL.md) | Create or change comforge.config.json safely: detection, review, commit to the base branch. |
| [`comforge-lifecycle`](comforge-lifecycle/SKILL.md) | Run one initiative end to end with the CLI: start, verify, deliver, cleanup. |
| [`comforge-mcp-setup`](comforge-mcp-setup/SKILL.md) | Connect an agent client to the Comforge MCP server with the least-privileged tool profile. |
| [`comforge-authorization`](comforge-authorization/SKILL.md) | Explain and apply the authorization modes and owner-signed grants. |
| [`comforge-evidence-and-reviews`](comforge-evidence-and-reviews/SKILL.md) | Read initiative evidence and publish or read advisory reviews bound to an exact head. |
| [`comforge-knowledge-and-reports`](comforge-knowledge-and-reports/SKILL.md) | Search a repository's committed knowledge before starting work, cite only committed evidence, and write a report from recorded facts. |
| [`comforge-repository-policy`](comforge-repository-policy/SKILL.md) | Check a repository against its hygiene and architecture policies before committing and before reporting work done. |
| [`comforge-security`](comforge-security/SKILL.md) | Check a change against the repository's security policy before committing and before reporting work done. |
| [`comforge-recovery`](comforge-recovery/SKILL.md) | Recover from interrupted writes, lost checkouts and partial deliveries without repeating a write. |
| [`comforge-multi-agent`](comforge-multi-agent/SKILL.md) | Coordinate several agents or phases on one repository without collisions. |
| [`comforge-artifacts`](comforge-artifacts/SKILL.md) | Hand specifications, mockups, screenshots and other files between people and agents on issues and pull requests, verified on read. |
| [`comforge-embedded-host`](comforge-embedded-host/SKILL.md) | Embed Comforge services in your own server: host services, protocol services, runtime authority. |

## Contributor skills — developing Comforge

| Skill | Use when |
|---|---|
| [`contributor-architecture`](contributor-architecture/SKILL.md) | Orient in the Comforge repository: packages, boundaries and where a change belongs. |
| [`contributor-package-development`](contributor-package-development/SKILL.md) | Develop a change inside one package with tests, docs and a release intent. |
| [`contributor-api-compatibility`](contributor-api-compatibility/SKILL.md) | Keep public APIs, exit codes, error codes and protocols compatible across versions. |
| [`contributor-security-changes`](contributor-security-changes/SKILL.md) | Change authorization, trust boundaries, credentials handling or disclosure rules safely. |
| [`contributor-delegation`](contributor-delegation/SKILL.md) | Decide DIRECT or DELEGATE per plan, and hand bounded work to the explorer or implementer subagents under a contract. |
| [`contributor-testing`](contributor-testing/SKILL.md) | Choose and run the right tests; add tests that are credential-free and model-free. |
| [`contributor-technical-writing`](contributor-technical-writing/SKILL.md) | Write, audit and revise human-facing docs, READMEs, guides and site copy; keep skills and agent context accurate. |
| [`contributor-knowledge`](contributor-knowledge/SKILL.md) | Maintain this repository's canonical knowledge: classify documents, supersede decisions, keep the manifest, the index and the enforcement map true. |
| [`contributor-website`](contributor-website/SKILL.md) | Change the developer website (apps/website): audit the reuse inventory first, keep styling ownership and the motion vocabulary, and run the website checks. |
| [`contributor-release`](contributor-release/SKILL.md) | Plan, prepare and publish a package release under owner authorization, with as few PRs as possible: one version PR per release round, one records PR after publication. |
| [`contributor-dependency-migration`](contributor-dependency-migration/SKILL.md) | Move a consumer (or this repository's harness) to a new Comforge release. |

