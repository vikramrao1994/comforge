# Adopting an existing repository

Most repositories already have open issues, half-finished branches and pull requests written
before anyone installed Comforge. You don't have to start over: the work joins the governed
lifecycle where it is, and nothing in its history is rewritten.

![Diagram: before, a hand-written issue, branch and pull request reviewed on whatever the diff shows; after, spec adopt, adopt at the exact head, verify and deliver update the same pull request](../assets/diagrams/adoption.svg)

## 1. One configuration commit

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed           # review the plan and the owner decisions it lists
npx comforge init --governed --write
```

Merge `comforge.config.json` through your normal review: it is the one change to the base
branch an owner approves. Comforge reads its trusted configuration only from there. Then run
`npx comforge doctor` until `lifecycle.ready` is `true`.

Adopting issues needs `issues:update` in `security.capabilities`, an owner decision like the
authorization mode. Nothing here relaxes `specification.required`.

## 2. Adopt the issue

```sh
npx comforge spec adopt ACME-181 --issue 7                         # dry run: prints the content digest
npx comforge spec adopt ACME-181 --issue 7 --expect-content-digest <digest> --execute
```

The issue's current text becomes the specification exactly as written, and its title stays.
Comforge first posts a provenance comment with the original's SHA-256, then wraps the body with
a digest marker. If someone edits the issue between your dry run and `--execute`, the adoption
is refused as `stale`.

## 3. Adopt the pull request

```sh
npx comforge adopt ACME-181 --issue 7 --pr 12 --expect-head <head sha> --execute
npx comforge verify ACME-181
npx comforge deliver ACME-181 --title "Gadget command" --result result.json --execute
```

`adopt` binds the pull request at that exact head and writes nothing to GitHub. The commits up
to that head stay labelled as made outside the lifecycle, in `status`, in the pull request body
and in the completion record. Delivery then updates the same pull request; it never opens a
second one.

Forks, closed pull requests and pull requests against another base are refused.

## Or carry the work over

If you would rather start clean, publish a new specification and cherry-pick the existing
commits with `cherry-pick -x`, so the governed commit records where the code came from. Close
the old pull request as superseded.

## See it run

- [Recorded demo](../demos/adopt-existing-work.md): an issue and a pull request adopted, then
  delivered to the same pull request.
- [Recipe 18](../recipes/18-brownfield-adoption.md): both routes, executed in CI against the
  published CLI, with the errors you may meet.
