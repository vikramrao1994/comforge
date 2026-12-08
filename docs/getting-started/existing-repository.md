<a id="adopting-an-existing-repository"></a>

# Adopt your existing issues and pull requests

Bring a hand-written issue and an open pull request into the governed lifecycle where they are:
the issue becomes the specification, and delivery updates the same pull request. Nothing in
their history is rewritten. Use this page when a repository already has work in progress from
before Comforge was installed.

```sh
npx comforge spec adopt ACME-181 --issue 100    # dry run: prints the content digest to adopt
```

![Diagram: before, a hand-written issue, branch and pull request reviewed on whatever the diff shows; after, spec adopt, adopt at the exact head, verify and deliver update the same pull request](../assets/diagrams/adoption.svg)

## Before you begin

- **Packages:** `@comforge/cli` 0.18.2 (adoption needs 0.14.0 or later); Node.js 22.18 or later,
  or Bun 1.4 or later; Git 2.30 or later.
- **Repository:** a clone of the GitHub repository, with an open pull request from a branch of
  that same repository (not a fork) against the base branch, and the issue it implements.
- **Owner decisions, on the base branch:** `security.authorization`, and `issues:update` in
  `security.capabilities` to adopt an issue. Nothing here relaxes `specification.required`.
- **Credential:** the one the configuration names (`GITHUB_TOKEN` by default), set where the
  commands run.
- **Writes:** `spec adopt --execute` writes one provenance comment and the issue body. `adopt`
  writes only local state and an isolated checkout. `deliver --execute` updates the pull request
  and posts one completion comment on the issue. Every command that writes is a dry run without
  `--execute`.
