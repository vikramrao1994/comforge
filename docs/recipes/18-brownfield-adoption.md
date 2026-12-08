# Recipe 18 — adopt an existing repository, issue and pull request

<!-- recipe: {"world": "github"} -->

> **Guide:** [adopt existing issues and pull requests](../getting-started/existing-repository.md). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

A repository that already has hand-written issues and open pull requests joins the governed
lifecycle without rewriting its history or relaxing a control. There are two routes. Section 1
publishes a new specification and carries the existing commit over with `cherry-pick -x`.
Sections 2 and 3 adopt the existing issue and pull request in place with `spec adopt` and `adopt`
(`@comforge/cli` 0.14.0 and later).

**Prerequisites**
- Everything [recipe 1](01-first-governed-initiative.md) needs, plus an open pull request from a
  branch of the same repository (not a fork) and, for section 2, an issue written by hand.
- The owner's decisions on the base branch, never made by an agent:
  - `issues:create` in `security.capabilities` to publish a new specification issue;
  - `issues:update` to adopt an existing one in place (section 2 grants it);
  - `security.authorization`.

**How this page is tested.** CI runs every `sh recipe` block, in order, in a throwaway clone
whose GitHub is a local synthetic server, against the published harness. Comforge's own test
suite covers the refusals (`packages/cli/test/specAdoption.test.ts`,
`packages/cli/test/prAdoption.test.ts`, `packages/cli/test/bootstrap.test.ts`).

## 0. Bootstrap order

| Repository | Order |
|---|---|
| Empty (greenfield) | `comforge init --governed`, then review the plan and the owner decisions it lists, then `--write`. Commit and push the configuration to the base branch (the one base-branch commit the owner approves). Then `comforge doctor` until `lifecycle.ready` is `true`. Then a specification, then `start`. |
| Existing (brownfield) | The same configuration commit, merged through your normal review. Then adopt the existing issue (`spec adopt`) or publish a new one. Then adopt the open pull request (`adopt`) or carry its commits over (section 1). |

Add `context/routing.json` (and `context.manifest`) once the paths it routes to exist:
`comforge context check` fails on a path that does not exist yet, by design.

## 1. Carry existing work over (works with the published CLI)

```sh recipe
cat > Makefile <<'EOF'
test:
	@echo "tests pass"
EOF
cat > comforge.config.json <<EOF
{
  "schema": "comforge-config/v1",
  "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin",
                  "apiOrigin": "$COMFORGE_API_ORIGIN" },
  "validation": { "commands": [{ "name": "test", "run": ["make", "test"] }] },
  "specification": { "required": true, "digestScheme": "acme-spec/v1", "markerNamespace": "acme-spec",
                     "publisherName": "Acme Specs", "publishToolName": "acme_create_issue" },
  "completion": { "scheme": "acme-completion/v1", "markerNamespace": "acme-lifecycle",
                  "runner": { "id": "my-agent", "label": "my agent" } },
  "security": { "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
                "credentials": { "source": "env", "variable": "ACME_TOKEN" },
                "authorization": { "mode": "operator" } }
}
EOF
git add Makefile comforge.config.json && git commit -qm "chore: configure comforge" && git push -q origin main
# Work done before adoption, outside the lifecycle:
git checkout -qb feat/widget
printf 'widget:\n\t@echo widget\n' >> Makefile
git commit -qam "feat: widget command" && git push -q origin feat/widget
UNGOVERNED=$(git rev-parse HEAD)
git checkout -q main
cat > spec.md <<'EOF'
Add a `widget` command that prints "widget". (Carried over from the existing feat/widget work.)
EOF
comforge spec publish ACME-180 --title "ACME-180 — widget command" --body-file spec.md --execute --json > spec.json
ISSUE=$(node -p 'require("./spec.json").issueNumber')
comforge start ACME-180 --issue "$ISSUE" --json > start.json
CHECKOUT=$(node -p 'require("./start.json").checkout')
( cd "$CHECKOUT"
  git fetch -q origin feat/widget
  git cherry-pick -x "$UNGOVERNED" >/dev/null
  git commit -q --amend -m "$(git log -1 --format=%B)" -m "Ticket: ACME-180" )
comforge verify ACME-180 --json
```
<!-- recipe-expect: {"json": {"status": "PASS"}} -->

