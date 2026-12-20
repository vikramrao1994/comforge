# Exchange files between agents

Hand a specification, mockups or screenshots from one agent to another through the issue or
pull request both already share, with a manifest per file, so whoever reads a file can check it
is exactly what was published. Reading needs only read access:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/artifacts
npx comforge artifacts list --issue 42                  # manifests; nothing is downloaded
npx comforge artifacts pull --issue 42 --dir .inputs    # every current file, verified
```

![Terminal recording: one agent attaches a specification and a mockup to an issue, another discovers them, a revision supersedes the first mockup, a pull verifies every file, a screenshot is returned bound to its commit, and a file altered in storage is refused](../assets/demos/artifact-exchange.svg)

<sub>Real output of the published `@comforge/artifacts` against a synthetic GitHub.
[Transcript and what it shows](../demos/artifact-exchange.md).</sub>

## Before you begin

- **Runtime and packages:** Node.js 22.18 or later, or Bun 1.4 or later, with `@comforge/cli`
  0.18.2 and `@comforge/artifacts` 0.2.1.
- **What was run for this page.** The TypeScript path (step 4) ran against the published package
  with in-memory and fetch-level stand-ins for GitHub; CI installs it from npm and runs it on
  Node.js and Bun. The `comforge artifacts` commands that talk to GitHub (steps 2 and 3) need a
  real repository and are not executed in CI; only `artifacts inspect`, which is local, was run.
- **Reading** needs read access to the repository, with the credential the configuration names
  (`security.credentials`: an environment variable or `gh auth token`).
- **Writing** needs two owner decisions in the committed configuration (step 1): the
  `artifacts:write` capability, which is never a default, and an authorization mode. In operator
  mode the configured credential decides. In owner-grant mode (cli 0.27.0+, core 0.6.0+) each
  attachment needs an owner-signed `publish-artifacts` grant for its exact batch: see
  [owner-grant attachments](#owner-grant-attachments). Revoking and pruning stay operator-only.
- **Images and videos** are posted as native comment attachments through the GitHub CLI (`gh`
  2.99.0 or later); `--no-native` stores them as release assets instead.
- **Network and writes:** api.github.com and GitHub's download hosts only. `attach --execute`
  stores the files and posts one comment; `pull` writes files into the directory you name.
- **Interfaces:** the CLI below; over MCP, `comforge_artifacts`, `comforge_artifact_content`
  and, in the `publisher` profile, `comforge_artifacts_attach`
  ([what each client receives](#what-each-client-receives)); and the TypeScript SDK (step 4).

## 1. Install and allow writes

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/artifacts
```

To publish, add the capability and an authorization mode to `comforge.config.json`:

```json [comforge.config.json]
"security": {
  "authorization": { "mode": "operator" },
  "capabilities": ["artifacts:write"]
}
```

Both are read from the base branch, never from the working tree, so commit them there first.

## 2. Publish, discover, pull

Check a file locally first. `inspect` reports its size, SHA-256 and type, and contacts nothing:

```sh
npx comforge artifacts inspect spec.md
```

```text [output]
comforge artifacts
  file: spec.md
  bytes: 53
  sha256: beaaa5e03a357024f6a2745422e14f21ee4ff1e4f6dfb65426fa21bd6148ed2f
  classification: {"mime":"text/markdown","cls":"text","utf8":true,"mismatch":false}
  archive: null
```

Every write prints its plan first and stores nothing without `--execute`:

```sh
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference            # the plan
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference --execute  # one comment
```

The other agent lists the manifests, then pulls the files:

```sh
npx comforge artifacts list --issue 42
npx comforge artifacts pull --issue 42 --dir .inputs
```

A pull writes each file as `<id>-<name>`, never overwrites, and refuses a file whose size or
SHA-256 differs from its manifest. Rerunning an interrupted attach finds the comment it already
posted and completes it, instead of posting a second one.

## 3. Return evidence, revise

```sh
npx comforge artifacts attach --pr 43 screenshots/ --purpose evidence --commit HEAD --execute
npx comforge artifacts attach --issue 42 mockup-v2.png --purpose reference --supersedes art_… --execute
```

