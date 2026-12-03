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

[![npm](https://img.shields.io/npm/v/@comforge/artifacts?label=npm&color=0b7285)](https://www.npmjs.com/package/@comforge/artifacts)
[![License](https://img.shields.io/npm/l/@comforge/artifacts?color=0b7285)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)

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

| File | Stored as | Why | Revocable |
|---|---|---|---|
| PNG, JPEG, GIF, WebP, MP4, MOV, WebM up to 10 MB | a native attachment of the comment, uploaded by the GitHub CLI (`--attach`, gh 2.99.0+) | renders inline for everyone with access | **no**: GitHub documents no delete |
| Markdown and HTML documents on an issue | a native [issue artifact](https://docs.github.com/en/rest/issues/artifacts) (public preview) | versioned, each version addressable | yes, with its whole history |
| everything else, any file on a pull request that is not an image or video, or with `--no-native` | an asset of one draft release (`comforge-artifacts`) | any format, GitHub records the SHA-256, visible only to people with push access | yes |
| local workflows and tests | a content-addressed directory | no network | yes |

SVG, HTML and scripts are never rendered or attached inline: they are active content, presented as text to read.

## The manifest

`comforge-artifact/v1`: stable id (scoped to repository, thread, purpose, content and name), original filename, MIME type, byte size, SHA-256, creation time, publisher, repository, issue or pull request and comment, optional commit, storage reference, purpose (`input`, `output`, `evidence`, `review`, `reference`), access (`repository`), retention (`expiresAt`), supersession. Bytes never change: a revision is a new artifact that names the one it supersedes.

A publication is one comment: a table a person reads, inline previews of raster images, one hidden marker per manifest and one operation marker that makes the publication idempotent.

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
- **Trusted publishers.** A manifest is trusted only in a comment by the credential's own login or a configured trusted publisher, bound to the same repository and thread, with a matching publisher claim. `get` refuses everything else.
- **Verified bytes only.** Every read is checked against the manifest's size and SHA-256; a mismatch is refused with both digests.
- **Transport.** Fixed GitHub origins; redirects only to GitHub's download hosts, by hand, at most three; the token never leaves GitHub's API origin; bounded, streamed reads.
- **Names and types.** One path segment, no control or bidirectional characters, no reserved names; executables refused by default; the bytes decide the format, never the name alone.
- **Archives** are transferred unchanged and never extracted. `inspectArchive` lists a ZIP, TAR or gzip without inflating it and reports traversal, absolute paths, links and bomb ratios.
- **Concurrency.** Two publishers of the same files converge on one draft release and one asset; GitHub has no atomic create-if-absent for comments, so a duplicate comment is possible and readers list each artifact once.
- **Not documented by GitHub, so not used:** the attachment upload endpoint the GitHub CLI calls (the CLI itself is the documented interface), browser sessions, public links.
- Tested runtimes: Node 22, 24 and 26 and Bun 1.4, on macOS and Linux.

## License

Apache-2.0
