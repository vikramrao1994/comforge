# Dispatch control 003: trusted specification publishers and durable portable approvals (issue #174)

Two gaps a downstream consumer of dispatch 0.3.0, CLI 0.23.0 and MCP 0.19.0 found are closed as
generic library contracts. **U4:** a specification digest was the only check on a
published specification, and the digest is unkeyed, so anyone who can open an issue in the
repository could publish a marker whose digest matched their own text. **U5:** a host's prepared
control requests lived in one process's map, so a restart lost every pending owner approval, and a
host working around that had to compose the prepare/sign/validate/publish primitives — and the
approval rules with them — itself. Specification: issue #174 (digest `9f67db49…`). Raw results are
in this report; nothing was run against real GitHub (see [what was not run](#what-was-not-run)).

| State | candidate versions: `@comforge/core` 0.5.0, `@comforge/github` 0.8.0, `@comforge/dispatch` 0.4.0, `@comforge/cli` 0.24.0, `@comforge/mcp` 0.20.0 — unreleased |
|---|---|
| candidate | yes: this branch, with a release intent per affected package |
| merged | no: the owner's decision |
| published | no: after merge, through the owner-controlled release workflow, in one campaign |
| adopted | no: this repository's harness adopts only a published, read-back release |
| enabled | no: publisher pinning does nothing until a dispatcher's configuration sets `publishers`, and durable approvals do nothing until a host supplies a `PreparedStore` |

## Audit

Checked against this branch's base (`723d001`) and the published pins, before any change:

- **U4 still existed.** `verifyPublishedSpecification` (`packages/core/src/specification.ts`)
  returns `{ticketId, digest, digestScheme, digestMatches}` and reads nothing about an author.
  `readSpecificationIssue` passed only title and body to it, and `IssueEvidence` carried the
  author's **login** but neither the immutable account id nor the publishing app's id. The
  dispatcher's `SpecificationState` had no publisher field at all, so `resolve()` admitted a
  candidate on `digestMatches` alone. The only author check anywhere was
  `reviewProvenance(author, trustedAuthors)` in `@comforge/core`, which is login-based and about
  advisory reviews, not specifications.
- **U5 still existed.** `createDispatchControl` held prepared payloads in an in-process `Map`
  keyed by payload digest (`issued`), with a one-hour TTL and no export or restore of any kind.
  `submit` refused anything that map did not hold (`not-prepared`).
- **Paths that admit a specification**, all of which the publisher gate had to cover: the
  dispatcher's `resolve()` for an initial candidate, `resolve()` for a revision (which reads the
  pull request's own specification again), and the delivery-resume branch of the recheck that
  re-reads a specification for a job whose head it already pushed. `dispatch authorize` naming
  work by `--repository --issue`/`--pr` resolves too, and every launch, retry and governed
  delivery goes through `precheck`, which calls `resolve()`. So one gate inside `resolve()` plus
  that one branch covers every path. Accepting a grant for an *already queued* job (by job id, or
  from a signed comment) does not resolve again, by design and as before: the publisher is weighed
  again at the recheck immediately before the launch, which a test exercises.
- **Paths that hold a prepared approval:** `prepare` and `submit` of `createDispatchControl`.
  Nothing else in the repository stores one.

## What changed

- **Provenance is its own contract (`@comforge/core`).** `verifySpecificationProvenance` takes the
  caller's trusted read of the repository and issue, the integrity facts
  `verifyPublishedSpecification` returned, the publisher identity the tracker API reported, and
  the repository's pinned policy. It returns one typed result that records each fact separately:
  `digestMatches` (integrity), `trust`/`matchedBy`/`strength` (provenance), `policyMode`, and
  `accepted` with a reason from a closed set. Identity is weighed before anything else, so a read
  of another repository or issue than the caller expects is `specification-mismatch` rather than
  silently rebound — that is the cross-repository replay case.
- **Ids, not names.** `accountIds` and `appIds` are GitHub's immutable numeric ids. `logins` and
  `appSlugs` are weighed only with `allowLogins`, are reported as a weak match, and are refused by
  the schema when set without it, so a weak pin is never silently ignored. A login pinned beside
  ids refuses an account whose login matches and whose id does not
  (`publisher-identity-conflict`): a same-name, different-identity account never inherits the
  pinned one's trust.
- **Apps, bots and delegation stay apart.** A bot account publishing through its own app is
  `app`; a person publishing through an app is `delegated-app`; a bot with no app is `bot`. Each
  matches on whichever of the two the policy pins, and the result always says which, so pinning an
  app does not also trust everybody who can drive it.
- **One gate, every read (`@comforge/dispatch`).** `SpecificationState` carries an optional
  `publisher`; `resolve()` weighs it for an initial candidate and again for a revision's own
  specification, and the delivery-resume branch weighs it too. A refusal is
  `publisher-untrusted`, classified `security-sensitive`, so automatic recovery never retries it.
  Scan items now carry the refusing provenance reason in `detail`, which is what an owner reads
  while moving from `observe` to `enforce`.
- **Fail closed, with a stated adoption path.** `enforce` with no identity to weigh is
  `publisher-unverifiable`; `enforce` with nothing pinned is refused by the configuration itself.
  A repository without `publishers` weighs nothing and behaves exactly as before 0.4.0, and
  `observe` computes the same verdict while refusing nothing. Nothing read from a repository, a
  task branch, an issue, a comment, an artifact or an agent can reach the policy.
- **Portable prepared requests (`@comforge/dispatch/control`).**
  `comforge-dispatch-prepared/v1`: a strict, canonically serialized record carrying the exact
  payload and its digest, the repository name and numeric id, the issue, the job id, the payload's
  own id and schema, an authorization's binding (ticket, specification digest, kind, revision pull
  request/head/review digest, agents, launches, delivery, inputs) or a command's authorization id,
  the requester and the admission context observed at preparation, a durable request identity, and
  the preparation and expiry. Its digest is SHA-256 over `comforge-dispatch-prepared/v1\n` plus
  canonical JSON, domain-separated from the authorization, command, envelope and grant digests.
- **Restoring verifies; it never reconstructs.** `restorePrepared` re-derives the payload's own
  signing digest *from the payload* and refuses a record whose stated digest differs, refuses a
  record whose top-level identity and payload disagree, refuses one whose bytes do not hash to the
  digest the host stored, refuses another schema or version outright, and refuses an expired one.
  It copies `expiresAt` and never recomputes it, mints no new request identity, and signs,
  approves and publishes nothing, so calling it on every held record at startup has no effect.
- **Host-owned persistence (`@comforge/mcp`).** `prepare` returns the portable record and its
  digest whether or not anything is stored, and writes it through an optional `PreparedStore`
  before answering (a store that refuses is `prepared-not-stored`, never a silently ephemeral
  preparation a host would believe was durable). A new read-only `restore` reads one back. `submit`
  accepts `{requestId}` or `{record, recordDigest}` beside the existing `{payload, payloadDigest}`,
  claims the record durably — exactly once — *before* the owner is asked, and then runs the
  unchanged path: current admission, the owner's approval of the exact digest by somebody who is
  not the requester, admission again after it, the host's signer, the dispatcher's pinned keys and
  one idempotent `issue.comment`. New typed stages: `restored`, `expired`, `stale`, `claimed`.
- **The host's store is the authority when it has one.** With a store configured, a record is
  always read back from it by its own request id, even when the caller also hands the bytes in, so
  a record the host never prepared, or has already forgotten, is `not-prepared` rather than
  published. There is no process-local map behind a durable host, and no caller-supplied path
  around its store.
- **Separation preserved.** A record is the request, never the approval: it holds no owner
  decision, signature, key id or credential, and a test asserts that. The requester, the owner's
  decision, the signer, GitHub's publication and the dispatcher's observation stay five different
  things, and `dispatcher: "not-observed"` is still on every answer.

## Verification

Every result below is from deterministic test doubles. Commands run at this branch's head:
`bun run lint`, `bun run typecheck`, `bun run validate` (24 checks), `bun run test`.

| Suite | What it covers |
|---|---|
| `packages/core/test/provenance.test.ts` (31 cases) | genuine owner publication; a forged marker whose digest verifies, by an untrusted author; the same login under another account id; a login pinned beside ids; a login match with and without `allowLogins`; a provider that states no identity; bot, app and delegated attribution; pinning only the app; revoked account, app and login; `enforce` with nothing pinned; cross-repository and cross-issue replay; a changed specification under a pinned publisher; `observe` and `disabled`; the policy schema's own refusals |
| `packages/dispatch/test/publisher.test.ts` (13 cases) | the dispatcher: a pinned account is queued; a forged marker is `publisher-untrusted` with `publisher-not-pinned` in its detail; a same login under another id is refused; no reported publisher fails closed as `publisher-unverifiable`; a pinned app is queued; no policy, `observe` and `disabled` behave as before; an enforcing policy pinning nothing is refused by the configuration; a publisher revoked between the approval and the launch stops the launch with nothing spawned; a revision inherits nothing |
| `packages/dispatch/test/prepared.test.ts` (31 cases) | what a record states is read out of the payload; an authorization that binds artifact inputs, and one whose input bytes were swapped in the store; a revision's pull request, head and review digest; commands; the record never outlives its payload; domain separation from the payload digest; JSON round-trip and key-order independence of the digest; an edited payload; a swapped payload digest; an edited issue, repository id, job id, payload id or binding; a stored digest that does not match the bytes; restoring twice changing nothing; expiry of the record and of the payload, never moved forward; another schema or version; non-objects; an unknown key; a payload that is not an authorization or command; binding to repository, binding, principal, request and issue; no signature, key or credential in a record |
| `tests/mcp/dispatchControl.test.ts` (16 new cases) | prepare, restart with only the host's store, restore, submit, publish once, and the real dispatcher applying it on its own poll; a duplicate submit from another instance as `claimed` with nothing approved or published twice; the claim taken before the owner is asked, so a denied approval is not retried blind; a payload edited in the store as `stale`; another version as `stale`; an expired preparation as `expired`, never refreshed; binding to the requesting principal; a caller-supplied record still meeting every later check (self-approval refused); a record a store never held as `not-prepared`; a caller's record digest that does not match its bytes, with no store; restoring three times changing nothing and still submitting afterwards; an unserved repository; the ephemeral default with no store; no secret in a record; a store that refuses to write; a command as portable as an authorization |

Cross-runtime: `bun test` runs under Bun; the same suites run under Node in CI's runtime matrix.
Canonical bytes and digest equality are asserted directly (`preparedBytes(...).equals(...)`,
`preparedDigestOf`) rather than inferred, and key-order independence covers the JSON a host's store
returns.

**Mutation checks.** Each critical check was removed and the suites re-run:

| Removed | Result |
|---|---|
| the payload-digest re-derivation in `restorePrepared` | `packages/dispatch/test/prepared.test.ts` fails ("a payload digest swapped for another request's is refused") |
| the record/payload agreement check | the edited-identity and edited-binding cases fail |
| the publisher gate in `resolve()` | every refusal case in `publisher.test.ts` fails: the job queues with no reason |

The two record checks are independently covered: an edit that changes a bound field is caught by
the agreement check, and an edit that only swaps the stated digest is caught by the re-derivation,
so neither check alone carries both cases.

**Overhead.** Preparation and restoration are one canonical serialization and one SHA-256 each
over a record of roughly 1 KB. All 24 cases of `tests/mcp/dispatchControl.test.ts`, including a
real dispatcher poll in several of them, run in 0.22 s. A host's restart cost is one `get` plus
that verification, which is why no separate figure is reported: it is not a meaningful fraction of
an approval that waits minutes for a person.

## What was not run

- **Real GitHub.** This change was implemented in a governed checkout that holds no GitHub
  credential, so the owner-authorized disposable fixture
  (`vikramrao1994/comforge-dispatch-e2e`) was not used: trusted versus spoofed real publication,
  persist-then-restart against a real host, signed comment read-back, and a real denied or stale
  request are **not run**, not passed. The specification's end-to-end scenarios should be run on
  that fixture, under the owner's authorization, before publication.
- **Real agent clients.** No Claude Code or Codex run: neither U4 nor U5 changes what an agent
  does, and the dispatcher-side tests drive a real dispatcher against a fake forge.
- **Independent blind subagent reviews.** Not run. The findings in this report are from the
  implementation and its own adversarial tests only, so the specification's independent review of
  publisher trust, persistence and replay, dispatcher recovery, API design and consumer DX is
  still outstanding.
- **Release rehearsal and publication.** `bun run release:plan` and the rehearsal were not run
  here; publication, real-repository permissions, signing-key activation and deployment are owner
  actions.

## Limits

- **Provenance is as good as the provider's answer.** The policy weighs what the tracker API
  reports. A compromised account or app that is pinned publishes acceptably, and an owner who
  pins a login instead of an id accepts a renameable name; the result says which it was
  (`strength: "weak"`), but it cannot make a weak identity strong.
- **A gate, not an authorization.** An accepted publisher admits a specification. The owner's
  signed authorization, the exact issue, head, review digest, artifact binding and launch budget
  are all still required, and no path was relaxed.
- **The lifecycle's own path is not gated yet.** `comforge start --issue --expect-digest` and
  `spec adopt` still admit a specification on integrity plus the digest the operator pinned on the
  command line. That is the attended path, where a person names the digest they read, so it is a
  much smaller exposure than unattended dispatch — but it is the same unkeyed digest. Adopting the
  same policy there means a `publishers` section in `comforge.config.json`, read from the trusted
  base revision, with its own migration; `verifySpecificationProvenance` is deliberately the
  reusable contract for it, so that change adds configuration and wiring, not a second verifier.
- **Host storage is the host's.** The library verifies a record every time it is read, but only
  the host can make its store authentic and its `claim` a real transaction. A record handed in by
  a caller is accepted as a *request* — every later check still runs — and a digest proves only
  that the bytes are self-consistent, never who wrote them.
- **No exactly-once external effect.** The claim is exactly once inside the host's store.
  Publication is idempotent through the writer's ledger, and a lost answer is settled by
  `reconcile`, which reads GitHub; nothing here claims an external effect happened exactly once.
- **Retention and rotation are configuration.** A host must `forget` a published, refused or
  expired record. Key rotation and revocation remain `authorization.revokedKeys` and the policy's
  `revoked*` lists, and a dispatcher reads its configuration once, at start.

## Next

1. Run the specification's real-GitHub and client scenarios on the owner-authorized fixture, and
   commission the independent reviews, before the release campaign.
2. Publish `@comforge/core`, `@comforge/github`, `@comforge/dispatch`, `@comforge/cli` and
   `@comforge/mcp` in one campaign, core first (github 0.8.0 requires core 0.5.0).
3. After publication, give the downstream consumer a migration recipe: replace its temporary
   durable submit composition with `prepare`/`restore`/`submit` and its own `PreparedStore`, and
   adopt `publishers` on its dispatcher. No downstream production change belongs to this issue.
4. Decide whether the lifecycle's own `start --issue` and `spec adopt` should read a `publishers`
   section from `comforge.config.json` on the trusted base, reusing `verifySpecificationProvenance`
   (see [limits](#limits)).