`cherry-pick -x` records the ungoverned source commit in the governed commit, so the history says
where the code came from. Delivery then opens a new pull request from `agent/acme-180`, and a
person closes the old one as superseded. Never write lifecycle state by hand to make the old
branch look governed.

## 2. Adopt a hand-written issue in place

Adopting an issue edits it, so it needs `issues:update` on the base branch. That is an owner
commit, shown here first. The issue was written by hand before Comforge was installed. In this
synthetic world it is created through the REST API with the operator's own token, as a person
or another tool would.

```sh recipe
node -e 'const f="comforge.config.json"; const c=JSON.parse(require("fs").readFileSync(f)); c.security.capabilities.push("issues:update"); require("fs").writeFileSync(f, JSON.stringify(c, null, 2) + "\n")'
git commit -qam "chore: allow adopting hand-written issues" && git push -q origin main
api() { curl -s -X POST -H "Authorization: token $ACME_TOKEN" -H "Content-Type: application/json" "$COMFORGE_API_ORIGIN/repos/acme/widgets/$1" -d "$2"; }
api issues '{"title": "Add a gadget command", "body": "`make gadget` prints gadget."}' > issue.json
ISSUE=$(node -p 'require("./issue.json").number')
comforge spec adopt ACME-181 --issue "$ISSUE" --json > plan.json
node -e 'const p=require("./plan.json"); console.log(JSON.stringify({ executed: p.executed, title: p.adoption.titleKept }))'
```
<!-- recipe-expect: {"json": {"executed": false, "title": "Add a gadget command"}} -->

The dry run prints the digest of the content you are about to adopt. Read the issue, then pass
that digest back. If anyone edits the issue in between, the adoption is refused as `stale`.

```sh recipe
ISSUE=$(node -p 'require("./issue.json").number')
DIGEST=$(node -p 'require("./plan.json").adoption.originalContentDigest')
comforge spec adopt ACME-181 --issue "$ISSUE" --expect-content-digest "$DIGEST" --execute --json > adopted.json
node -e 'const a=require("./adopted.json"); console.log(JSON.stringify({ executed: a.executed, sameIssue: a.issueNumber === require("./issue.json").number }))'
```
<!-- recipe-expect: {"json": {"executed": true, "sameIssue": true}} -->

- **What it writes:** first a provenance comment, with the original content's SHA-256, the actor
  and the authorization mode. Then the issue body, now wrapped in the specification layout with a
  digest marker. The title is unchanged, and GitHub's edit history keeps the original.
- **Refused:**
  - content edited since the dry run (`stale`);
  - an issue that already carries another ticket's specification (`conflict`);
  - a closed issue, a pull request, or an empty body.
- **Rerun:** replays, and finishes a partial run.
- **Execution:** adoption never authorizes executing the specification.

## 3. Adopt an open pull request in place

The pull request below was also opened by hand, from a branch of this repository.

```sh recipe
ISSUE=$(node -p 'require("./issue.json").number')
api() { curl -s -X POST -H "Authorization: token $ACME_TOKEN" -H "Content-Type: application/json" "$COMFORGE_API_ORIGIN/repos/acme/widgets/$1" -d "$2"; }
git checkout -qb feat/gadget
printf 'gadget:\n\t@echo gadget\n' >> Makefile
git commit -qam "feat: gadget command" && git push -q origin feat/gadget && git checkout -q main
api pulls '{"title": "Gadget command", "head": "feat/gadget", "base": "main", "body": "Adds make gadget."}' > pr.json
PR=$(node -p 'require("./pr.json").number')
HEAD=$(git rev-parse origin/feat/gadget)
comforge adopt ACME-181 --issue "$ISSUE" --pr "$PR" --expect-head "$HEAD" --json > adopt-plan.json
comforge adopt ACME-181 --issue "$ISSUE" --pr "$PR" --expect-head "$HEAD" --execute --json > adopt.json
node -e 'const a=require("./adopt.json"); console.log(JSON.stringify({ executed: a.executed, branch: a.branch, ungoverned: a.adoption.ungovernedCommits }))'
```
<!-- recipe-expect: {"json": {"executed": true, "branch": "feat/gadget", "ungoverned": 1}} -->

