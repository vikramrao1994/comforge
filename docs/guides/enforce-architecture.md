<a id="enforce-architecture"></a>

# Block imports that break your architecture

Turn your layering rules ("the UI never imports storage") into a policy file that a command
checks, so an agent's shortcut import fails before it is committed. A rule in a prompt is a
suggestion; a rule that fails the check is not.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/validation ts-morph
npx comforge architecture validate
```

![Terminal recording: the policy passes, an edit makes the UI import storage directly and the check fails with the rule's fix, then the edit goes through the API layer and passes](../assets/demos/architecture-check.svg)

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git.
- **Packages:** `@comforge/cli` 0.18.2, `@comforge/validation` 0.4.0 and its optional peer
  `ts-morph` 28.0.0, the TypeScript analyzer (the output on this page comes from those versions).
- **Repository:** any Git repository with TypeScript or JavaScript source. The examples use three
  directories, `src/ui`, `src/api` and `src/storage`.
- **Side effects:** none. The commands read the working tree and Git, never delete, move or fix a
  file, make no network call and read no credential.
- **Interfaces:** the CLI (below), and `runArchitecture` from `@comforge/validation` in
  TypeScript ([step 4](#in-typescript)), run the same engine. There is no MCP tool for it.

<a id="write-the-rule-once"></a>

## 1. Write the rule

Name each layer, the directory it owns, and which layers it may import. Save it as
`comforge.architecture.json` at the repository root:

```json [comforge.architecture.json]
{
  "schema": "comforge-architecture-policy/v1",
  "analyzers": { "typescript": { "extensions": [".ts"], "tsconfig": "tsconfig.json" } },
  "domains": [
    { "id": "ui", "root": "src/ui", "description": "Rendering only.", "mayImport": ["api"] },
    { "id": "api", "root": "src/api", "description": "The only caller of storage.", "mayImport": ["storage"] },
    { "id": "storage", "root": "src/storage", "description": "Owns the database." }
  ],
  "rules": [
    { "id": "layers", "type": "domain-dependencies", "severity": "error", "remediation": "Call storage through src/api." }
  ]
}
```

The `remediation` is the fix printed with every violation, so write it for the agent that will
read it. Other rule types cover cycles, which module may own a resource (`bun:sqlite`, say) or a
path literal, and unmapped directories: see the
[package reference](../../packages/validation/README.md).

## 2. Validate the whole repository

Check that the code you have today satisfies the policy:

```sh
npx comforge architecture validate
```

```text [output]
comforge architecture: pass — 0 error(s), 0 warning(s), 1 rule(s)
coverage typescript: complete, 3/3 parsed, 0 unresolved, 0 unsupported
```

Commit the policy once it passes. If existing code already breaks a rule, fix it or record a
reasoned exception in the policy first, so later checks report only new violations.

## 3. Check a change before it is committed

`architecture check` checks the staged change. Here an agent makes the UI query storage
directly:

```ts [src/ui/table.ts]
import { query } from "../storage/db.ts";
export const render = () => query("select price from widgets").join("\n");
```

```sh
git add src/ui/table.ts
npx comforge architecture check
```

```text [output]
comforge architecture: fail — 1 error(s), 0 warning(s), 1 rule(s)
ERROR layers src/ui/table.ts:1
  imports "src/storage/db.ts" (runtime import) — ui -> storage is not in ui's mayImport. Rendering only.
  fix: Call storage through src/api.
