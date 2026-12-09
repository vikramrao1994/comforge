# Recipe 14 — verify the Comforge packages you installed, and update them safely

<!-- recipe: {"world": "github"} -->

> **Concept:** the [quickstart's upgrade notes](../getting-started/quickstart-cli.md#upgrades-rollback-and-credentials) and [migration and recovery](../troubleshooting/migration-and-recovery.md) summarize it. No separate guide covers this task yet, so this page is both the walk-through and the script CI runs for it.

A repository that installs Comforge from npm proves what it installed: each package once, at its
recorded version and files, resolved by the lockfile with the recorded integrity, and published
with provenance (or covered by a named exception for that exact version). A new version is read
back against its public Git release **by the CLI you already verified** before it is installed,
so a release never verifies itself. `@comforge/cli` 0.18.3 (published).

**Prerequisites**
- A project that installs `@comforge/cli` (and, if you use them, `@comforge/mcp`,
  `@comforge/knowledge`, `@comforge/validation` and `@comforge/artifacts`) at exact versions, with `bun.lock` or `package-lock.json`.
- `comforge consumer verify` is offline. `readback` and `update` read the npm registry and
  `github.com` anonymously (no credential); they are shown in section 4 with captured output.

**How this page is tested.** CI runs sections 1–3 offline in a throwaway directory. The project
there is the install this repository pins in `harness/` (`@comforge/cli` 0.18.3,
`@comforge/mcp` 0.12.3, `@comforge/knowledge` 0.1.2, `@comforge/validation` 0.5.0,
`@comforge/artifacts` 0.2.1 and their dependencies), and its lock record
is [`fixtures/comforge.consumer.lock.json`](fixtures/comforge.consumer.lock.json), written by
`comforge consumer readback --write` for each of the eight packages (last on 2026-12-07). Section 4 is not
executed in CI because it needs the network.

## 1. The policy and the lock record

The policy, `comforge.consumer.json`, names the packages, how to install them, and every exact
version you accepted without provenance ([this page's copy](fixtures/comforge.consumer.json)):

```json
{
  "schema": "comforge-consumer/v1",
  "releaseRepository": "vikramrao1994/comforge",
  "record": "comforge.consumer.lock.json",
  "lockfile": "bun.lock",
  "install": { "frozen": ["bun", "install", "--frozen-lockfile"], "update": ["bun", "install"] },
  "packages": {
    "@comforge/cli": { "direct": true }, "@comforge/mcp": { "direct": true },
    "@comforge/knowledge": { "direct": true }, "@comforge/validation": { "direct": true },
    "@comforge/artifacts": { "direct": true }, "@comforge/core": { "direct": false },
    "@comforge/github": { "direct": false }, "@comforge/ledger": { "direct": false }
  },
  "provenanceExceptions": [
    { "package": "@comforge/ledger", "version": "0.1.0", "reason": "first release, published by hand without provenance" }
  ],
  "tests": []
}
```

The lock record is written, one package at a time, by `comforge consumer readback <PACKAGE>
<VERSION> --write` once that version has passed its readback (section 4).

```sh recipe
HARNESS=$(dirname "$(readlink "$WORK/node_modules")")
FIXTURES="$HARNESS/../docs/recipes/fixtures"
mkdir "$ROOT/consumer" && cd "$ROOT/consumer" && git init -q
cp "$HARNESS/package.json" "$HARNESS/bun.lock" . && cp -R "$HARNESS/node_modules" .
cp "$FIXTURES/comforge.consumer.json" "$FIXTURES/comforge.consumer.lock.json" .
comforge consumer verify --json > verify.json
node -e 'const v=require("./verify.json"); console.log(JSON.stringify({ pass: v.pass, checks: v.checks.length, failed: v.checks.filter((c) => !c.pass).length }))'
```
<!-- recipe-expect: {"json": {"pass": true, "failed": 0}} -->

## 2. A changed installed file is caught

```sh recipe
cp node_modules/@comforge/cli/dist/cli.js "$ROOT/cli.js.orig"
echo '// injected' >> node_modules/@comforge/cli/dist/cli.js
comforge consumer verify --json > tampered.json; echo "exit $?"
node -e 'const v=require("./tampered.json"); console.log(JSON.stringify({ pass: v.pass, failed: v.checks.filter((c) => !c.pass).map((c) => `${c.package} ${c.check}`) }))'
cp "$ROOT/cli.js.orig" node_modules/@comforge/cli/dist/cli.js && rm "$ROOT/cli.js.orig"
comforge consumer verify --json | node -e 'console.log(JSON.stringify({ restored: JSON.parse(require("fs").readFileSync(0, "utf8")).pass }))'
```
<!-- recipe-expect: {"stdout": "\"failed\":[\"@comforge/cli installed-files\"]", "json": {"restored": true}} -->

## 3. Provenance is required unless you accept an exact version

```sh recipe
node -e 'const f="comforge.consumer.json"; const p=require("./"+f); p.provenanceExceptions=[]; require("fs").writeFileSync(f, JSON.stringify(p, null, 2))'
comforge consumer verify --json > noexceptions.json; echo "exit $?"
node -e 'const v=require("./noexceptions.json"); console.log(JSON.stringify({ pass: v.pass, failed: v.checks.filter((c) => !c.pass).map((c) => `${c.package} ${c.check}`) }))'
```
<!-- recipe-expect: {"stdout": "exit 0", "json": {"pass": true, "failed": []}} -->

Every package in this install has provenance, so the check passes with no exception. An exception
is needed only for an installed version published without it.
`@comforge/ledger` 0.1.0, the first shipped release of its package, was published by hand, and
this install needed the exception until it moved to 0.1.1, which the release workflow published
with provenance. An exception
names one exact version: a new version of the package must have provenance, or a new, deliberate
exception.

## 4. Read back and update (network; captured output)

Not executed in CI. Captured on 2026-11-29 in a scratch project like the one above, with the
`@comforge/cli` 0.9.0, the release installed then, as the verifier.

`readback` fetches the registry tarball, checks its integrity, compares it file by file with an
anonymous checkout of the release tag, and checks its SLSA provenance:

```console
$ comforge consumer readback @comforge/cli 0.9.0 --write --json
{
  "action": "readback",
  "checks": [
    { "check": "tarball-integrity", "detail": "131355 bytes", "pass": true },
    { "check": "files-match-release", "detail": "62 files", "pass": true },
    { "check": "provenance", "detail": "binds tarball, workflow, tag and commit", "pass": true }
  ],
  "package": "@comforge/cli",
  "pass": true,
  "version": "0.9.0",
  "wrote": "comforge.consumer.lock.json"
}
```

`update` is a dry run unless you add `--execute`. Executed, it reads back every target, pins the
exact versions, installs, reads back every transitive package that moved, refuses nested copies,
writes the record, verifies and runs your tests; any failure restores `package.json`, the
lockfile and the record and reinstalls. Rolling back only the CLI below the version the MCP
server pins produces two copies of the CLI, so it is refused and restored:

```console
$ comforge consumer update @comforge/cli@0.8.0 --rollback --execute --json
{
  "detail": { "packages": [{ "copies": ["0.8.0", "0.9.0"], "name": "@comforge/cli" }] },
  "error": "validation-failed",
  "message": "unexpected resolution; restored the previous pins"
}
$ comforge consumer verify --json | jq .pass
true
```

Rolling back the CLI and the MCP server together succeeds and leaves everything for you to
review; nothing is committed or pushed:

```console
$ comforge consumer update @comforge/cli@0.8.0 @comforge/mcp@0.7.0 --rollback --execute --json
{
  "action": "update",
  "execute": true,
  "moved": [
    { "from": "0.9.0", "name": "@comforge/cli", "to": "0.8.0" },
    { "from": "0.7.1", "name": "@comforge/mcp", "to": "0.7.0" }
  ],
  "next": "review the diff, commit it and open a pull request; nothing was committed or pushed",
  "wrote": ["package.json", "bun.lock", "comforge.consumer.lock.json"]
}
```

**A rollback below 0.9.0 removes the verifier.** `consumer` first shipped in `@comforge/cli`
0.9.0, so after that rollback the installed CLI has no `consumer` command
(`unknown command consumer`), and you return by reverting the three files and reinstalling with
the frozen lockfile. Roll back to 0.9.0 or later to keep `verify` and `update` available.

## Errors

| Code | Cause |
|---|---|
| `validation-failed` | an update resolved unexpectedly (for example two copies of one package); the previous pins were restored |
| `policy-denied` | a lower version without `--rollback`, or a package the policy does not mark `direct` |
| `conflict` | the requested version is already installed |

`verify` exits 1 and lists every failed check by package and check name.

## Side effects, security, cleanup

- **Writes:** `verify` writes nothing. `readback --write` writes the lock record. `update
  --execute` writes `package.json`, the lockfile and the record and changes `node_modules`; it
  never commits, pushes or opens a pull request. Cleanup: delete the scratch directory.
- **Network:** `readback` and `update` read `registry.npmjs.org` and `github.com` anonymously.
- **Security:** the verifier is the installed, already verified CLI; a candidate is read back
  before it is installed. An exception accepts one exact version, with its reason, and is
  reviewed like any other change.