`--commit` binds the manifest to a full commit SHA, so a reviewer can tell a screenshot of the
delivered head from one of an earlier revision. A file that supersedes another makes `pull`
skip the earlier one. Run each without `--execute` first to see its plan.

<a id="in-typescript"></a>

## 4. Or exchange files from TypeScript

The same exchange from your own code. The complete project is
[`examples/typescript/artifact-exchange`](../../examples/typescript/artifact-exchange/)
(`@comforge/artifacts` 0.2.1). Against real GitHub you pass the platform `fetch` and a token
from the environment:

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

`exchangeFor`, which wires the providers into `createExchange`, is defined in the same file,
[`src/exchange.ts`](../../examples/typescript/artifact-exchange/src/exchange.ts). The example
itself replaces the issue thread with an in-memory stand-in and stores bytes
locally (`createLocalProvider`), so it runs without GitHub. Publish, a plan first:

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

List without downloading, and read one file verified:

<!-- snippet: examples/typescript/artifact-exchange/src/main.ts#read -->
```ts [src/main.ts]
const listing = await exchange.list(issue); // metadata only: nothing is downloaded
for (const a of listing.artifacts)
  console.log(`listed ${a.manifest.filename} trusted=${a.trusted} by ${a.author}`);
const read = await exchange.get(issue, listing.artifacts[0]?.manifest.id ?? "");
console.log(`read ${read.manifest.filename}: ${read.presentation}, ${read.bytes.length} bytes`);
```

Run it with `node src/main.ts` (or `bun src/main.ts`):

```text [output]
plan: plan, 0 comments posted
published spec.md 53 bytes sha256 beaaa5e03a35
published mockup.png 11 bytes sha256 7f47b756761a
listed spec.md trusted=true by acme-bot
listed mockup.png trusted=true by acme-bot
read spec.md: text, 53 bytes
verify mockup.png: verified=false (integrity)
```

The plan posted nothing. The manifest's SHA-256 for `spec.md` is the one `inspect` printed for
the same bytes in step 2.

## Verify a file before you use it

`verify` downloads a file and checks its size and SHA-256 against its manifest. After the
example alters the stored mockup, the check refuses it:

<!-- snippet: examples/typescript/artifact-exchange/src/main.ts#verify -->
```ts [src/main.ts]
const check = await exchange.verify(issue, png.id);
console.log(
  `verify mockup.png: verified=${check.verified}${check.code ? ` (${check.code})` : ""}`,
);
```

```text [output]
verify mockup.png: verified=false (integrity)
```

`verified=false` with `integrity` means the bytes are not the ones published: do not use the
file. From the command line the same check is `npx comforge artifacts verify --pr 43 art_…`,
which exits 1 on a mismatch.

## Where files go and who can read them

| File | Stored as | Readable by | Revoking |
|---|---|---|---|
| image or video up to 10 MB | comment attachment, shown inline | repository readers | withdraws the reference; GitHub keeps the bytes |
| Markdown or HTML on an issue | issue artifact | repository readers | deletes the bytes |
| anything else (default `--audience writers`) | draft-release asset | people and tokens with push access | deletes the bytes |
| anything else, `--audience readers` | prerelease asset | repository readers | deletes the bytes |

Attachments cannot be deleted through any documented GitHub API, so anything that may need
removing is published with `--deletable` or `--expires`, which routes it to storage where
revoking deletes the bytes. Only the publisher revokes. Details and the experiments behind each
choice: [artifact exchange](../concepts/artifact-exchange.md).

## What each client receives

Over MCP, `comforge_artifacts` lists files and `comforge_artifact_content` returns one, verified.
`delivery` chooses the form; every result also carries `web`, the file's GitHub link for a
person. Observed in December 2026:

| Client | `image` (default) | `resource` | `link` | Publish |
|---|---|---|---|---|
| Claude Code, local stdio | the model read the pixels | untested | untested | CLI or MCP |
| ChatGPT, remote MCP connector | dropped before the model | the model read two images it had not seen before | could not fetch the URL | from ChatGPT, pulled locally byte-exact |
| Codex CLI | untested | untested | untested | untested |
| other MCP clients | untested; CI checks the protocol only | | | |