coverage typescript: complete, 3/3 parsed, 0 unresolved, 0 unsupported
```

The exit status is 1. The failure names the file, the line, the import and your remediation.
Apply the fix, going through the API layer, and check again:

```ts [src/ui/table.ts]
import { prices } from "../api/prices.ts";
export const render = () => ["price", ...prices()].join("\n");
```

```sh
git add src/ui/table.ts
npx comforge architecture check
```

```text [output]
comforge architecture: pass — 0 error(s), 0 warning(s), 1 rule(s)
coverage typescript: complete, 3/3 parsed, 0 unresolved, 0 unsupported
```

<a id="in-typescript"></a>

## 4. Or check from TypeScript

The same rule from your own code: [`examples/typescript/architecture-validation`](../../examples/typescript/architecture-validation/) (`@comforge/validation` 0.5.0 with its optional peer `ts-morph` 28.0.0; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both). The policy is the same data:

<!-- snippet: examples/typescript/architecture-validation/src/policy.ts#policy -->
```ts [src/policy.ts]
/** ui may import api, api may import storage; nothing else crosses a boundary. */
export const policy = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"], tsconfig: "tsconfig.json" } },
  domains: [
    { id: "ui", root: "src/ui", description: "Rendering only.", mayImport: ["api"] },
    {
      id: "api",
      root: "src/api",
      description: "The only caller of storage.",
      mayImport: ["storage"],
    },
    { id: "storage", root: "src/storage", description: "Owns the database." },
  ],
  rules: [
    {
      id: "layers",
      type: "domain-dependencies",
      severity: "error",
      remediation: "Call storage through src/api.",
    },
  ],
};
```

`runArchitecture` validates the working tree against it:

<!-- snippet: examples/typescript/architecture-validation/src/check.ts#check -->
```ts [src/check.ts]
import {
  exitStatus,
  openRepository,
  parseArchitecturePolicy,
  type Report,
  runArchitecture,
} from "@comforge/validation";

/** Validate the whole working tree at `root` against `policyText` (comforge.architecture.json). */
export async function checkArchitecture(root: string, policyText: string): Promise<Report> {
  const loaded = parseArchitecturePolicy(policyText, "comforge.architecture.json");
  return runArchitecture({ repo: openRepository(root), loaded, mode: "validate" });
}

/** One line per error: `<rule id> <path>:<line> <remediation>`. */
export function errors(report: Report): string[] {
  return report.findings
    .filter((f) => f.severity === "error")
    .map((f) => `${f.rule} ${f.path}:${f.line} ${f.remediation ?? f.message}`);
}

export { exitStatus }; // 0 pass, 1 fail, 4 incomplete (an analyzer could not load or parse)
```

The example's scenario makes the same shortcut and reports it:

<!-- snippet: examples/typescript/architecture-validation/src/main.ts#violation -->
```ts [src/main.ts]
// The agent's shortcut: the UI imports storage, skipping the api layer.
project.write(
  "src/ui/view.ts",
  'import { rows } from "../storage/db.ts";\n\nexport const render = () => rows().join(", ");\n',
);
const report = await checkArchitecture(project.root, policyText);
console.log(`after the shortcut: ${report.outcome} (exit ${exitStatus(report)})`);
for (const line of errors(report)) console.log(`  ${line}`);
```

<!-- snippet: examples/typescript/architecture-validation/expected-output.txt -->
```text [expected-output.txt]
baseline: pass (exit 0)
after the shortcut: fail (exit 1)
  layers src/ui/view.ts:1 Call storage through src/api.
after the fix: pass (exit 0)
typescript analyzer: complete, 3/3 files parsed
```

## 5. Run it where every change passes

Comforge does not install the check for you; put it where it runs on every change:

- **Pre-commit hook:** `npx comforge architecture check`. It checks only the staged change and is
  `skipped` (exit 0) when nothing staged touches an architecture-relevant path.
- **`comforge verify`:** list `comforge architecture validate` in `validation.commands` in
  `comforge.config.json`.
- **CI:** run `npx comforge architecture validate` in a job on pull requests and make it a
  required check. Add `--json` for a deterministic `comforge-validation-report/v1` report.

```yaml [.github/workflows/architecture.yml]
permissions:
  contents: read
jobs:
  architecture:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<full commit SHA> # v5
        with:
          persist-credentials: false
      - run: npm ci
      - run: npx comforge architecture validate
```

`comforge hygiene` checks the repository itself with the same `check` and `validate` modes:
protected paths, references that must resolve, archived files nothing may import, exact version
pins. It reads its own policy, `comforge.hygiene.json`.

## Verify the analyzer saw every file

A pass is only as good as the facts behind it. Read the `coverage` line of any run:

```text [output]
coverage typescript: complete, 3/3 parsed, 0 unresolved, 0 unsupported
```

`complete` with every file parsed means each import was resolved and judged. If the analyzer
cannot run, the result is `incomplete`, exit 4, never a pass. Without `ts-morph` installed:

```text [output]
comforge architecture: incomplete — 0 error(s), 0 warning(s), 1 rule(s)
  incomplete: analyzer typescript is unavailable: the TypeScript analyzer needs the optional peer "ts-morph" (install ts-morph@^28)
