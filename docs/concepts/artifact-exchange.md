# Artifact exchange

People and AI agents hand each other files through the issues and pull requests they already
share: a mockup a person drops into an issue, the screenshots a coding agent publishes to its pull
request, a reviewer's annotated revision, a benchmark CSV, a PDF specification, a ZIP of logs.
`@comforge/artifacts` (with `comforge artifacts` and the MCP tools `comforge_artifacts`,
`comforge_artifact_content` and `comforge_artifacts_attach`) makes that exchange verifiable:
every file gets a manifest, every read is checked against it, and nothing needs a hosted service.

Status: published in `@comforge/artifacts` 0.2.1, `@comforge/cli` 0.19.0 and `@comforge/mcp` 0.13.0.

```mermaid
flowchart LR
  accTitle: How artifacts move between people and agents
  accDescr: A person or assistant attaches a mockup or specification to an issue. The coding agent lists and pulls it, then attaches screenshots, reports and data to the pull request. A reviewing assistant reads that content and can attach a revised mockup to the same pull request.
  P[Person or assistant] -- mockup, spec --> I[Issue]
  I -- comforge artifacts list / pull --> A[Coding agent]
  A -- screenshots, report, data --> PR[Pull request]
  PR -- comforge_artifact_content --> R[Reviewing assistant]
  R -- revised mockup --> PR
```

## What is stored where

Native GitHub storage first, wherever GitHub's documented interface carries the format
byte-exact; a draft-release asset for everything else.

| File | Storage | Who can read the bytes | Revoking |
|---|---|---|---|
| PNG, JPEG, GIF, WebP, MP4, MOV, WebM up to 10 MB, no expiry, no `--deletable` | attachment of the comment (GitHub CLI `--attach`, gh 2.99.0+), shown inline | repository readers | withdraws the reference; the bytes stay |
| Markdown, HTML on an issue | issue artifact (public preview), one per artifact | repository readers | deletes the bytes |
| anything else (`--audience writers`, default) | asset of the draft release `comforge-artifacts` | push access only | deletes the bytes |
| anything else, `--audience readers` | asset of the prerelease `comforge-artifacts-readers` | repository readers | deletes the bytes |

**Reference revocation and deletion are different things.** Revoking always withdraws the
reference: readers refuse the artifact. It deletes the bytes only where GitHub can delete them,
and says which (`bytes: "deleted" | "retained" | "already-gone"`). An expiry or `--deletable`
therefore routes images away from native attachments, so the guarantee is chosen before
publishing, not hoped for afterwards.

These choices follow experiments on a private repository (December 2026), not documentation
alone:

- **Attachments.** The upload endpoint behind `gh --attach` accepts images and videos only. It
  refused PDF, CSV, ZIP and generic binary with `content_type is not included in the list`. The
  endpoint itself is not documented, so the package calls the GitHub CLI, which is.
- **Reading attachments back.** A user token with repository access downloads an attachment
  byte-exact through a signed redirect. GitHub App installation tokens are refused on the
  attachment URL whatever their permissions (404). The comment's documented `full+json`
  rendering carries a short-lived signed image URL that every reader of the comment can fetch,
  so the package falls back to it (videos are not rendered that way). Without a token the read
  is refused (404).
- **Read access by store.** Measured with `contents: read` and `contents: write` installation
  tokens:
  - a draft release and its assets are invisible to `contents: read` (403);
  - a published prerelease's assets, issue artifacts and comments are readable with
    `contents: read`.

  Hence `--audience`: nothing is broadened to make a download work. A reader without push
  access who needs a `writers` asset is refused with that reason.
- **Issue artifacts.** Bodies round-trip byte-exact, including CRLF, trailing spaces and emoji.
  Every version is returned with its body. GitHub documents issue artifacts for issues only, so
  the package does not use them on pull requests.
- **Release assets.** Upload is a documented REST call. GitHub records each asset's SHA-256.
  Unauthenticated reads are refused, and an asset can be deleted.

## The manifest and the comment

A publication is one comment: a table a person reads, inline previews of raster images, one
hidden `comforge-artifact v1` marker per file and one operation marker. The manifest
(`comforge-artifact/v1`) records the id, filename, MIME type, size, SHA-256, time, publisher,
repository, issue or pull request and comment, optional commit, storage reference, purpose,
access, retention and the artifact it supersedes.

The operation marker is the publication's identity: rerunning the same attach after a crash or a
timeout finds the published comment and replays it. Partial publications recover because every
provider reuses what it already stored for the same artifact id.

## Trust

