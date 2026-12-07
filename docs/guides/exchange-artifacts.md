# Exchange files between agents

A planning assistant has a specification and two mockups; the coding agent needs them, not a
paraphrase of them. The coding agent has screenshots of what it built; the reviewer needs those,
taken from the commit under review. `comforge artifacts` moves those files through the issue and
pull request both sides already share, with a manifest per file, so whoever reads one can check
it is exactly what was published.

![Terminal recording: one agent attaches a specification and a mockup to an issue, another discovers them, a revision supersedes the first mockup, a pull verifies every file, a screenshot is returned bound to its commit, and a file altered in storage is refused](../assets/demos/artifact-exchange.svg)

<sub>Real output of the published `@comforge/artifacts` against a synthetic GitHub.
[Transcript and what it shows](../demos/artifact-exchange.md).</sub>

## 1. Install and allow writes

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/artifacts
```

Reading needs only read access to the repository. Writing needs two things in the committed
`comforge.config.json`: the `artifacts:write` capability, which is never a default, and operator
authorization:

```json
"security": {
  "authorization": { "mode": "operator" },
  "capabilities": ["artifacts:write"]
}
```

Both are read from the base branch, never from the working tree, so commit them first. The
credential is the one the configuration names (`security.credentials`, an environment variable or
`gh auth token`). Images and videos are posted as native comment attachments through the GitHub
CLI (`gh` 2.99.0 or later); `--no-native` stores them as release assets instead.

## 2. Publish, discover, pull

Every write prints its plan first and stores nothing without `--execute`:

```sh
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference            # the plan
npx comforge artifacts attach --issue 42 spec.md mockup.png --purpose reference --execute  # one comment
npx comforge artifacts list --issue 42                       # manifests; nothing is downloaded
npx comforge artifacts pull --issue 42 --dir .inputs         # every current file, verified
```

A pull writes each file as `<id>-<name>`, never overwrites, and refuses a file whose size or
SHA-256 differs from its manifest. Rerunning an interrupted attach finds the comment it already
posted and completes it, instead of posting a second one.

## 3. Return evidence, revise

```sh
npx comforge artifacts attach --pr 43 screenshots/ --purpose evidence --commit HEAD --execute
npx comforge artifacts attach --issue 42 mockup-v2.png --purpose reference --supersedes art_… --execute
npx comforge artifacts verify --pr 43 art_…
```

`--commit` binds the manifest to a full commit SHA, so a reviewer can tell a screenshot of the
delivered head from one of an earlier revision. A file that supersedes another makes `pull`
skip the earlier one. Executable walk-through: [recipe 20](../recipes/20-artifact-exchange.md).

## In TypeScript

The same exchange from your own code: [`examples/typescript/artifact-exchange`](../../examples/typescript/artifact-exchange/) (`@comforge/artifacts` 0.2.0; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both), and
[recipe 20](../recipes/20-artifact-exchange.md#in-typescript).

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
  authorization decides each attach, and an owner-grant repository refuses artifact writes until
  a grant scope for them exists.

`comforge artifacts inspect` reads an archive's metadata without extracting it; it is a
preliminary check, not a guarantee that extraction is safe. Limitations:
[artifact exchange](../concepts/artifact-exchange.md#limitations).