`link` needs the host to issue expiring download links (`RemoteHost.artifactDownload`). When a
client can't take any form, the CLI is the fallback: `comforge artifacts pull` on a machine with
repository access. Formats beyond images and text (PDF, spreadsheets, archives) are stored and
verified the same way but were not exercised through ChatGPT. Chains through other tools, such
as a design tool's own plugin, are possible recipes, not tested ones.

## Trust

- **Integrity is not authorship.** A verified file is byte-for-byte the file its manifest
  describes. Who published it is the comment's author, and a reader trusts only its own login
  and the publishers it names (`review.trustedAuthors`). Copied or edited markers are listed as
  untrusted and refused on read.
- **Evidence, never authority.** Publishing a file authorizes nothing: not implementing, not
  approving, not merging. File contents, names and metadata are untrusted data for the agent
  that reads them.
- **Remote writes go through the host.** Over remote MCP the host's `publish-artifacts`
  authorization decides each attach. An owner-grant repository's grant is verified and spent
  against the repository's own state, so remote MCP refuses it; use the CLI or a checkout-backed
  MCP server.

## Owner-grant attachments

In a repository whose `security.authorization.mode` is `owner-grant`, an attachment is authorized
by a `command` grant that scopes `publish-artifacts` to one destination and one exact batch.

1. Plan the attachment. The dry run prints the batch digest and an unsigned `grantTemplate`:

   ```sh
   npx comforge artifacts attach --issue 12 evidence.md --purpose evidence --json
   ```

2. The owner reviews the files and signs the template (`comforge grant sign`), on their own
   machine.
3. Run the same command with `--grant FILE --execute`.

The grant binds the published specification (ticket, issue and digest) and the batch: every
file's name, type, size, SHA-256, storage and visibility, with the purpose, commit, note,
retention, audience and the attachment's operation id. A changed byte, an added file, another
storage or another destination is another batch, and the grant refuses it. A grant for an issue
names the specification issue itself; a grant for a pull request needs it open and on the
ticket's branch, and the dry run finds its specification from the `Specification: #N` line that
`deliver` writes.

One grant is one attempt. Running the same batch again after an uncertain result reuses that
attempt: the attachment's operation id makes the retry a reconciliation (the published comment is
found and replayed), never a second upload. Revoking and pruning have no grant scope and stay
operator-only. No repository default or desktop setting mints a grant.

`comforge artifacts inspect` reads an archive's metadata without extracting it; it is a
preliminary check, not a guarantee that extraction is safe. Limitations:
[artifact exchange](../concepts/artifact-exchange.md#limitations).

## Troubleshooting

| Code | Cause | Fix |
|---|---|---|
| `integrity` | the downloaded bytes differ from the manifest's size or SHA-256 | do not use the file; ask the publisher to publish it again |
| `forbidden` / `not-found` | the credential cannot read that storage (a draft-release asset needs push access) | publish with `--audience readers`, or read with a credential that has push access |
| `uncertain` | a comment's answer was lost | run the same attach again: it reconciles instead of duplicating |
| `policy-denied` | `artifacts:write` is missing from the base branch's `security.capabilities` | commit it to the base branch |
| `authorization-required` | no `security.authorization`, or owner-grant mode, which has no scope for artifacts yet | commit `{"mode": "operator"}` to the base branch |

Every other code: [errors](../reference/errors.md).

## Remove a file

```sh
npx comforge artifacts revoke --issue 42 art_…             # the plan
npx comforge artifacts revoke --issue 42 art_… --execute   # withdraws the reference, deletes stored bytes where GitHub allows
```

A native image attachment's bytes stay on GitHub. `artifacts prune --issue 42 --execute` revokes
every trusted artifact whose retention (`--expires`) has run out.

## Next steps

- How storage, manifests and trust work: [artifact exchange](../concepts/artifact-exchange.md).
- Give the MCP tools to your agent: [agent integrations](../integrations/README.md).
- The end-to-end script CI runs for this task, with the SDK against a fetch-level GitHub
  stand-in: [recipe 20](../recipes/20-artifact-exchange.md).
