---
name: contributor-website
description: Change the developer website (apps/website): audit the reuse inventory first, keep styling ownership and the motion vocabulary, and run the website checks.
category: contributor
---

# contributor-website

Change the developer website (apps/website) without adding a second owner for a decision.

## When to use

- A page, component, style or animation in `apps/website` changes.
- A doc, evidence file or release record that the site renders changes and its build breaks.

## Prerequisites

- `cd apps/website && bun install --frozen-lockfile` (its own lockfile, outside the workspace).
- Read [the frontend rules](../../docs/contributing/website-frontend.md) and its reuse inventory.

## Examples

```sh
cd apps/website
rg -n "<ComponentName>|useReveal|--motion-" app   # audit before implementing
bun run dev                                         # sync content, then a dev server
bun run check:design && bun run test && bun run generate && bun run test:e2e
```

## Decision rules

- Audit first: search the reuse inventory and `app/`; extend the owner of a decision instead of
  adding a sibling component, global rule or abstraction.
- Nuxt UI components and props before local markup; local `<style scoped>` for a component's own
  chrome; `main.css` only for decisions shared by independent consumers.
- Motion only for a named state change, only with the `--motion-*` tokens; an exceptional
  animation documents why and has an adjacent `prefers-reduced-motion` rule.
- Server HTML must be complete and readable; never hide visible content to animate it in.
- Facts come from the generator (`scripts/sync.ts`): never type a number, version or claim into a
  page; add it to `data/claims.json` with its source.
- Comparison rows need a primary source and its version or date; "not documented" is never
  "absent".

## Security boundaries

- Static only: no server routes, credentials, model calls or third-party requests in the client.
- No private or personal content; `bun run disclosure` scans the site's files.
- Never deploy, connect a host or add analytics: owner decisions.

## Validation

```sh
cd apps/website
bun run sync:check && bun run check:design && bun run test && bun run generate && bun run typecheck && bun run check:output && bun run test:e2e
```

## Failure and recovery

- `sync: claim … now gives …`: the source changed; update the claim value or the page wording.
- An axe or contrast failure in one theme: fix the semantic token, not the single element.
- `check:design` orphan rule: delete the global rule or move it to its only consumer.

## References

- [docs/contributing/website-frontend.md](../../docs/contributing/website-frontend.md)
- [docs/contributing/website.md](../../docs/contributing/website.md)
- [docs/decisions/0007-website.md](../../docs/decisions/0007-website.md)
