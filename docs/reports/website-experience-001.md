# Website experience 001: the work itself, shared context and recorded runs to step through (issue #203)

Specification: [#203](https://github.com/vikramrao1994/comforge/issues/203) and its revision, *visual-first Comforge, shared agents and
reusable engineering context*, which the owner confirmed in scope. Base: `7ce1a56d` (the merge of
#204, Comforge Studio). The issue's eight input artifacts (three HTML concepts, the technical
specification, the video storyboard, the scenario and acceptance matrix, the audit manifest and the
identity addendum) were pulled and verified by SHA-256 before work started; the concepts are
conceptual and nothing on the site is copied from them or presented as a release.

The initiative also carries Comforge Studio 0.1.5's release record, at the owner's request: the
site's new captures and tour are of that release.

## What was found first

Measured on the base build, on one machine, before any change (the method is
[below](#measurements)):

- **The homepage** was 11,454 px tall at 1440 px and 15,173 px at 390 px, with 1,696 words visible by
  default in its eight chapters. Its largest blocks were the constellation (924 px for 14 words),
  the recorded terminal session (538 visible words of transcript) and governance (2,276 px).
- **Workflows** read as a seven-step page of prose (916 words) and repeated its delivery story on
  **/showcase** (649 words), whose simulation was a five-stage illustration, not a recording.
- **Captures** were of Studio's predecessor at 0.1.0 while the Desktop page offered a later
  release; the hero showed the 0.1.0 inbox.
- **Identity**: Studio's agent face (#201) lived only in the desktop window; the site had no way
  to show who acts at a stage.
- **Reusable parts**: the site already owned the recorded demos and their build-time joins
  (`lib/session.ts`, `lib/connected.ts`), the capture pipeline bound to release records, and the
  playback lifecycle; this work extends those owners instead of adding siblings.

## What changed

### The homepage: six chapters

| Chapter | What a reader sees by default | Behind a disclosure |
|---|---|---|
| The claim, then the work (`#session`) | the headline, the positioning, three icon-led actions, a capture of Studio's workflow lane, then the Studio tour beside its chapters | the recorded terminal session; the tour's provenance and transcript |
| Connected agents (`#connected-agents`) | what agents share through one repository (roles with the faces of who takes them, four reused records each linked to its proof, what each client keeps), the recorded handoff, the three evidence notes with their limits | how a session finds what was decided (`#knowledge`); which client takes which path |
| Interactive workflow (`#workflow`, `#ledger`) | the playground | — |
| Comforge Studio (`#studio`, `#policy-review`) | what it is, the download, a policy edit under review | — |
| Governance and evidence (`#governance`, `#validation`, `#proof`, `#measured`) | what an agent may do, the three validation verdicts, the four figures under their conditions | every language; how it was measured |
| Get started (`#start`) | as before | — |

Every anchor the page had still lands on its content; the claims and limits stay beside what they
qualify (no lock-in and what it does not mean, untested clients, the stray local draft, the
campaign that found no saving).

### The workflow playground

One component on the homepage and on `/workflows` (`WorkflowPlayground`, replacing
`FlagshipWorkflow` and `ForgeStack`). Six scenarios, each a rail of stages with the face of who acts
and an inspector with the stage's evidence:

| Scenario | Evidence |
|---|---|
| Feature delivery | `docs/demos/first-workflow.md` |
| Policy violation | `docs/demos/security-blocked-regression.md` |
| Interrupted delivery | `docs/demos/interrupted-recovery.md` |
| Failing CI | released behaviour ([follow up after delivery](../guides/local-dispatch.md#follow-up-after-delivery), dispatch 0.7.0), labelled as documented over synthetic data |
| Parallel work | `docs/demos/parallel-agents.md` |
| Agent handoff | `docs/demos/connected-agents.md` |

Each recorded stage names a step of its transcript and a phrase that step must contain;
`lib/scenarios.ts` resolves it at build time and the build fails if a re-recorded transcript no
longer says it. A refusal shows its recorded exit status. Nothing in the playground runs a command,
reaches an agent or writes; a test asserts it makes no request of its own.

On `/workflows` the state is the page's link (`?scenario=&step=`): it loads, survives a reload, and
the back button returns to the scenario before; an unknown value falls back to the first stage and
nothing from the URL is shown. Copy link copies the canonical `/workflows` link with feedback.
Playback is the reader's and stops on any control, off screen, on a hidden page and on unmount;
with reduced motion Play settles on the last stage. The rail is one tab stop (arrows, Home, End).

### One agent face

`AgentAvatar.vue`, `utils/agentIdentity.ts` and the face's rules and identity tokens now live in the
website, which Studio's window already imported by path for its stylesheet, logo and button theme;
the window imports them the same way and keeps its own layout (`--agent-sheet`). No change to what
the window shows: its type check and its 225 tests pass. CI's desktop job runs for the two new
inputs (`DESKTOP_WEBSITE_INPUTS`), and the capture script archives the website's `app/` at a
release's commit so a later release still builds as released. No new package, no native code on
the site.

### Studio on the site

- **Captures** of 0.1.5, from its release record's commit, in both themes: eleven screens,
  including the workflow lane (now the hero's picture) and an execution. The 0.1.0 captures are
  removed with their entries. 1,895 kB in all (budget 2,000,000 B), at WebP quality 0.76; each screen
  is photographed after its view transition settles (0.1.5 added transitions; the first rehearsal
  photographed blank frames, which is how this was found).
- **The tour** (65 s, 973 kB, H.264, no sound): a job approved and followed to its pull request, a
  question answered, a blocked job, the workflow lane; seven chapters, captions written from the
  transcript, and what it does not show. Recorded by `capture-desktop.ts 0.1.5 --video` in WebKit
  from the release's own preview bundle over its synthetic data; states change through the
  preview's fake engine as the engine's records would. `lib/media.ts` checks the manifest on every
  build. The player is the browser's own, `preload="none"`; the poster loads only near the screen
  and captions are not a default track (both were fetched during load in the first measurement).
- **Navigation** says Studio (the route stays `/desktop`); the Studio page leads with the lane, the
  tour and the download, with signing notes on request and the limits visible.

### /showcase

Merged into `/workflows`: the playground replaces its simulation; the security explorer, the
artifact lifecycle and the case study are deep dives (`#policy`, `#artifacts`, `#case-study`). The
host redirects permanently (`public/_redirects`), and the page itself forwards with its section for
any other host. The router drops a fragment before a page mounts, so the page reads it with a
one-line head script.

## Measurements

Same machine (Apple silicon, Chromium from Playwright 1.65.2), the base build and the final build
served from disk. Heights and words at 1440×900 and 390×844 with reduced motion; words are the
visible text of `<main>` (closed disclosures excluded). LCP and CLS: 390×844 at 2×, Lighthouse's
slow 4G (150 ms RTT, 1.6 Mbps) and CPU 4×, cold cache, five runs, p75. Two transfer conditions:
**uncompressed** (as the earlier reports measured, so comparable with them) and **gzip** (as the
host serves).

| Route | Height 1440 | Height 390 | Visible words | Document gzip |
|---|---|---|---|---|
| `/` | 11,454 → 8,516 px (−25.6%) | 15,173 → 12,777 px (−15.8%) | 1,696 → 1,083 (−36.1%) | 26,361 → 29,892 B (budget 35,000) |
| `/workflows` (and `/showcase`) | 5,909 (+3,587) → 3,576 px | 8,637 (+5,950) → 5,765 px | 916 (+649) → 480 (−69% of both) | 11,095 → 16,765 B |
| `/desktop` | 7,817 → 8,184 px (+4.7%) | 9,277 → 9,796 px | 1,180 → 1,101 (−6.7%) | 11,833 → 13,745 B |

| Route | LCP p75, uncompressed | LCP p75, gzip | CLS p75 |
|---|---|---|---|
| `/` | 4,408 → 4,608 ms (+4.5%) | 1,144 → 1,128 ms | 0.028 → 0 |
| `/workflows` | 3,728 → 3,988 ms (+7.0%) | 1,016 → 1,056 ms (+40) | 0 → 0.0003 |
| `/desktop` | 4,140 → 4,308 ms (+4.1%) | 1,120 → 1,156 ms (+36) | 0.0009 → 0.010 |

Client JavaScript 658,817 → 669,752 B gzip (budget 900,000), largest chunk 185,068 → 185,113 B
(budget 250,000). No video byte is fetched until the reader plays.

What the numbers say:

- **The homepage's length** met the ≥25% target at 1440 px; at 390 px it is −15.8%, because the
  stacked visuals (the shared map, the handoff, the playground) are tall on a phone.
- **Default visible copy** fell 36% on the homepage, short of the revision's 40–50% target. The
  remaining words are, by count: recorded evidence the visuals show (the handoff, the gate, the
  verdicts, the playground's recorded command), the limits that qualify claims, and the figures'
  conditions; cutting them would remove what the specification asks to keep. On `/workflows`,
  which replaced two pages, it fell 69%.
- **First paint.** The first measurement of this work regressed the homepage's LCP by 1.8 s: the
  shorter hero put the capture into the first phone screen, where it became the largest paint,
  and the video's poster and captions loaded with the page. Both were fixed (the hero's line is
  back; the poster and captions load on demand); explorers on `/workflows` render when opened.
  What remains is the larger documents (the playground, the merged `/showcase`, the tour's
  transcript): +4–7% uncompressed, ≤40 ms gzip.
- **The Studio page** is longer (+4.7%), because it gained the tour.

## Accessibility, keyboard, no JavaScript, reduced motion

The browser suite (217 tests, desktop and mobile projects) passes, including axe (WCAG 2.2 A/AA)
in both themes on every main route and on the homepage after its demos were used, keyboard
operation of the playground, its reduced-motion settle, the no-JavaScript reading of every
chapter, and the forward from `/showcase` with and without JavaScript. Without JavaScript the
playground shows its first stage and, on `/workflows`, every scenario as text; the video plays in
the browser's player with captions in its menu; the explorers say they need JavaScript.

## Evidence

Attached to the pull request, bound to its head: before and after screenshots of `/`,
`/workflows` and `/desktop` at 1440 and 390 px in both themes (first screen and full page), the
playground's storyboard (every stage of every scenario, light; first and last, dark), the reduced
motion settle, two recordings of the playground used by keyboard alone (with and without reduced
motion), its accessibility tree, and the measurement files. The 0.1.5 captures and the tour are in
the repository, bound to the release record.

## The 0.1.5 release

Merging #204 started Studio's release on `7ce1a56d`. CI's Node 22 Linux test job hung until its
30-minute limit and was cancelled; the CI gate failed, and the release refused: *nothing is
released from a commit CI did not pass*. The other five test combinations had passed; the
cancelled job left no log. The owner re-ran CI (it passed) and the release; the first re-run read
the gate before CI had finished and refused again; the second passed it, and the owner approved
the release environment. The workflow published the release (20:09 UTC) and then failed its own
last check, reading the new tag without a credential (HTTP 403); the tag read without a credential
minutes later (HTTP 200).

`releases/desktop/0.1.5.json` is the release's `desktop-release-0.1.5.json`, byte for byte. The four
hashes and sizes in it and every line of both `SHA256SUMS` files match the downloaded files.

## Verification

```sh
bun run validate && bun run test                       # repository
cd apps/website && bun run sync:check && bun run check:design && bun run test \
  && bun run generate && bun run typecheck && bun run check:output && bun run test:e2e
cd apps/desktop && bun run typecheck && bunx vitest run
```

All pass on the delivered head. `diagrams:check` is unaffected (no diagram changed).

## Limits and what is not done

- **No narrated end-to-end walkthrough** (3–4 minutes) of a real run: it needs a recording of a real
  agent on a real repository, which needs a separate, scoped owner authorization. The tour is the
  released window over synthetic data, and says so.
- **One video, light theme**; the focused clips are its chapters, each a shareable link, not
  separate files (no extra bytes in the repository).
- **No user test** was run: no first-time visitors took part, so nothing is claimed about
  comprehension or conversion. No analytics were added.
- **Copy and phone length** are short of their targets, as measured above.
- **The Cloudflare redirect** (`_redirects`) is checked by the local preview's forwarding page and
  tests, not on the host; it is verified after deployment.
- **The deployment** happens from the merged commit through the existing host; its build footer
  and the critical routes are to be checked after the owner merges.

## Owner actions

- Review and merge the pull request; after deployment, check the build footer, `/`, `/workflows`,
  `/showcase#policy` (it should arrive at `/workflows#policy`), `/desktop` and the update feed
  (`/desktop/updates/preview.json` should offer 0.1.5).
- Optionally re-run the failed last check of the 0.1.5 release workflow, so its run reads green;
  the release itself is published.