- **Output:** the output below comes from the published CLI 0.18.2 against a local synthetic
  GitHub (repository `acme/widgets`, issue #100, pull request #102), not github.com.

<a id="1-one-configuration-commit"></a>

## 1. Make one configuration commit

Preview the governed configuration and the decisions it leaves to the owner:

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed
```

```text [output]
comforge init
  …
  ownerDecisions: ["security.authorization: operator (whoever runs the CLI with the credential decides each write) or owner-grant (an owner-signed grant per write); unset refuses every GitHub write",
    "security.capabilities: the default is pulls:create, pulls:update, issues:comment; add issues:create to publish new specification issues, issues:update to adopt existing issues (spec adopt) or replace a specification", …]
  written: false
  next: ["review the content, then rerun with --write"]
```

Write it with `npx comforge init --governed --write`, add the owner's decisions, and merge
`comforge.config.json` through your normal review: it is the one change to the base branch an
owner approves. Comforge reads its trusted configuration only from there. Then run
`npx comforge doctor` until `lifecycle.ready` is `true`:

```text [output]
  lifecycle: {"ready":true,"blockers":[],"notes":["spec publish (a new issue) needs issues:create, an owner decision on the base branch", …]}
```

<a id="2-adopt-the-issue"></a>

## 2. Adopt the issue

The issue's current text becomes the specification exactly as written, and its title stays. The
dry run prints the digest of the content you are about to adopt:

```sh
npx comforge spec adopt ACME-181 --issue 100
```

```text [output]
comforge spec
  ticket: ACME-181
  digest: 690bc57137cd…
  executed: false
  action: adopt
  adoption: {"issueNumber":100, … "originalContentDigest":"5a4ba2adccdb532468f9fe2e9516cb6b38a7b2e3b36d11e5d5a1859116b68c66","titleKept":"Add a gadget command"}
  next: ["review #100's current text: it becomes the specification exactly as written",
    "rerun with --expect-content-digest 5a4ba2adccdb532468f9fe2e9516cb6b38a7b2e3b36d11e5d5a1859116b68c66 --execute"]
```

Read the issue, then pass that digest back:

```sh
npx comforge spec adopt ACME-181 --issue 100 --expect-content-digest <digest> --execute
```

```text [output]
comforge spec
  ticket: ACME-181
  …
  executed: true
  action: adopted
  issueNumber: 100
  …
  authorization: {"mode":"operator"}
```

Comforge first posts a provenance comment with the original's SHA-256, the actor and the
authorization mode, then wraps the body with a digest marker. GitHub's edit history keeps the
original. If someone edits the issue between your dry run and `--execute`, the adoption is
refused as `stale`. A rerun replays, and finishes a partial run. Adoption never authorizes
executing the specification.

<a id="3-adopt-the-pull-request"></a>

## 3. Adopt the pull request

Bind the pull request at the exact head you reviewed. The dry run shows the plan:

```sh
npx comforge adopt ACME-181 --issue 100 --pr 102 --expect-head <head sha>
```

```text [output]
comforge adopt
  executed: false
  action: adopt
  plan: {"initiative":"ACME-181","branch":"feat/gadget", … "adoption":{"pullRequest":102, … "ungovernedCommits":1,"originalBody":"17 characters, kept", …},
    "boundary":"1 commit(s) 0ed32897bb22..317dc0c48095 were made outside the lifecycle and stay labelled so; verify, evidence and delivery from here on are governed",
    "writes":"local state and an isolated checkout only; no GitHub write"}
```

Then run it with `--execute`:

```sh
npx comforge adopt ACME-181 --issue 100 --pr 102 --expect-head <head sha> --execute
```

```text [output]
comforge adopt
  initiative: ACME-181
  executed: true
  action: adopted
  branch: feat/gadget
  …
  next: ["commit further work in …/widgets-agents/acme-181 with \"Ticket: ACME-181\"",
    "comforge verify ACME-181 (the adopted head is not verified until you do)",
    "comforge deliver ACME-181 … updates #102; it never opens a second pull request"]
```

`adopt` writes nothing to GitHub. The commits up to that head stay labelled as made outside the
lifecycle, in `status`, in the pull request body and in the completion record. Later commits in
the checkout carry the `Ticket: ACME-181` trailer.

## 4. Verify and deliver to the same pull request

`verify` runs your validation commands on the adopted head. Then deliver: the dry run shows it
will update pull request #102, not open a new one.

```sh
npx comforge verify ACME-181
npx comforge deliver ACME-181 --title "Gadget command" --result result.json
```

```text [output]
comforge verify
  initiative: ACME-181
  commit: 317dc0c4809540715341658b94f892ad90a37a74
  …
  status: PASS
  …
comforge deliver
  initiative: ACME-181
  executed: false
  delivery: planned
  stages: {"preflight":{ … "capabilities":["issues:comment","pulls:update"]},"publish":{ … "push":"up-to-date", … "pullRequest":{"action":"update","number":102}, …}, …}
```

`result.json` is the completion record of what was done;
`npx comforge complete --template implementation --outcome completed --json` prints a skeleton
to fill in ([recipe 18](../recipes/18-brownfield-adoption.md) has a complete one). Then execute:

```sh
npx comforge deliver ACME-181 --title "Gadget command" --result result.json --execute
```

Delivery keeps the pull request's title and its earlier description (below the governed
summary, hidden comments removed).

## Verify the pull request was updated, not duplicated

```sh
npx comforge status ACME-181
```

```text [output]
comforge status
  initiative: ACME-181
  stage: completed
  branch: feat/gadget
  …
  lastPublication: {"commit":"317dc0c4809540715341658b94f892ad90a37a74","prNumber":102, …}
  lastCompletion: { … "issueNumber":100,"commentId":103, … "outcome":"completed","prNumber":102, …}
  adoption: {"pullRequest":102, … "adoptedHead":"317dc0c4809540715341658b94f892ad90a37a74", … "ungovernedCommits":1, …}
```

`stage: completed`, with the publication and the completion on pull request 102, the one you
adopted, means delivery updated it in place. `ungovernedCommits: 1` is the commit made before
adoption, still labelled as such. People review and merge on GitHub; after the merge,
`npx comforge cleanup 102 --execute` removes the checkout. It never deletes an adopted pull
request's branch, which existed before the lifecycle.

<a id="or-carry-the-work-over"></a>

## Or carry the work over instead

If you would rather start clean, publish a new specification (`spec publish`, which needs
`issues:create`) and cherry-pick the existing commits with `cherry-pick -x`, so the governed
commit records where the code came from. Close the old pull request as superseded. Never write
lifecycle state by hand to make the old branch look governed.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `stale` | the issue, pull request head or specification changed since your dry run | review the current state and rerun the dry run |
| `config-invalid` naming `issues:update` or `issues:create` | the capability is not granted on the base branch | an owner decision; never weaken `specification.required` instead |
| `config-missing` | the base branch has no configuration yet | merge the configuration commit (step 1) |
| `specification-invalid` | `start --issue N` on a hand-written issue | `spec adopt` it (step 2), or publish a new specification |
| `not-found` "is not an initiative branch" | `revise` on a pull request that never joined the lifecycle | `adopt` it (step 3), or carry its commits over |
| `conflict` from `spec adopt` | the issue already carries another ticket's specification | adopt it under that ticket, or choose another issue |
| `authorization-required` | `security.authorization` is not set on the base branch | an owner decision ([authorization](../security/authorization-and-trust.md)) |
| `adopt` refuses | a fork, a closed pull request, one against another base, a head other than `--expect-head`, an edited specification, or a ticket or branch that already has an initiative | adopt only an open same-repository pull request against the base branch, at its current head, under a new ticket |
| `publish` refuses after adoption | someone pushed to the branch outside the lifecycle | reconcile it with `revise` |

Every other code: [errors](../reference/errors.md#cli-error-codes).

<a id="see-it-run"></a>

## Next steps

- [Recorded demo](../demos/adopt-existing-work.md): an issue and a pull request adopted, then
  delivered to the same pull request.
- New work from a specification you publish: [run a governed change](../guides/govern-writes.md).
- The end-to-end script CI runs for this task, both routes, against the published CLI and a
  local synthetic GitHub: [recipe 18](../recipes/18-brownfield-adoption.md).
