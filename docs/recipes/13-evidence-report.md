# Recipe 13 — a deterministic evidence report

<!-- recipe: {"world": "github"} -->

> **Guide:** [verify evidence](../guides/verify-evidence.md); this page writes a report from the recorded facts. This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

An agent writes the report for its work, but not the facts in it. `comforge report` records what
Git and the lifecycle know about the candidate commit, generates the report's factual tables from
those observations, hashes the report and its evidence into a manifest, and verifies all of it
later. The agent writes only the narrative. `@comforge/cli` 0.19.0 (published). Everything is
local: nothing is published, and a report that verifies is not an approval.

**Prerequisites**
- [Recipe 1](01-first-governed-initiative.md)'s setup, with `"evidence": { "reportDir": "docs/comforge" }`
  in the configuration.

**How this page is tested.** CI runs every `sh` block below in a throwaway clone whose GitHub
is a local synthetic server (`acme/widgets`), with the published CLI, under Node.js and Bun.

## 1. An initiative with a validated commit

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
  "evidence": { "reportDir": "docs/comforge" },
  "security": { "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
                "credentials": { "source": "env", "variable": "ACME_TOKEN" },
                "authorization": { "mode": "operator" } }
}
EOF
git add Makefile comforge.config.json && git commit -qm "chore: configure comforge" && git push -q origin main
printf 'Add a widget command.\n' > spec.md
comforge spec publish ACME-301 --title "ACME-301 — widget command" --body-file spec.md --execute --json > spec.json
comforge start ACME-301 --issue "$(node -p 'require("./spec.json").issueNumber')" --json > start.json
CHECKOUT=$(node -p 'require("./start.json").checkout')
( cd "$CHECKOUT"
  printf 'widget:\n\t@echo widget\n' >> Makefile
  git add Makefile && git commit -qm $'feat: widget command\n\nTicket: ACME-301' )
comforge verify ACME-301 --json
```
<!-- recipe-expect: {"json": {"status": "PASS"}} -->

Lifecycle commands, `report` included, run from your primary clone; the report and its evidence
are written into the initiative's checkout.

## 2. Observe, then generate the skeleton

```sh recipe
comforge report observe ACME-301 --json
```
<!-- recipe-expect: {"json": {"validation": "PASS", "wrote": "docs/comforge/evidence/ACME-301/observations.json"}} -->

`observe` refuses a dirty checkout and records the base, commit, tree, changed files and each
validation command's status. A gate that was never recorded is `NOT_RUN`, never a pass.

```sh recipe
comforge report generate ACME-301 --type implementation --title "Widget command" --json
```
<!-- recipe-expect: {"json": {"mode": "created", "problems.0.problem": "section-not-written"}} -->

The skeleton's provenance, validation, not-passed and changed-files tables sit between
`comforge:observed` markers and are generated; every narrative section the `implementation`
type requires starts as a placeholder, so the report is not complete yet.

## 3. Write the narrative, hash, commit, verify

```sh recipe
REPORT="$CHECKOUT/docs/comforge/ACME-301-report.md"
node -e '
  const fs = require("fs"); const f = process.argv[1];
  const text = ["`make widget` prints `widget`.", "Tested only by the Makefile target."];
  let i = 0;
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/^> Not written yet\..*$/gm, () => text[i++]));
' "$REPORT"
comforge report manifest ACME-301 --type implementation --json > /dev/null
( cd "$CHECKOUT" && git add docs && git commit -qm $'docs: ACME-301 report\n\nTicket: ACME-301' )
comforge verify ACME-301 --json > /dev/null
comforge report verify ACME-301 --type implementation --json
```
<!-- recipe-expect: {"exit": 0} -->

`report verify` checks, at `HEAD`, that the committed bytes equal the manifest, the generated
regions equal the observations, every required section is written, the candidate was validated,
and only the report and its evidence changed after the candidate.

## 4. A hand-edited fact is caught

```sh recipe
sed -i.bak 's/| `test` | \*\*PASS\*\* |/| `test` | **PASS** | (all suites) |/' "$REPORT" && rm "$REPORT.bak"
( cd "$CHECKOUT" && git commit -qam $'docs: embellish\n\nTicket: ACME-301' )
comforge report verify ACME-301 --type implementation --json
```
<!-- recipe-expect: {"exit": 1} -->

The edited table no longer equals the observations (and the bytes no longer equal the manifest),
so verification fails and names the problem. To change a fact, change the code, verify again and
regenerate; `generate` replaces only the observed regions and keeps the narrative.

Delivery records one validation gate, taken from the lifecycle ledger. Per-command gates in the
observations are not read by `deliver` yet: list them in the completion result's `validation`.

## Errors

| Code | Cause |
|---|---|
| `not-found` | the command ran outside the primary clone that holds the initiative's state |

`observe` refuses a dirty checkout, and `generate` refuses a hand-written report (one without
observed regions) and leaves it untouched; both name the problem in their JSON output.

## Side effects, security, cleanup

- **Writes:** `observations.json`, the report and `manifest.json` in the checkout, and the commits
  you make. Nothing reaches GitHub. Cleanup: the files go with the checkout
  (`comforge cleanup` after the merge).
- **Security:** the narrative is the author's text and is verified by nothing; only the observed
  regions and the manifest are machine-checked. A verified report is evidence, not an approval.
