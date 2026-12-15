# Homepage 005: an immersive product homepage built from recorded evidence (issue #162)

The homepage now tells one story in seven chapters. The claim comes first, then a recorded
engineering session, then what makes it work (context, rules, delivery), then the measured proof
and the way in. Each chapter is a heading, one or two sentences and one large visual, on
full-width bands. Every visual shows recorded output of the published CLI, read from the demos
at build time. The page has 54% fewer words than before. Specification: issue #162 (digest
`e620ee68…`). Base: `7e72361`. Tested head: the head this report is committed in.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Baseline audit

Measured on the base build, served locally with gzip ([evidence](../../evidence/homepage-005/README.md)):

| | Base `7e72361` |
|---|---|
| Visible words in `<main>` (1440 px, after scrolling through) | 2,040 |
| Page height, 1440 / 390 / 360 px | 9,373 / 15,614 / 16,284 px |
| DOM elements, 1440 px (median) | 991 |
| Sections | 8: hero, evidence band, how it fits together (lifecycle, eight capabilities, proof strip, MCP module), validation (verdicts, language table, schematic, demo), four layer chapters, workflow simulation, recipes, links |
| Lighthouse 12 mobile (median of 5): performance, LCP, FCP, CLS | 93, **2,631 ms**, 2,556 ms, 0 |
| Lighthouse 12 desktop (median of 5): performance, LCP, CLS | 100, 574 ms, 0 |
| Working interactions | install copy, recipe tabs, validation demo (four languages, three cases), workflow playback, theme, search, the ambient ripple |

The base already missed the specification's mobile LCP target (≤ 2.5 s) under Lighthouse's
simulated slow 4G: the site-wide stylesheet (256 KB, 34 KB gzip) blocks the first paint, and the
shared entry chunk (182 KB gzip) is preloaded on every page. Neither belongs to the homepage
alone.

## Research

Five reference homepages were captured on 2026-12-15 at 1440 × 900 and 390 × 844 with
Playwright: full-page and first-screen screenshots, the type scale and the section order read
from the DOM, and video, motion and reduced-motion facts. The screenshots are attached to the pull
request, not committed. No asset, logo or copy was taken from them.

Observed (not proposed):

| Pattern | decapodlabs.ai | linear.app | vercel.com | warp.dev | stripe.com |
|---|---|---|---|---|---|
| Hero visual | a tabbed install-command card | real product UI | a brand mark | a live task grid | a gradient |
| Recorded demonstration | 3 films, click-to-play, poster and controls, no autoplay | no | no | static terminal shots | no |
| Oversized metrics | no | no | no | in charts only | 48 px stat rows |
| Full-bleed bands | dark / light / off-white | no | no | no | gradient and navy |
| Asymmetric text beside a visual | yes, repeatedly | partly | yes | yes | partly |
| H1, 1440 / 390 px | 96 / 36 px | 44 / 24 px | 64 / 48 px | 54 / 34 px | 44 / 34 px |
| Section headings, 1440 px | 50–60 px | 32 px | 56 px | 34 px | 32 px |
| Section padding | 120–136 px | 128 px | — | 56 px | — |
| Content width, text column | 1,220 px, text ≤ 615 px | 1,250–1,376 px | 1,080 px | 1,180 px | 1,266 px |
| Motion | near-static; motion only inside videos | scroll reveals | canvas | live grid | heavy (85 animations) |
| Words | ~1,567 | ~544 | ~121 (partial capture) | ~6,680 | ~2,230 |

Two capture limits: vercel.com rendered nothing below about 2,400 px, so only its hero and first
bands are evidenced; stripe.com was served in German (its structure was re-measured with an
English locale).

What was adapted, as proposals tested on this page: the primary reference's order (claim,
demonstration, how it works, proof, a closing call to action), its type scale and padding, its
full-width dark and light bands, its text column of about 60 characters, demonstrations that play
only when asked, and proof shown as evidence with its limits rather than as scale. Two things
were not adapted: a film (the session is real transcript output, smaller and searchable, with no
media to host) and a logo wall (there are no customers to name).

