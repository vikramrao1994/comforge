# Changelog

`@comforge/core`, the governance kernel of Comforge. Every release is tagged `core/vMAJOR.MINOR.PATCH` on the `releases/core` branch of the public Comforge repository and carries a `RELEASE.json` naming its source commit, the TypeScript version that compiled it, the SHA-256 of every file and of the npm tarball. Released versions are never changed; a correction is a new version.

## 0.6.0

- Issue #198: new scoped-only command publish-artifacts. A command grant names one destination (the specification issue, or an open pull request on the ticket's branch) and the digest of one exact batch of files. Older verifiers refuse it.

## 0.5.0

- verifySpecificationProvenance weighs the forge's own account and app ids against a repository-scoped PublisherPolicySchema, bound to the repository, issue and verified digest, with closed refusal reasons and enforce/observe/disabled modes. It authorizes nothing by itself.

## 0.4.0

- Adds the scoped-only command tdd-exception: a command grant naming an action (reset, exception, accept-dirty) and the digest of one exact TDD request, checked with the specification and base. Additive: scope version 1 and existing grants verify unchanged.

## 0.3.0

- Evidence contracts (./evidence): observed facts of a candidate, a report skeleton rendered from them with machine-filled regions, the check that a report still matches them, and an evidence manifest (v2) verified against digests the caller supplies. Pure; the first manifest shape is still read.
- package.json names the package's directory in the Comforge repository (repository.directory), its README (homepage) and the issue tracker (bugs).

## 0.2.0

- Signed command scopes: authorizeCommand for publish, complete, deliver, recover, cleanup, publish-specification and publish-review. Scope-less grants keep their 0.1 meaning, never authorize the scoped-only commands; Grant.issue becomes optional and GRANT_MODES gains command.

## 0.1.2

Distribution release; the library is unchanged from 0.1.1 and 0.1.0. 0.1.1 is a Git-only release: its tag push, which also added the npm workflow, did not start that workflow, so it was never published to npm. 0.1.2 is the first version published to npm through Trusted Publishing, with provenance naming this repository, `npm-publish.yml`, the `core/v0.1.2` tag and the release commit.

## 0.1.1

Distribution release. The library is unchanged: same source, exports, wire formats and signatures as 0.1.0.

- Published to npm as `@comforge/core` through Trusted Publishing, with provenance naming this repository, the `npm-publish.yml` workflow, the `core/v0.1.1` tag and the release commit; 0.1.0 was a one-time manual publish without provenance.
- The release branch now carries that workflow (`.github/workflows/npm-publish.yml`) and its dependency-free verifier (`.github/comforge/npm-release.mjs`). Neither is part of the npm package.
- `package.json` declares `repository`, which npm needs to check provenance.
- README documents installing from npm at an exact version. Example links in README and `llms.txt` now point at this release's tag on GitHub, so they also resolve from the npm package, which does not include `examples/`.

## 0.1.0

First versioned release, and the first under the name `@comforge/core` (the unversioned distribution was named `factory-core`; import from `@comforge/core` instead). The public surface is otherwise unchanged:

- `createSpecificationProtocol`: published-specification canonicalization, digests, markers and verification;
- `createGrantProtocol`, `createReceiptProtocol` and the authorization vocabulary: owner-grant and validation-receipt verification (verification only, never signing);
- `createReviewProtocol`, `createCompletionProtocol`: advisory-review and completion-record integrity;
- `evaluateLifecycleAction`: lifecycle decisions (`allow` / `deny` / `insufficient_evidence`).

Runtimes: Node ≥ 22 (compiled `dist/`), Bun ≥ 1.4. Only runtime dependency: `zod` 4. ESM only.

Licensed under the Apache License, Version 2.0 (`LICENSE`, SPDX `Apache-2.0`).