coverage typescript: unavailable, 0/0 parsed, 0 unresolved, 0 unsupported
```

## What "enforced" means here

- The check runs where you put it: a hook, CI, or both. Comforge doesn't install it for you.
- **Missing facts never pass.** An analyzer that can't load, a parse failure or (if your policy
  says so) an unresolved import makes the run `incomplete`, exit 4. In the next release (not in
  the published 0.5.0), so does an analyzer named in `coverage.require` that the policy does not
  configure, in `check` as well.
- A rule restricts what it names. `restricted-dependency` restricts a whole package. The
  `symbol-usage` rule (next release, Go) restricts members such as `os.StartProcess` and leaves
  `os.Stdin` allowed. Neither is a sandbox or a compiler: wrappers in other packages, reflection
  and dataflow are outside them. See the
  [package reference](../../packages/validation/README.md#package-members-symbol-usage).
- The engines read; they never delete, move or fix a file.
- Analysis is built in for TypeScript/JavaScript, Go (published in 0.5.0) and, bounded, for
  Rust; see the [Go clean-architecture example](../../examples/go-clean-architecture). For another language,
  hand in a dependency graph you produce; it stays diagnostic unless your policy trusts its
  producer. There is no universal language analysis.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| exit 1, `ERROR <rule> <path>:<line>` | a violation of an `error` rule | apply the printed `fix`; change the policy only in its own reviewed change |
| exit 4, `analyzer typescript is unavailable` | `ts-morph` is not installed | `npm install --save-dev --save-exact ts-morph` |
| exit 4, `analyzer go is unavailable` | `web-tree-sitter` or `tree-sitter-go` is not installed (Go needs 0.5.0 or later) | `npm install --save-dev --save-exact web-tree-sitter tree-sitter-go` |
| `coverage/unsupported-syntax`: "not built: no declared build profile …" (Go) | the file is excluded by `//go:build`, its `_GOOS` name or cgo under every declared profile | add the profile that builds it to `analyzers.go.profiles`, or acknowledge it in `coverage.acknowledged` with a reason |
| `coverage/unresolved-imports`: "no required module provides it" or "belongs to the nested module" (Go) | the import's module is not in `go.mod` `require`, not in `go.work` `use`, or is a nested module the importer does not require | add the `require` (and a local `replace`, or the module to `go.work`), as the go command needs too |
| `coverage/unsupported-syntax`: "replaced by a directory outside the repository" (Go) | a `replace` points outside the repository, which is never read | move the module into the repository, or acknowledge the gap with a reason |
| exit 4, `required analyzer go is not configured` (next release) | `coverage.require` names an analyzer `analyzers` does not configure | add `"analyzers": { "go": {} }`; never drop the id from `require` to pass |
| exit 4, `incomplete`, any other reason | a parse failure, or unresolved imports your policy marks `incomplete` | fix the file or the import; see [repository policy](../concepts/repository-policy.md#a-clean-result-means-complete-facts) |
| exit 2, `config-missing`: "no architecture policy at comforge.architecture.json" | no policy at the repository root | save `comforge.architecture.json`, or pass `--policy PATH` |
| `skipped`: "no staged change touches an architecture-relevant path" | `check` sees only staged files | `git add` the change, or run `validate` |
| exit 2 or 3 on any `architecture` command | `@comforge/validation` is missing, failed to load or is incompatible with this CLI | `npm install --save-dev --save-exact @comforge/validation` |

Every other code: [errors](../reference/errors.md).

## Next steps

- How the policies, analyzers and supplied graphs fit together:
  [repository policy](../concepts/repository-policy.md).
- Every `architecture` and `hygiene` command and flag: [CLI reference](../reference/cli.md#repository-policy).
- The [recorded demo](../demos/architecture-check.md),
  [a TypeScript, Rust and Go example](../../examples/validation-consumer) and the
  [Go clean-architecture example](../../examples/go-clean-architecture).
