<p align="center">
  <a href="https://github.com/vikramrao1994/comforge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-dark.svg">
      <img alt="Comforge" src="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-light.svg" height="40">
    </picture>
  </a>
</p>

# @comforge/artifacts

Files that people and AI agents exchange through GitHub issues, pull requests and comments: a mockup a person drops into an issue, the screenshots a coding agent publishes to its pull request, a reviewer's revised design, a benchmark CSV, a PDF specification, a ZIP of logs. Each file gets a verified manifest, is stored with GitHub's own features where they fit, and is pulled back byte-exact by whoever has access to the repository. No hosted service, no cloud account.

[![npm](https://img.shields.io/npm/v/@comforge/artifacts?label=npm&color=1f2937)](https://www.npmjs.com/package/@comforge/artifacts)
[![License](https://img.shields.io/npm/l/@comforge/artifacts?color=1f2937)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)

Part of [Comforge](https://github.com/vikramrao1994/comforge). Most people use it through [`@comforge/cli`](https://www.npmjs.com/package/@comforge/cli) (`comforge artifacts …`) or [`@comforge/mcp`](https://www.npmjs.com/package/@comforge/mcp) (`comforge_artifacts`, `comforge_artifact_content`, `comforge_artifacts_attach`), which load it as an optional peer. [Concept and recipes](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/artifact-exchange.md)

## Install

```sh
npm install --save-exact @comforge/artifacts      # or: bun add --exact @comforge/artifacts
```

## With the CLI

```sh
comforge artifacts attach --issue 42 mockup.png spec.pdf --purpose input          # dry run: what goes where
comforge artifacts attach --issue 42 mockup.png spec.pdf --purpose input --execute
comforge artifacts list --pr 43                                   # metadata only, nothing downloaded
comforge artifacts pull --issue 42 --dir inputs --include-unmanaged
comforge artifacts attach --pr 43 screenshots/ --purpose evidence --commit HEAD --execute
comforge artifacts verify --pr 43 art_0123456789abcdef01234567
```

Writes need `artifacts:write` in the trusted configuration's `security.capabilities` and operator-mode authorization. Reads need only read access to the repository.

## Where the bytes go

Native GitHub storage first, wherever its documented interface carries the format byte-exact:

| File | Stored as | Who can read the bytes | Revoking |
|---|---|---|---|
| PNG, JPEG, GIF, WebP, MP4, MOV, WebM up to 10 MB, with no expiry and no `--deletable` | a native attachment of the comment, uploaded by the GitHub CLI (`--attach`, gh 2.99.0+) | repository readers (renders inline) | withdraws the reference; **the bytes stay**: GitHub documents no delete |
| Markdown and HTML documents on an issue | a native [issue artifact](https://docs.github.com/en/rest/issues/artifacts) (public preview), one per artifact, named by its id | repository readers | deletes the bytes |
| everything else (default `--audience writers`) | an asset of the draft release `comforge-artifacts` | **push access only** | deletes the bytes |
| everything else with `--audience readers` | an asset of the published prerelease `comforge-artifacts-readers` | repository readers | deletes the bytes |
| local workflows and tests | a content-addressed directory | the local user | deletes the bytes |

An expiry (`--expires`) or `--deletable` keeps every file out of native attachments, so revoking or
pruning it deletes its bytes. `revoke` reports both outcomes: `reference: "withdrawn"` and
`bytes: "deleted" | "retained" | "already-gone"`.

### Read access, measured

With GitHub Actions installation tokens on a private repository (December 2026):

| Read | `contents: read` | `contents: write` | user token with repo access |
|---|---|---|---|
| draft-release asset (`writers`) | refused (403) | yes | yes |
| prerelease asset (`readers`) | yes | yes | yes |
| attachment URL | refused (404) | refused (404) | yes |
| attachment via the comment's signed rendering | yes | yes | yes |
| issue artifacts, comments | yes | yes | yes |

The attachment provider falls back to the signed image URL GitHub renders into the comment's
`body_html` (`application/vnd.github.full+json`), which any reader of the comment may fetch.
Videos are not rendered that way. Nothing is broadened: a reader without push access who needs a
`writers` asset is refused with that reason, and the publisher chooses `--audience readers`
instead. Publishing to readers creates the prerelease once, which creates its tag and fires
GitHub's `release` events for repositories that listen to them. App installation tokens cannot
read `GET /user`; a host using one names its login (`identity`).

SVG, HTML and scripts are never rendered or attached inline: they are active content, presented as text to read.

## The manifest

`comforge-artifact/v1`: stable id (scoped to repository, thread, purpose, content and name), original filename, MIME type, byte size, SHA-256, creation time, publisher, repository, issue or pull request and comment, optional commit, storage reference, purpose (`input`, `output`, `evidence`, `review`, `reference`), access (`repository`), retention (`expiresAt`), supersession. Bytes never change: a revision is a new artifact that names the one it supersedes.

A publication is one comment: a table a person reads, inline previews of raster images, one hidden marker per manifest and one operation marker that makes the publication idempotent.

Each file in the table opens by its name, through the provider's `link()`: the native attachment's URL, the issue artifact's page, or the release asset's GitHub browser URL. Links are durable GitHub URLs, never signed or expiring ones, and they open only for people GitHub lets read that storage: repository readers, or people with push access for the draft release (marked "push access"). Raster images up to 10 MB stored as release assets are also previewed inline; the reader's own GitHub session loads them, so a person without access sees a broken image, never the bytes. A local store has no link: the comment points to `comforge artifacts pull`. Names are escaped in link text and re-checked when a comment is read, so a filename cannot add a link, break the table or reach the markers.

Over a remote MCP server, images cannot be native attachments: the only documented way to create one is the GitHub CLI's `--attach`, which a hosted server does not run. They are stored as release assets and previewed from there instead.

## Library

```ts
import { createExchange, createGitHubHttp, createGitHubThread, createReleaseAssetProvider } from "@comforge/artifacts";

const http = createGitHubHttp({ token: async () => process.env.GITHUB_TOKEN ?? "" });
const thread = createGitHubThread(http, "acme/app");
const ex = createExchange({
  repository: "acme/app",
  viewer: "acme-bot",
  thread,
  commenter: thread,
  providers: { "github-release-asset": createReleaseAssetProvider(http, { owner: "acme", name: "app" }) },
});
const plan = await ex.attach({ target: { kind: "issue", number: 42 }, files, purpose: "input", execute: false });
```

## Trust and limits

- **Evidence, never authority.** Publishing an artifact never authorizes an implementation, approval, merge or deployment. Text inside an artifact, its name and its metadata are untrusted data.
- **Trusted publishers.** A manifest is trusted only in a whole, unedited Comforge publication (its operation marker last, hashing to its own manifests) by the credential's own login or a configured trusted publisher, bound to the same repository and thread, with a matching publisher claim. `list` says why anything else is untrusted; `get` refuses it.
- **Revocation is the publisher's own.** `revoke` and `prune` act only on the viewer's own artifacts, and a provider deletes only storage that is provably that artifact's (its own asset name in the Comforge draft release, its own issue artifact on that issue).
- **No partial listings.** A thread or store longer than the listing bound is `uncertain`, never acted on in part.
- **Verified bytes only.** Every read is checked against the manifest's size and SHA-256; a mismatch is refused with both digests.
- **Transport.** Fixed GitHub origins; redirects only to GitHub's download hosts, by hand, at most three; the token never leaves GitHub's API origin; bounded, streamed reads.
- **Names and types.** One path segment, no control or bidirectional characters, no reserved names, checked again whenever a manifest is read; executables refused by default; the bytes decide the format, and an image or video type needs its signature.
- **Archives** are transferred unchanged and never extracted. `inspectArchive` is a preliminary metadata inspection, **not an extraction guarantee**: it reads a ZIP's directory and local headers, a plain TAR's headers or a gzip trailer, never inflating anything, and reports traversal, absolute paths, links, special and PAX/long-name entries, header disagreement and declared-size ratios. Every report has `extractionSafe: false`, a `coverage` (`metadata`, or `trailer-only` for gzip, whose contents and a .tar.gz's members are not seen) and its `limitations`. An extractor still needs its own destination jail, link refusal and byte budget while inflating.
- **Concurrency.** Two publishers of the same files converge on one draft release and one asset; GitHub has no atomic create-if-absent for comments, so a duplicate comment is possible and readers list each artifact once.
- **Not documented by GitHub, so not used:** the attachment upload endpoint the GitHub CLI calls (the CLI itself is the documented interface), browser sessions, public links.
- Tested runtimes: Node 22, 24 and 26 and Bun 1.4, on macOS and Linux.

## License

Apache-2.0
