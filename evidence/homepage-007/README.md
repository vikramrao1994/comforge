# Evidence: homepage-007 (issue #227, revision R3)

Behind [`docs/reports/homepage-007.md`](../../docs/reports/homepage-007.md).

- [`lab.jsonl`](lab.jsonl): one cold load per line, `before` (`main` at `3a4e0461`) and `after`, alternated,
  nine for each build and profile: largest and first contentful paint in ms, layout shift, main-thread
  time over 50 ms in long tasks, the paint after a press on a step, and transferred bytes by kind.
- [`review.md`](review.md): the accuracy review, finding by finding, and what was done.

The scenes and the records they rest on are data, not evidence kept here: `apps/website/lib/scenes.ts`, and
the transcripts in `docs/demos/`. Synthetic data, one machine, 27 December 2026. Nothing here runs in CI.
