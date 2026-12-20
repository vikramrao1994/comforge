# Changelog

## 0.9.0

- Issue #198: getChecks reports each check run's id, and getCommitStatuses(sha) reads the combined commit statuses of exactly one commit (latest per context), refusing a response for another commit. Evidence only, never a verdict.
- Requires @comforge/core ^0.6.0, the release that adds the publish-artifacts grant scope (issue #198).

## 0.8.0

- **Breaking:** Issue evidence carries the author's immutable account id and type and the publishing app's id; readSpecificationIssue returns a publisher identity (publisherOf) for core's provenance check. Read from the API, never from issue text. Requires @comforge/core 0.5.0 or later (the range is now ^0.5.0), because readSpecificationIssue and publisherOf return core's PublisherIdentity. Move @comforge/core first in the same release campaign; no call signature changed.
- The manifest keeps its released @comforge/core range until this round's core is published; the release round raises it to ^0.5.0 with its tests, as the publisher-identity intent states.
- Requires @comforge/core ^0.5.0, the release whose provenance contract weighs the publisher identity this adapter reports.

## 0.7.1

- Accepts @comforge/core ^0.1.2 || ^0.2.0 || ^0.3.0 || ^0.4.0, so a consumer of core 0.4.0 (the tdd-exception grant scope) shares one core copy with github. No API change.

## 0.7.0

- Accepts @comforge/core ^0.1.2 || ^0.2.0 || ^0.3.0, so a consumer of core 0.3.0 (the evidence contracts) shares one core copy with github.
- package.json names the package's directory in the Comforge repository (repository.directory), its README (homepage) and the issue tracker (bugs).

## 0.6.0

- Additive reads: page-window listings (issues, PRs, comments, events, reviews, inline review comments), attribution fields, single comment by id, exact file bytes at a commit, PR commit membership, and review URL/updatedAt/markerPrNumber.

## 0.5.0

- Accepts @comforge/core ^0.1.2 || ^0.2.0, so a consumer of core 0.2.0 command scopes shares one core copy with github.
- Additive read-only evidence: listIssueComments, listPullRequests, getFileAtCommit (40-hex commit, strict path, bounded text) and listAdvisoryReviews/latestAdvisoryReview that verify advisory review markers through the core protocol.

## 0.4.0

- Source compatibility: WriteOperation, WriteKind and WRITE_CAPABILITIES gain pull.update and pulls:update, so an exhaustive TypeScript switch over them needs the new case. Verification now also requires the read-back to be the written resource's own number or id.
- Write outcomes carry the matched verification read as response (never on replay, accepted or indeterminate; never stored), so no second GET is needed. New pull.update (pulls:update) replaces a pull request body under an expected body digest and optional head SHA.

## 0.3.0

- Opt-in createGitHubWriter: caller-authorized issue, comment, review and pull-request creates and expected-state issue/comment updates, bound to a digested descriptor, recorded in a consumer-owned ledger, with typed verified/accepted/indeterminate outcomes. Read APIs unchanged.

## 0.2.0

- Additive read-only evidence: compareCommits(base, head) for two exact commits, optional bounded patch text with an explicit patch status on pull request files, startedAt on check runs, and listWorkflowRuns(sha) for credentials without check-run access.

## 0.1.0

- First release: a GET-only fetch transport with typed refusals; exact-SHA evidence for issues, pull requests, changed files, reviews and check runs; published-specification reading and idempotent reconciliation through @comforge/core.