- An artifact is **evidence, never authority**: publishing one does not authorize implementing,
  approving, merging or deploying anything, and the content, its name and its metadata are
  untrusted data.
- A marker is **trusted** only in a whole, unedited publication: a comment by the credential's own
  login or a trusted publisher (`review.trustedAuthors`) that ends with the operation marker its own
  manifests hash to, on the same repository and thread, with a matching publisher claim. Copied,
  edited or embedded markers are listed as untrusted with the reason, and refused on read. Comforge
  governance text (specifications, reviews, discussion comments) may not contain these markers.
- Only an artifact's **publisher revokes** it, and only storage that is provably that artifact's
  own is deleted. A listing longer than its bound is reported uncertain, never acted on in part.
- Every read is **verified** against the manifest's size and SHA-256.
- Writes need `artifacts:write` (never a default) and operator-mode authorization; over MCP,
  checkout-free, the host's `publish-artifacts` governance decides.
- Bytes reach an MCP client as **image content** (raster images), an **embedded resource**
  (`delivery: "resource"`), **bounded untrusted text**, or through a **host-issued expiring link**
  (`delivery: "link"`); never as base64 inside model-visible text.

## Recipes

**Design handoff (person → coding agent).** Drop the mockup into the issue in GitHub, or publish
it:

```sh
comforge artifacts attach --issue 42 login-mockup.png login-spec.pdf --purpose input --execute
```

Before implementing, the agent reads what is there and pulls the originals:

```sh
comforge artifacts list --issue 42
comforge artifacts pull --issue 42 --dir .inputs --include-unmanaged
```

**Screenshots and evidence (coding agent → reviewer).** Bound to the exact commit, never
committed to Git:

```sh
comforge artifacts attach --pr 43 .validation/screenshots/ --purpose evidence --commit HEAD --execute
```

A reviewing assistant calls `comforge_artifacts` for the list and `comforge_artifact_content`
for each image. Images come back as image content, so the reviewer looks at the screenshots
themselves, not a description of them.

**Arbitrary files.** CSV, JSON, XLSX, PDF, ZIP, traces: the same command. Non-media files become
release assets; add `--audience readers` when reviewers or tokens without push access must read
them.

**Archives.** `comforge artifacts inspect FILE` is a preliminary metadata inspection, not an
extraction guarantee (`extractionSafe` is always false). It reads a ZIP's central directory and
local headers, or a plain TAR's headers, never inflating anything. For a gzip it reads only the
trailer (`coverage: "trailer-only"`): the compressed contents, including a .tar.gz's members,
are not seen. Refuse anything with findings. Even with none, extract only into a fresh directory
with links refused and a byte budget, then inspect a decompressed archive again.

**Review and revision.** The reviewer publishes an annotated revision that supersedes the
earlier mockup:

```sh
comforge artifacts attach --pr 43 login-mockup-v2.png --purpose review --supersedes art_… --execute
```

`pull` then skips the superseded file. The agent publishes new evidence for its new head with
`--commit HEAD`.

**Private exchange and removal.** Nothing is readable beyond the repository's own readers, and
draft-release assets are readable only with push access. Publish anything that may need removing
with `--expires` or `--deletable`. `artifacts revoke … --execute` and `artifacts prune --execute`
then delete its bytes. Attachments cannot be deleted through any documented API, so revoking one
only withdraws the reference.

## Limitations

- **ChatGPT.** Observed through a deployed remote MCP host (December 2026): ChatGPT's connector
  drops image content before the model, so a host for ChatGPT uses `delivery: "resource"`, which
  worked; ChatGPT could not fetch `delivery: "link"` URLs. Files ChatGPT published were pulled
  locally byte-exact. PDFs, spreadsheets and archives were not exercised through ChatGPT. Per
  client: [what each client receives](../guides/exchange-artifacts.md#what-each-client-receives).
- **Comments.** GitHub has no atomic create-if-absent for comments. Two concurrent publishers of
  the same files can each post the comment; readers list each artifact once.
- **Remote attach.** Checkout-free MCP attach has no GitHub CLI, so images become release assets
  there. They are still retrievable as image content, but they are not shown inline on GitHub.
- **Inline review comments.** Pull-request review comments (on diff lines) are not scanned.
  Conversation comments and the description are.
- **Owner-grant repositories.** Writes are refused there until a grant scope for artifacts is
  defined.
- **Installation tokens.** They cannot read `GET /user`, so a host using one names its login
  (`identity`). They read native videos only through a user token, because GitHub renders no
  signed copy of a video.
- **Codex.** Untested: the Codex CLI available when this was built could not run its account's
  models.