Then validate and deliver as usual. Delivery updates the same pull request:

```sh recipe
PR=$(node -p 'require("./pr.json").number')
CHECKOUT=$(node -p 'require("./adopt.json").checkout')
comforge verify ACME-181 --json > verify.json
cat > result.json <<EOF
{ "contract": "acme-completion/v1", "issueType": "implementation", "outcome": "completed",
  "sourceRevision": "$(git -C "$CHECKOUT" rev-parse HEAD)", "execution": { "runner": "my-agent", "model": "none" },
  "summary": "ACME-181 done.", "sections": { "changed_behavior": "See the diff." },
  "findings": [], "changedArtifacts": [], "evidence": [],
  "validation": [{ "gate": "test", "command": "make test", "status": "PASS" }],
  "limitations": [], "nextSteps": [] }
EOF
comforge deliver ACME-181 --title "Gadget command" --result result.json --execute --json > deliver.json
node -e 'const d=require("./deliver.json"); console.log(JSON.stringify({ delivery: d.delivery, samePullRequest: d.stages.publish.pullRequest.number === Number(process.argv[1]) }))' "$PR"
```
<!-- recipe-expect: {"json": {"delivery": "complete", "samePullRequest": true}} -->

- **What it binds:** a new initiative on the pull request's own branch, bound to its exact head,
  this repository, the trusted base and the verified specification.
- **What `adopt` writes:** local state and an isolated checkout only, with no GitHub write.
- **The ungoverned boundary:** the commits up to the adopted head were made outside the lifecycle
  and stay labelled so. `status`, the pull request body and the completion record all say so.
  `verify` requires the `Ticket:` trailer only on later commits, and the adopted head is not
  validated until `verify` runs on it.
- **Delivery:** updates the same pull request, keeping its title and its earlier description
  (below the governed summary, hidden comments removed). It never opens a second one.
- **Refused:**
  - forks;
  - closed pull requests, or ones targeting another base;
  - a head other than `--expect-head`;
  - an edited specification;
  - a ticket or branch that already has an initiative.
- **After adoption:** an outside push to the branch makes `publish` refuse until you reconcile
  it with `revise`.

## Errors you may meet

| Code | Cause | Fix |
|---|---|---|
| `config-missing` | the base branch does not exist yet, or has no configuration | follow the `bootstrap` steps in the error; push the configuration commit |
| `specification-invalid` | `start --issue N` on a hand-written issue | `spec adopt` it, or publish a new specification |
| `config-invalid` naming `issues:create` / `issues:update` | the capability is not granted on the base branch | an owner decision; never weaken `specification.required` instead |
| `not-found` "is not an initiative branch" | `revise` on a pull request that never joined the lifecycle | `adopt` it, or carry its commits over (section 1) |
| `stale` | the issue, pull request head or specification changed since you looked | review the current state and rerun the dry run |

## Side effects and cleanup

- **Writes:**
  - section 1: one issue, one branch push, one pull request, one comment;
  - section 2: one comment and one issue body edit;
  - section 3: local state and a checkout until delivery.
- **After the merge:** `comforge cleanup <PR> --execute` removes the checkout. It never deletes an
  adopted pull request's branch, which existed before the lifecycle.
- **Security:** the trusted configuration is read only from the base branch, and nothing in this
  recipe changes a capability, `specification.required` or the authorization mode.