The art-direction mockups on the issue were pulled with `comforge artifacts pull --issue 162` and
verified (SHA-256) before implementation. Their seven chapters are the page's seven chapters;
their placeholder visuals ("Interactive product visualization") became recorded ones.

## The page

| Order | Chapter | Visual | Source of every value |
|---|---|---|---|
| 1 | Claim: "Your agents write code. Comforge makes the work hold together.", Get started, Watch it work, the install command, the clients with how far each was verified | the ambient field, now behind a full-height hero | `HERO`; the install line from the quickstart; the clients from `docs/integrations/README.md` |
| 2 | A recorded session (`#session`) | a terminal: context found, a change blocked, the agent's fix, `verify` PASS, pull request #101 | the demos' transcripts (`lib/session.ts`) |
| 3 | Repository intelligence (`#knowledge`) | the documents a search found converging into the cited section, with path, lines, size and index head | `decision-search` evidence (`lib/proofs.ts`) |
| 4 | Governance (`#governance`, `#validation`) | seven operations, each blocked, allowed or advisory, with what decides it and where it holds; the three validation verdicts; every language on request | transcripts, the published `@comforge/core` decisions, the recorded validation fixtures |
| 5 | Delivery (`#workflow`, `#artifacts`, `#ledger`) | one initiative's four stages with the artifact each left | `first-workflow` transcript; artifact and recovery evidence |
| 6 | Proof (`#proof`) | the four figures at up to 112 px; comparator, sample and status beside them | `data/claims.json`, `data/benchmarks.json` |
| 7 | Get started (`#start`) | choose the agent, copy the setup prompt; the install paths; the docs | `renderPrompt` over the CLI's adoption catalog |

