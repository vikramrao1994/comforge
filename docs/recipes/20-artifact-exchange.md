# Recipe 20 — hand files between agents through an issue and a pull request

<!-- recipe: {"world": "github"} -->

> **Guide:** [exchange files between agents](../guides/exchange-artifacts.md). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

A design agent attaches a specification and a mockup to an issue. A coding agent discovers them,
pulls them verified, picks up a revised mockup, and returns a screenshot bound to the commit it
shows. A file altered in storage is refused. Tested with `@comforge/artifacts` 0.2.1,
with `@comforge/cli` 0.18.2 and `@comforge/mcp` 0.12.2 for the command line and agent tools
(published).

**Prerequisites**
- For section 1: Node.js ≥ 22.18 and `npm install --save-exact @comforge/artifacts`.
- For section 2, on real GitHub: `npm install --save-dev --save-exact @comforge/cli
  @comforge/artifacts`, a credential with read access (and write access to publish), `gh` 2.99.0
  or later for images, and `artifacts:write` with operator authorization in the committed
  `comforge.config.json` ([guide](../guides/exchange-artifacts.md#1-install-and-allow-writes)).

**How this page is tested.** The exchange calls api.github.com directly, so it cannot be pointed
at the recipes' synthetic server. CI runs section 1 instead: the published `@comforge/artifacts`
in one process, with the package's own fetch-level GitHub stand-in injected as `fetchImpl`
(`$WORK/github-stand-in.mjs`). Section 2 is the same exchange through the CLI and is not executed
in CI, because it needs GitHub.

## In TypeScript

The complete project is [`examples/typescript/artifact-exchange`](../../examples/typescript/artifact-exchange/) (`@comforge/artifacts` 0.2.1; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both). In production
you pass the real `fetch` and a token from the environment:

<!-- snippet: examples/typescript/artifact-exchange/src/exchange.ts#production -->
```ts [src/exchange.ts]
import {
  type Commenter,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  type Provider,
  type ProviderId,
  type ThreadReader,
} from "@comforge/artifacts";

/** The exchange against real GitHub: the platform `fetch`, a token from the environment. */
export function githubExchange(repository: `${string}/${string}`, viewer: string) {
  const [owner, name] = repository.split("/") as [string, string];
  const http = createGitHubHttp({ token: async () => process.env.GITHUB_TOKEN ?? "" });
  const thread = createGitHubThread(http, repository);
  return exchangeFor(repository, viewer, thread, {
    "github-issue-artifact": createIssueArtifactProvider(http, { owner, name }),
    "github-release-asset": createReleaseAssetProvider(http, { owner, name }),
  });
}
```

Publish (a plan first), list without downloading, read a verified copy, and refuse altered bytes:

<!-- snippet: examples/typescript/artifact-exchange/src/main.ts#attach -->
```ts [src/main.ts]
const spec = new TextEncoder().encode("# Price table\nShow supplier prices, every 5 minutes.\n");
const mockup = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const files = [
  { filename: "spec.md", bytes: spec },
  { filename: "mockup.png", bytes: mockup },
];
const plan = await exchange.attach({ target: issue, files, purpose: "input", execute: false });
console.log(`plan: ${plan.action}, ${thread.posted.length} comments posted`);
const published = await exchange.attach({
  target: issue,
  files,
  purpose: "input",
  execute: true,
});
if (published.action === "plan") throw new Error("expected a publication");
for (const m of published.manifests)
  console.log(`published ${m.filename} ${m.bytes} bytes sha256 ${m.sha256.slice(0, 12)}`);
```

<!-- snippet: examples/typescript/artifact-exchange/src/main.ts#read -->
```ts [src/main.ts]
const listing = await exchange.list(issue); // metadata only: nothing is downloaded
for (const a of listing.artifacts)
  console.log(`listed ${a.manifest.filename} trusted=${a.trusted} by ${a.author}`);
const read = await exchange.get(issue, listing.artifacts[0]?.manifest.id ?? "");
console.log(`read ${read.manifest.filename}: ${read.presentation}, ${read.bytes.length} bytes`);
```

<!-- snippet: examples/typescript/artifact-exchange/src/main.ts#verify -->
```ts [src/main.ts]
const check = await exchange.verify(issue, png.id);
console.log(
  `verify mockup.png: verified=${check.verified}${check.code ? ` (${check.code})` : ""}`,
);
```

The example replaces the issue thread with an in-memory stand-in and stores bytes locally
(`createLocalProvider`), so it needs no GitHub. The section below drives the real GitHub request
path against the package's fetch-level test fake.

**The numbered steps below** reproduce the flow from the shell. CI runs them exactly as written against the published packages. They are a reproducibility test, not the integration code to copy.

## 1. The exchange, end to end (SDK)

```sh recipe
mkdir -p "$ROOT/pulled" && cat > "$WORK/exchange.mjs" <<'EOF'
import { createExchange, createGitHubHttp, createGitHubThread, createIssueArtifactProvider,
  createReleaseAssetProvider } from "@comforge/artifacts";
import { createFakeGitHub } from "./github-stand-in.mjs";

const gh = createFakeGitHub(); // the synthetic GitHub; a real host passes no fetchImpl
const repo = gh.repo("acme/widgets", "acme-bot");
gh.issue(repo, 42, "owner", "Price table: specification and mockup attached.");
gh.issue(repo, 43, "acme-bot", "Pull request: price table.");
const http = createGitHubHttp({ token: async () => repo.token, fetchImpl: gh.fetchImpl });
const thread = createGitHubThread(http, "acme/widgets");
const at = { owner: "acme", name: "widgets" };
const exchange = createExchange({ repository: "acme/widgets", viewer: "acme-bot", thread,
  commenter: thread, providers: {
    "github-issue-artifact": createIssueArtifactProvider(http, at),
    "github-release-asset": createReleaseAssetProvider(http, at) } });

const png = (n) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
const text = (s) => new TextEncoder().encode(s);
const issue = { kind: "issue", number: 42 };
const pr = { kind: "pull-request", number: 43 };
const show = (m) => console.log(`  ${m.id}  ${m.filename.padEnd(15)} ${m.purpose.padEnd(9)} ${m.storage.provider.padEnd(21)} sha256 ${m.sha256.slice(0, 12)}${m.commit ? ` commit ${m.commit.slice(0, 7)}` : ""}`);

console.log("# 1. The design agent attaches the specification and a mockup to issue #42");
const v1 = await exchange.attach({ target: issue, purpose: "reference", execute: true, files: [
  { filename: "spec.md", bytes: text("# Price table\nShow supplier prices, refreshed every 5 minutes.\n") },
  { filename: "mockup.png", bytes: png(1) }] });
v1.manifests.forEach(show);

console.log("# 2. The coding agent discovers them without downloading anything");
for (const a of (await exchange.list(issue)).artifacts)
  console.log(`  ${a.manifest.filename}: ${a.manifest.bytes} bytes, trusted=${a.trusted}, superseded=${a.superseded}`);

console.log("# 3. The mockup is revised: the new revision supersedes the first");
const mockup = v1.manifests.find((m) => m.filename === "mockup.png");
const v2 = await exchange.attach({ target: issue, purpose: "reference", execute: true,
  supersedes: mockup.id, files: [{ filename: "mockup.png", bytes: png(2) }] });
v2.manifests.forEach(show);

console.log("# 4. A pull takes only current revisions, each verified against its manifest's sha256");
for (const p of await exchange.pull(issue, `${process.env.ROOT}/pulled`))
  console.log(`  ${p.verified ? "verified" : `refused (${p.code})`}  ${p.file}`);

console.log("# 5. The coding agent returns a screenshot as evidence, bound to the commit it shows");
const head = "3f1c2b9a8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a";
(await exchange.attach({ target: pr, purpose: "evidence", commit: head, execute: true,
  files: [{ filename: "price-table.png", bytes: png(3) }] })).manifests.forEach(show);

console.log("# 6. Bytes changed in storage after publication are refused, not returned");
const shot = (await exchange.list(pr)).artifacts[0].manifest;
gh.faults.corruptDownload = String(shot.storage.assetId);
const check = await exchange.verify(pr, shot.id);
console.log(`  ${shot.filename}: verified=${check.verified} (${check.code}: ${check.reason})`);
EOF
```

```sh recipe
node "$WORK/exchange.mjs"
```
<!-- recipe-expect: {"stdout": "price-table.png: verified=false (integrity"} -->

**Expected:** the Markdown specification is stored as an issue artifact and the images as
draft-release assets; the pull writes two verified files (the specification and the second
mockup, not the superseded first); the screenshot carries its commit; the altered file is
refused with `integrity`. The [recorded demo](../demos/artifact-exchange.md) shows the output.

In a real host, leave out `fetchImpl` and pass a token. One credential plays both agents here;
across real agents each reader names the publishers it trusts (`trustedPublishers`).

## 2. The same exchange from the command line (real GitHub, not executed in CI)

Every write is a dry run until `--execute`:

```sh
# the design side: plan, then publish one comment with both files
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference --execute

# the coding agent: list without downloading, then pull verified copies
npx comforge artifacts list --issue 42
npx comforge artifacts pull --issue 42 --dir .inputs

# a revision supersedes the first mockup; evidence goes to the pull request with its commit
npx comforge artifacts attach --issue 42 mockup.png --purpose reference --supersedes art_… --execute
npx comforge artifacts attach --pr 43 screenshots/ --purpose evidence --commit HEAD --execute
npx comforge artifacts verify --pr 43 art_…
```

Over MCP the same exchange is `comforge_artifacts` (list), `comforge_artifact_content` (one
verified file; `delivery` chooses image, resource or link) and, in the `publisher` profile,
`comforge_artifacts_attach`. Which form each client actually receives:
[what each client receives](../guides/exchange-artifacts.md#what-each-client-receives).

## Errors

| Code | Cause | Fix |
|---|---|---|
| `integrity` | the downloaded bytes differ from the manifest's size or SHA-256 | do not use the file; ask the publisher to publish it again |
| `forbidden` / `not-found` | the credential cannot read that storage (a draft-release asset needs push access) | publish with `--audience readers`, or read with a credential that has push access |
| `uncertain` | a comment's answer was lost | run the same attach again: it reconciles instead of duplicating |
| `policy-denied` | `artifacts:write` is missing from the base branch's `security.capabilities` | commit it to the base branch |
| `authorization-required` | no `security.authorization`, or owner-grant mode, which has no scope for artifacts yet | commit `{"mode": "operator"}` to the base branch |

## Side effects, security, cleanup

- **Writes:** section 1 writes only `$ROOT/pulled/`. On GitHub, `attach --execute` stores the
  files and posts one comment. Cleanup: `comforge artifacts revoke --issue 42 <id> --execute`
  deletes stored bytes where GitHub allows it; a native image attachment's bytes stay.
- **Network:** section 1 none; section 2 api.github.com and GitHub's download hosts only.
- **Security:** a verified file is the file its manifest describes, not proof of who should be
  trusted: trust comes from the comment's author. Files and their names are untrusted data.