Ownership and rules are in [the frontend rules](../contributing/website-frontend.md#homepage),
updated in the same change, with a new section on
[recorded evidence](../contributing/website-frontend.md#recorded-evidence). Five components were
added (`SessionReplay`, `ContextFlow`, `OperationGate`, `DeliveryTrail`, `AgentSetup`) and one
module (`lib/session.ts`). Four components that only the old homepage used were removed
(`CapabilityList`, `LayerProof`, `ProofStrip`, `CapabilityGlyph`), with the language-list helpers
and its generated file. No dependency was added.

Kept: the slate palette and both themes, the ambient scene and its one ripple, every docs route,
the install copy and the recipe tabs, the validation demo (now behind "Try each language"), and
the setup generator on `/start`, which the homepage now feeds through its URL. The workflow
simulation stays on `/showcase`, linked from the delivery chapter; its playback tests moved
there unchanged.

### The recorded session

The session is not a simulation. `lib/session.ts` reads the console blocks of three demo
transcripts, which CI re-records on every pull request against the published packages and a
local synthetic GitHub, and selects whole steps by their command. Each value the page states
(the blocking count, the error code, the commit, the pull request) is parsed from a recorded line.
If a transcript stops saying it, the build fails. The scenes come from three runs, and the page
says so: scenes 2 and 3 are one run (`security-blocked-regression`), scene 1 is
`decision-search`, scene 4 is `first-workflow`. Each scene links its full transcript. The only
display changes are listed in [recorded evidence](../contributing/website-frontend.md#recorded-evidence).

### Motion storyboard

| Moment | What moves | Trigger | Reduced motion |
|---|---|---|---|
| Arrival | the ambient field's single ripple (unchanged, 1,800 ms, once) | mount | static field |
| Scrolling into each chapter | one entrance (`useReveal`, 520 ms, once; not below 640 px) | first sight | none |
| Repository intelligence | the two connectors draw into the cited section (520 ms, once) | first sight, if it was below the screen at mount | drawn |
| Recorded session | lines print one by one (a command reads 900 ms, output 70 ms per line), scenes advance after 1.8 s; stops on pause, a scene chosen, leaving the screen, a hidden page | the reader presses Play | Play shows the last scene, every line |
| Governance | the verdict panel changes in place (240 ms) | the reader picks an operation | instant |

Nothing loops and nothing scrolls the page. The session's pace is a reading time, named beside
it, not a motion token.

## Claims on the page and their sources

| Claim | Source | Checked by |
|---|---|---|
| −35.5% tokens, −27.6% elapsed time, −34.4% cost, quality 3.83→4.25 | `evidence/benchmarks/guided-integration-001/results.json` via `data/claims.json` | `bun run sync:check` (fails on a changed value) |
| Compared guided against vanilla; 18 sessions, Claude Code 2.1.276, claude-sonnet-5-5, 6 tasks, 2026-11-30; exploratory, no significance claimed | the same results file (`setup`, `execution`, `status`) via `data/benchmarks.json` | unit test of `campaignMethod`; e2e |
| A campaign that found no saving | `docs/benchmarks/e2e-001-diagnosis.md` | link check |
| "Real output of the published CLI, re-recorded by CI on every change" | `docs/demos/README.md`; `bun run validate demos` | `lib/session.ts` tests: every shown output line is a line of its transcript |
| 3 blocking findings, publish refused (`validation-failed`), policy from the base branch | `docs/demos/security-blocked-regression.md` | parsed; a mismatch is a build problem |
| `git push` denied before it runs; the hook does not contain an agent | `docs/demos/tool-call-hook.md`; [tool-call enforcement](../concepts/tool-call-enforcement.md); [known limitations](../troubleshooting/known-limitations.md) | `lib/proofs.ts` |
| The hook denies a merge (`github-merge`); Comforge has no merge operation | [tool-call enforcement](../concepts/tool-call-enforcement.md) (prohibited codes) | review |
| Publishing an unverified or failed commit is refused; the exact passed commit is allowed, for that decision only | `data/policy.json`, decided at build time by the published `@comforge/core` | existing policy tests |
| An advisory check reports and does not block | [what enforces what](../contributing/enforcement.md) | review |
| Issue #100, digest, `agent/acme-101`, `verify` PASS on 619c70a, pull request #101 | `docs/demos/first-workflow.md` | parsed; unit test binds the commit to the pull request |
| A tampered file refused; a lost write checked, not resent | artifact-exchange and interrupted-recovery evidence | `lib/proofs.ts` |
| Clients and how far each was verified | `docs/integrations/README.md#what-was-verified` | e2e (`Cursor (untested)`) |

Nothing on the page is marketed as shipped that is not in a published release. The open
initiatives the specification names were checked: #147 is merged (its report is on `main`), and
#157 (dispatcher) and #158 (MCP follow-up) are not mentioned on the page. The MCP module that
#151 added is not repeated here; the MCP quickstart is linked from the last chapter.

## Measurements

Same machine, same Chromium, base and this change generated back to back and served locally with
gzip. Five runs per figure. Laboratory numbers, not field data.

| | Base | This change | Target |
|---|---|---|---|
| Visible words (1440 px, after scrolling through) | 2,040 | **949 (−53.5%)** | −50 to −65% |
| Words without JavaScript (all four scenes shown) | — | 1,313 | — |
| Page height, 1440 / 390 / 360 px | 9,373 / 15,614 / 16,284 | 7,423 / 10,639 / 10,862 | — |
| DOM elements, 1440 / 390 px (median) | 991 / 983 | 618 / 608 | — |
| Horizontal overflow at 360, 390, 768, 1024, 1440, 1920 px, both themes | none | none | none |
| H1 at 360 / 390 / 1440 / 1920 px | — | 39 / 41 / 100 / 112 px | 36–48 phone, 80–112 desktop |
| Chapter headings at 390 / 1440 / 1920 px | — | 36 / 67 / 72 px | 36–48 phone, 48–72 desktop |
| Lighthouse mobile: performance, LCP, FCP, CLS (median) | 93, 2,631 ms, 2,556 ms, 0 | 93, **2,629 ms**, 2,554 ms, 0 | LCP ≤ 2.5 s, CLS ≤ 0.1 |
| Lighthouse desktop: performance, LCP, CLS (median) | 100, 574 ms, 0 | 100, 588 ms, 0 | LCP ≤ 2.5 s |
| Lighthouse accessibility, best practices, SEO (both form factors) | 100, 100, 100 | 100, 100, 100 | — |
| Unthrottled local LCP, 1440 / 390 px (median) | 72 / 60 ms | 76 / 60 ms | — |
| CLS (worst run), idle long tasks, running animations after settling, third-party requests | 0, 0, 0, 0 | 0, 0, 0, 0 | — |
| Homepage document, gzip (`gzip -c`; `check:output` reports 19,122 B for this change) | 18,513 B | 19,109 B | ≤ 35,000 B |

**Mobile LCP misses the 2.5 s target, as the base did, and does not regress.** Under Lighthouse's
simulated slow 4G (150 ms RTT, 1.6 Mbps, 4× CPU) the median of five runs is 2,629 ms against the
base's 2,631 ms (runs 2,529–2,642 ms). The first build of this change measured 2,796 ms: it
preloaded ten chunks in the document's head, one per new interactive chapter. The interactive
chapters below the claim now hydrate when they come into view, which brings the preloads back to
eight and removed the regression. A run that also left the two static chapters unhydrated gained
nothing (2,630 ms) and was dropped. What remains is site-wide: the render-blocking stylesheet and
the shared entry chunk ([deferred](#deferred-findings)). Desktop (588 ms) and CLS (0) meet their
targets.

## Blind assessment

The rubric was written after the implementation and before any assessor ran, and was not changed
afterwards: [`rubric.md`](../../evidence/homepage-005/trial/rubric.md). Three Claude Sonnet
subagents, running in parallel and independently, each read both versions, labelled X and Y by a
seeded shuffle. They saw desktop tiles (1440 × 900, light), mobile tiles (390 × 844, dark) and
each version's page text, and nothing else. None knew which version was new.

| Dimension (1–5) | Base, median | This change, median | This change, per assessor |
|---|---|---|---|
| Marketing clarity | 3 | **4** | 4, 3, 4 |
| Visual hierarchy | 3 | **4** | 5, 4, 4 |
| Product credibility | 4 | **5** | 5, 5, 5 |
| Mobile usability | 3 | **4** | 4, 4, 4 |

Every median meets the target of 4. **One disagreement:** the second assessor scored the base
higher on marketing clarity (4 against 3). It found the new headline "vivid but abstract", with
the audience implied, not stated. The other two also called the headline abstract, but scored the
new version higher because the summary, both actions and the install line are on the first
screen. One assessor read only the first two desktop tiles of each version, though it read every
mobile tile and both texts. Scores, coverage and named weaknesses:
[`assessors.md`](../../evidence/homepage-005/trial/assessors.md).

Changed after the assessment, in response, and not re-assessed:

- **Client overclaim.** All three noticed that the client list ("Works with … Cursor, ChatGPT")
  had dropped the verification the base showed. Each client now carries it ("Cursor (untested)"),
  as the [writing guide](../contributing/writing.md#claims-and-numbers) requires.
- **Audience.** The kicker now says "Open-source engineering harness for coding agents".
- **Search highlights.** The session showed the search's raw markers («hour»). They are now drawn
  as emphasis; the text is as recorded.
- **Idle player.** The session's status said "Paused" before anything played; it now says
  "Ready", and the frame is shorter.

Limits: model assessors only, one model, three assessors, screenshots rather than a live page,
and a rubric written by the implementer. This is a check for regressions and obvious problems,
not user research.

## Verification

Run on this head, macOS, Bun 1.4.1:

| Check | Result |
|---|---|
| `bun run sync:check`, `check:design`, `test` (230), `typecheck`, `generate`, `check:output` (702 frozen anchors, 159 pages) | pass |
| `bun run test:e2e` (desktop and mobile projects; no-JS, reduced motion, axe in both themes, the ambient scene's lifecycle, the workflow on `/showcase`, no third-party requests, CSP headers) | pass |
| New tests: transcript parsing, display rules and build problems (`session.test.ts`); the hero's copy, the proof's method and a ceiling on the page's own words (`homepage.test.ts`); the chapters' order and anchors, the display sizes at 360–1920 px, overflow at 1920 px, the session's scenes, keyboard, user-started playback, pause, leaving the screen and reduced motion; the gate's verdicts by click and keyboard; the delivery trail's one commit; the proof's method; the setup prompt's agent, copy and hand-off to `/start`; every chapter read without JavaScript; axe in both themes after use | pass |
| Root `bun run lint`, `typecheck`, `validate`, `test` | pass |

Matched before and after screenshots (360, 390, 768, 1024, 1440 and 1920 px, light and dark, full
page) and the reference captures are attached to the pull request as verified artifacts, bound to
the tested commit.

## Revision after review

On the pull request, the owner decided three points, and CI found one fault the local run had
not:

- **The headline is now the brand headline.** The README, the social card (`tooling/brand/brand.ts`,
  rasterized again with `bun tooling/brand/social.ts`) and the prepared About text say *Your agents
  write code. Comforge makes the work hold together.*
  ([visual identity](../contributing/visual-identity.md#identity)). Applying the About text and
  uploading the social preview remain owner actions.
- **The MCP module stays off the homepage**, as above.
- **Mobile LCP gets no initiative of its own** for now; the measurements and the cause stay
  recorded [below](#deferred-findings).
- **CI: 2 px of horizontal scroll at 768 px.** On CI's Linux fonts the widest figure
  ("3.83→4.25") overflowed its column; on macOS it was already 1 px over its 320 px cell, inside
  the page's padding. The figures are now sized to their own column (container query units)
  instead of the viewport, which leaves over 20% to spare at every width on macOS (CI's fonts take about 9% of it), and a new test fails if any
  figure has less than 8% to spare at 360–1920 px, whatever the fonts.

- **CI: release rehearsal.** `@comforge/mcp` 0.17.0 was published after the last `main` build
  and before its release record existed, so every rehearsal refused it as "already released
  with different content". At the owner's request this pull request carries the records:
  `releases/records/mcp/0.17.0/` from a verified readback (the registry tarball against the
  `mcp/v0.17.0` tag file by file, 42 files, 0 differ, with provenance; its integrity is the
  registry's), and the planning baseline `releases/baseline/mcp/` copied from it. The rehearsal
  then passes for every package. The security check reports the baseline as a modified
  protected path (a warning, not a block), as every records round does. With the record, the
  docs that name the published `@comforge/mcp` now name 0.17.0 (`bun run validate versions`), and
  the `mcp-host` example pins it (installed from npm, type-checked and run on Node and Bun).
  Decision 0013 keeps 0.16.0, reworded: it is the release the harness and the hosted Worker
  adopted, and both still pin it; moving them is a separate change.

## Limits and residual risks

- The session's scenes come from three runs. The page says so, but a reader may still take the
  four scenes for one continuous session.
- The page's MCP module (#151) is gone; its content lives in the MCP reference and quickstart. A
  reader who wants MCP specifics has one link where there was a section.
- Without JavaScript, the session frame holds all four scenes. It is a fixed-height scrolling
  frame, so the page does not grow, but the reader scrolls inside it.

## Deferred findings

1. **Mobile LCP over 2.5 s, site-wide.** The render-blocking stylesheet (256 KB, 34 KB gzip,
   mostly Nuxt UI and Tailwind utilities for the whole site) and the shared entry chunk (182 KB
   gzip; it includes the search modal, `minisearch` and the command palette, which every page
   preloads) set the floor. Loading the search modal on first use and splitting the stylesheet
   per route are the candidates. Any such change should be measured on every route, not only the
   homepage; the owner chose not to open an initiative for it now (#163).
2. **The tabbed code panel on 390 px.** The tab row of `CodeCopy` is clipped at "Copy" and
   scrolls. All three assessors noticed it, in both versions.
3. **A re-assessment** after the post-trial fixes, ideally with human readers.
