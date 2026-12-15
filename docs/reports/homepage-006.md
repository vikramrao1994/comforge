# Homepage 006: a visual identity of its own, and connected agents over MCP (issue #165)

The homepage now shows why connecting different agents through MCP matters, from a recorded
run rather than a claim. A new chapter after the recorded session, *Different agents. One
engineering context.*, lets the reader choose a client and see which of three paths it takes to
the same repository records: the local CLI and hook, an MCP host's read-only principal, or a
principal the host authorized to write. It also says how far each client was verified. A
recorded cross-agent run follows, stage by stage. The page also gains a visual grammar of its
own: a constellation in the hero, evidence packets, rails, a precision grid and one restrained
signal accent. The grammar recurs in knowledge, governance, delivery, proof and adoption.

Specification: issue #165 (digest `1b7ba528…`). Base: `338ceb9` (main after #163). Tested head:
the head this report is committed in.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Inputs and baseline

The issue's four artifacts were pulled with `comforge artifacts pull --issue 165`, and all four
matched their manifests' SHA-256:

- `connected-agents-desktop.svg` (`9877fa6b…`)
- `connected-agents-mobile.svg` (`52250626…`)
- `cross-agent-storyboard.md` (`d574bcbc…`)
- `mcp-capability-claim-matrix.md` (`f93b36d4…`)

They were used as art direction, not copied. Kept: the hero's orbit around a terminal mark, the
kicker "Connected engineering / MCP", the clients above one Comforge node, the shared records
below it, and the storyboard's five steps. Changed after the audit:

- The orbit names the product's real records and links each to its chapter, instead of six
  abstract nouns.
- The client boxes became three permission lanes, because one box per client cannot say who may
  do what.
- "ChatGPT · Coding agent · Custom host" became five named clients, each with its verification.

Baseline, measured on `338ceb9` with homepage-005's scripts ([evidence](../../evidence/homepage-006/README.md)):

| | Base `338ceb9` |
|---|---|
| Visible words in `<main>` (1440 px, after scrolling through) | 949 |
| Page height, 1440 / 390 / 360 px | 7,434 / 10,654 / 10,859 px |
| DOM elements, 1440 / 390 px | 618 / 608 |
| Lighthouse mobile, median of 9: performance, LCP, FCP, CLS | 93, 2,631 ms, 2,556 ms, 0 |
| Lighthouse desktop, median of 9: performance, LCP, CLS | 100, 591 ms, 0 |
| MCP on the page | the client list in the hero and one "MCP server" link at the end; no chapter |

## Evidence and verified support

Read before any page text was written:

- [homepage-005](homepage-005.md)
- [visual-language-001](visual-language-001.md)
- [mcp-followup-001](mcp-followup-001.md)
- the [MCP reference](../reference/mcp.md)
- the [artifact guide](../guides/exchange-artifacts.md)
- [integrations](../integrations/README.md#what-was-verified)
- [known limitations](../troubleshooting/known-limitations.md)

Versions in the harness: `@comforge/cli` 0.21.0, `@comforge/mcp` 0.17.0,
`@comforge/artifacts` 0.2.1.

| Capability (the issue's claim matrix) | On the page | Why |
|---|---|---|
| Shared knowledge | the read-only lane; the knowledge chapter | recorded retrieval with path, lines and index head (unchanged) |
| Artifact handoff | "Files, verified on read" (`#artifacts`); the repository case | manifest and bytes verified separately; the CI fixture cannot cover it, see below |
| Remote hosting | the read-only and authorized lanes; ChatGPT's path | verified on the reference consumer's deployed host, with its limits named |
| Scoped writes | the relay's principals and their decisions; the read-only principal's refusal | recorded in the connected-agents demo |
| CLI/MCP interoperability | the relay: MCP, CLI, CLI, CLI, MCP over one issue, one commit | recorded in the demo |
| Recovery | the delivery chapter's reconciled write (unchanged) | recorded |
| MCP Apps, host Tasks | not on the homepage; the MCP reference is linked | mcp-followup-001: "no named agent client was driven" against the explorer; no client is claimed to render it or to poll tasks |
| Dispatcher | omitted | #157 is open: not shipped |

## Research

The five product homepages were captured on 2026-12-15 for #163. Those captures are attached to
#163 and were reused here, not retaken. Three questions were new: how each site presents
connected tools or several agents, and what modelcontextprotocol.io says MCP currently is. They
were read the same day, as text, not as screenshots, so visual claims about those pages are
limited to what their text states.

Observed, not proposed:

| | decapodlabs.ai | linear.app | vercel.com | warp.dev | stripe.com | modelcontextprotocol.io |
|---|---|---|---|---|---|---|
| Several agents or clients | named in text (Codex, Claude Code, Cursor, …); "Watch two agents work together" as a film | text cards: integrations, a Linear MCP card | named in text ("Claude Code, Codex, Cursor, or OpenCode") | a live roster of agents; "any agent" | no | clients named as text links |
| How a connection is drawn | a vertical stack: idea, agents, kernel, repository & CI | not visible in text | not visible in text | a "blueprint" node graph with integration icons | none | "a standard in the middle": AI applications on one side, data and tools on the other |
| Who may do what | stated as "host and enforcement limits", in text | — | — | — | — | — |

And the protocol, as of 2026-12-15:

- The latest specification revision is 2026-07-28.
- Tasks is an extension at stage Beta, not core.
- MCP Apps is an official extension at stage Stable.

What was adapted, as proposals tested on this page:

- One diagram that draws the connection, and also who may do what along it. No reference does
  both: Decapod Labs states limits in text, Warp draws a graph without permissions.
- A selectable client in place of a logo row.
- A recorded run in place of a film.

Not adapted: logos (none are ours to show), a film (the run is recorded text, searchable and
re-recorded by CI), and any copied branding or composition.

## The cross-agent story

The issue prefers a reproducible CI fixture, with an explicit transport and principal at each
step. The demos' synthetic GitHub has no issue-artifact or release-asset storage, and the
artifact exchange calls api.github.com directly, so a CI fixture cannot carry the files. The
story is therefore told in three parts. Each says what it is.

1. **The relay: a new CI-recorded demo,
   [`connected-agents`](../demos/connected-agents.md).** One MCP host over Streamable HTTP has
   three principals. The planner holds `publisher`, the reviewer `reviewer`, the reader only
   `read-only`. The coding agent uses the CLI in its own checkout.

   | Step | Actor · transport · principal | Recorded value |
   |---|---|---|
   | Plan | planning client · MCP · planner | issue #100, digest `3d2ee332…` |
   | Build | coding agent · CLI, local checkout · none | `start --expect-digest` with that digest |
   | Verify | coding agent · CLI · none | PASS on `b606b619…` |
   | Deliver | coding agent · CLI · none | pull request #101 for that commit |
   | Review | review client · MCP · reviewer | issue verified, PR head and validation evidence read; advisory review bound to `b606b619…` |

   The same host refused the reader's review: the tool is not listed for its principal. The
   clients are the official MCP TypeScript SDK, not hosted models, and the page says so. CI
   re-records the demo on every pull request (`bun run validate demos`). `lib/connected.ts`
   fails the build if any join breaks: the digest published and the digest started; the commit
   verified, the PR head, the commit in the evidence the reviewer read and the head its review
   is bound to; the reader's refusal; the review's integrity.
2. **Files: the existing [`artifact-exchange`](../demos/artifact-exchange.md) demo** (the SDK,
   CI-recorded). A file is pulled only when its SHA-256 matches; a tampered one is refused.
3. **This repository's own case: #162 to #163**, read from GitHub with the published CLI
   ([`repository-case.json`](../../evidence/homepage-006/repository-case.json)):
   - A remote MCP host published the specification and three mockups. Which chat client called
     the host is not recorded here.
   - Claude Code pulled the files verified.
   - Twelve screenshots are bound to `e84a9c8`, the first tested head. The pull request merged
     at `a2e8c74`, with later fixes and no new screenshots. The page states both.
   - No connected review was recorded; a person reviewed and merged. The page says so.

The page shows shared, durable records, never agent-to-agent messaging or automatic
orchestration.

## The page

| Order | Chapter | Visual | Source |
|---|---|---|---|
| 1 | Claim | the ambient field (unchanged); the **constellation**: the repository mark at the centre, decisions, rules, evidence, artifacts and pull requests on the inner orbit, MCP over HTTP or stdio and the CLI on the outer one, each a link to its chapter | `CONSTELLATION`; a map, not evidence |
| 2 | Recorded session (`#session`) | unchanged | the demos' transcripts |
| 3 | **Connected agents (`#connected-agents`)** | five clients with their verification; three lanes, the chosen client's live; the relay; files and the repository case (`#artifacts`) | `CONNECTED_CLIENTS` (each label is `CLIENTS`'), `connected-agents` demo, case record |
| 4 | Repository intelligence | unchanged, provenance as packets | decision-search evidence |
| 5 | Governance | unchanged, the decision as a packet | transcripts, `@comforge/core` |
| 6 | Delivery (`#workflow`, `#ledger`) | the four stages on a rail, one packet each; the file exchange moved to chapter 3 | first-workflow transcript |
| 7 | Proof | unchanged, on the dark grid | claim register |
| 8 | Get started | the agent, and **where it connects**: on this machine, or also a remote MCP host | `renderPrompt` |

The remote choice adds a step to the setup prompt. It says to prepare the host but not deploy,
expose or connect it, which are owner actions. It names the owner's prerequisites: their own
authentication mapping each caller to a principal, the host's GitHub credential read by the
host's code and never pasted anywhere, and the configuration on the base branch. It says to
start every principal read-only, to grant writes only through a profile and host governance, and
to keep execution local. It lists which clients were verified against a remote host. It asks for
no credential, and the choice travels to `/start` as `connection=remote` (validated, like every
option). `/start` and `/showcase` are otherwise unchanged.

Ownership, the grammar's rules and the inventories are in
[the frontend rules](../contributing/website-frontend.md#visual-grammar); the signal is recorded
in [the visual identity](../contributing/visual-identity.md#identity). The social card is
unchanged: the grammar needs the page's labels and links to mean anything.

### Visual grammar

| Element | Means |
|---|---|
| Node: a dot; a diamond for a way in | a record, a client, a stage |
| Connector: a hairline, dashed where not taken | a relationship or a path |
| Orbit | what surrounds one repository (the hero only) |
| Rail | an order of stages (the relay, delivery) |
| Evidence packet | one recorded value with what it is |
| Precision grid | a working surface behind a full-width band |
| Signal: cyan 700, cyan 300 on dark, `#a5d8e8` on code panels | a live path or a binding, never alone |

`check:design` refuses the signal outside the grammar's owners, and in an owner that names no
non-colour cue (`data-on`, `data-bound`, `data-reached`, `:checked`). No dependency was added.

### Motion storyboard

| Moment | What moves | Trigger | Reduced motion |
|---|---|---|---|
| Arrival | the ambient ripple (unchanged); the constellation is static | mount | static |
| Choosing a client | the lanes and the detail change in place (`--motion-base`) | click or arrow keys | instant |
| The relay | the rail fills to the chosen stage (`--motion-slow`); stages advance every 3.2 s, a reading time | the reader presses Play; stops on pause, a stage chosen, leaving the screen, a hidden page | Play settles on the last stage |
| Everything else | unchanged from homepage-005 | | |

Nothing loops, nothing scrolls the page, and the live regions speak only after the reader acts.

## Claims on the page and their sources

| Claim | Source | Checked by |
|---|---|---|
| Each client's verification ("deployed host", "registration", "live sessions", "SDK client") | `docs/integrations/README.md#what-was-verified`, through `CLIENTS` | unit test: `CONNECTED_CLIENTS` takes `CLIENTS`' label; e2e |
| ChatGPT: files read as embedded resources; images dropped, links not fetched | integrations table; [artifact guide](../guides/exchange-artifacts.md#what-each-client-receives) | unit test |
| A remote chat client never takes the local CLI; coding agents do | the hook and plugin are local ([tool-call enforcement](../concepts/tool-call-enforcement.md)); ChatGPT reaches only a remote host | unit test; e2e |
| Read-only, authorized: writes "if granted" | MCP reference (profiles, host governance) | demo listing parsed |
| No host principal can start, verify or deliver | MCP reference: executing tools need an `IsolationProvider`; the demo host has none | parsed from the demo; unit test |
| The relay's five stages, values, decisions and refusal | `docs/demos/connected-agents.md` and its data | `lib/connected.ts` joins, at build time; unit tests; CI re-records the demo |
| "Recorded by CI … SDK clients (not hosted models)" | the demo's header and notes | e2e |
| A tampered file is refused | artifact-exchange evidence | existing `lib/proofs.ts` |
| #162 to #163: three mockups through a remote MCP host, pulled verified, screenshots on `e84a9c8`, merged at `a2e8c74`, no connected review | `evidence/homepage-006/repository-case.json` | `buildRepositoryCase` at build time; unit test |
| The remote prompt's prerequisites and limits | [recipe 17](../recipes/17-remote-http-mcp.md), the MCP reference, the integrations table | unit tests; e2e |

Not on the page: the dispatcher (#157, open), the knowledge explorer and host tasks (not tried
in any chat client), and Cursor in the chapter (untested; it stays in the hero's list as
"untested").

## Measurements

The same machine and Chromium were used for both builds, each generated and served locally with
gzip. Nine Lighthouse runs and five browser runs per figure. These are laboratory numbers, not
field data.

| | Base | This change |
|---|---|---|
| Visible words (1440 px, hydrated) | 949 | **1,164** |
| Page height, 1440 / 390 / 360 px | 7,434 / 10,654 / 10,859 | 9,239 / 13,242 / 13,473 |
| DOM elements, 1440 / 390 px | 618 / 608 | 846 / 836 |
| Horizontal overflow at 360–1920 px, both themes | none | none |
| H1 and chapter headings at 360 / 1440 px | 39 / 100 px; 36 / 67 px | unchanged |
| Lighthouse mobile: performance, LCP, FCP, CLS (median of 9) | 93, 2,631 ms, 2,556 ms, 0 | 92, **2,798 ms**, 2,500 ms, 0 |
| Lighthouse desktop: performance, LCP, CLS (median of 9) | 100, 591 ms, 0 | 100, **637 ms**, 0 |
| Lighthouse accessibility, best practices, SEO | 100, 100, 100 | 100, 100, 100 |
| Unthrottled local LCP, 1440 / 390 px (median) | 80 / 64 ms | 96 / 72 ms |
| CLS (worst run), idle long tasks, running animations after settling, third-party requests | 0, 0, 0, 0 | 0, 0, 0, 0 |
| Homepage document, gzip (`check:output`) | 19,122 B (homepage-005) | 23,871 B (budget 35,000 B) |

**The page is 215 words over the base and 114 over the issue's ceiling of 1,050.** The new
chapter accounts for 237 words. Some of that is recorded evidence a reader needs: the command
output of the shown stage, five clients' verification labels, and the limitations of ChatGPT's
path and of the repository case. To pay for it:

- Delivery lost 24 words: its stage prose became packets, and the file exchange moved to the new
  chapter instead of being said twice.
- The validation caption, the setup note and the chapter's own lead were shortened.
- The relay's live region stays empty until the reader acts.

Cutting further would have removed a limitation or a verification label, which the issue rules
out. The page is also about a quarter taller. Most of that is the chapter on a phone (about
2,000 px): the lanes stack and the relay keeps a fixed 25 rem frame so that hydrating never
moves the page.

### Lighthouse LCP: a regression, and what it is

**Mobile LCP is 167 ms slower in Lighthouse's simulation (2,798 against 2,631 ms), and desktop
46 ms slower (637 against 591 ms).** FCP is unchanged or better: 2,500 against 2,556 ms. The
LCP element is the same headline. CLS stays 0. Unthrottled local LCP is within a few ms: 96 / 72
against 80 / 64 ms at 1440 / 390 px. The issue asks for no meaningful regression, and this one
is not resolved. It is recorded here for the owner to judge.

What was measured, each a controlled variant against the base (7 to 9 runs):

- **Mobile is a step, not a slope.** Single runs land on about 2,630 or about 2,800 ms, one
  simulated round trip (150 ms) apart. The base lands on the fast step in 9 of 9 runs, this
  change in 1 of 9.
- **Ruled out for mobile:**
  - the document's size: the base padded to 25.7 KB gzip stays fast;
  - the new chapter: this change without its HTML stays slow;
  - the hero and the constellation: the base with this change's hero stays fast, and this change
    without the constellation stays slow;
  - the stylesheet: this change with the base's stylesheet stays slow;
  - the prefetch hints for the new lazy chunks: removed, it stays slow;
  - the components' inlined scoped CSS: converted to utilities, it stays slow;
  - hydration: no mismatch, and one LCP entry.
- **Where it is:** this change's document head over the base's body is slow, and the base head
  over this change's hero is fast. The heads differ in asset hashes, chunk lists and small inline
  styles, but none of those, swapped alone, moved the result. The likely mechanism is Lantern's
  simulation (an inference, not proven): it adds to the LCP path the requests and script work
  that the observed, unthrottled run happened to start before its first paint, so a small change
  in that ordering moves the estimate by a whole round trip.
- **Desktop:** the cost is the constellation's geometry (without it, 590 ms). Two changes brought
  it from 656 to 637 ms: the constellation is now server-rendered and never hydrated, so its code
  and the chapter's data left the page's preloaded chunk, and its strokes no longer use
  `vector-effect`.
- **Tried and rejected:** `content-visibility: auto` on the chapters below the hero recovered
  desktop fully (593 ms), but not mobile. It also hides skipped chapters from the page's text and
  from full-page captures (312 of 1,164 words were measured), and the scrollbar jumps as
  estimated heights are replaced.

The site-wide causes homepage-005 found (the render-blocking stylesheet and the shared entry
chunk) were not reopened, as the issue asks.

## Blind assessment

The rubric is homepage-005's four dimensions plus the issue's two, visual distinctiveness and
MCP comprehension. It was written before any assessor ran and was not changed afterwards:
[`rubric.md`](../../evidence/homepage-006/trial/rubric.md). Three Claude Sonnet subagents ran in
parallel and independently. Each read both versions, labelled X and Y by a seeded shuffle, as
full-page desktop tiles (light), mobile tiles (dark) and the page text. All three read every
tile and both texts.

| Dimension (1–5) | Base, median | This change, median | This change, per assessor |
|---|---|---|---|
| Marketing clarity | 5 | **5** | 5, 5, 5 |
| Visual hierarchy | 4 | **4** | 4, 4, 4 |
| Product credibility | 4 | **5** | 4, 5, 5 |
| Mobile usability | 4 | **4** | 4, 4, 4 |
| Visual distinctiveness | 3 | **4** | 4, 4, 4 |
| MCP comprehension | 1 | **4** | 4, 4, 4 |

Every median meets the target of 4. **One disagreement:** A1 scored credibility 4 for both
versions, where the others gave this change 5. No assessor scored this change below the base on
any dimension. All three named the same costs: the chapter is dense and long on a phone, and in
a static screenshot it shows only ChatGPT's paths and a frame cut mid-transcript. (The
screenshots are the server state; hydrated, the frame shows one stage.) A1 and A2 read "Every
client works on the same repository records" as possibly implying equal capability. The lead now
says "with only what your host grants it" (changed after the assessment, not re-assessed).
Replies, coverage and weaknesses:
[`assessors.md`](../../evidence/homepage-006/trial/assessors.md).

Limits: model assessors only, one model, three assessors, static screenshots rather than a live
page, and a rubric written by the implementer. This is a check for regressions and obvious
problems, not user research.

## Verification

Run on this head, macOS, Bun 1.4.1:

| Check | Result |
|---|---|
| `bun tooling/demos/demos.ts --check --demo connected-agents` (the new demo re-records byte for byte) | pass |
| `apps/website`: `sync:check`, `check:design` (with the new `signal` rule), `test` (246), `generate`, `typecheck`, `check:output` (homepage document 23,871 B gzip) | pass |
| `bun run test:e2e` (214; desktop and mobile; no-JS, reduced motion, axe in both themes after the session, the gate, the clients and the relay were used) | pass |
| New tests | `connected.test.ts` (stages, principals, joins and the build problems they raise, the repository case); `homepage.test.ts` (client labels from `CLIENTS`, lanes, constellation anchors, the kicker says MCP); `setupPrompt.test.ts` (the remote step, no credential, URL validation); `design.test.ts` (the signal rule); e2e: chapter order with `#connected-agents`, the constellation's links, client and permission labels, the relay's keyboard, playback, pause, leaving the screen, reduced motion and quiet live region, the remote setup choice through to `/start`, the grammar across chapters, no-JS reading of the relay and the clients |
| Root `bun run lint`, `typecheck`, `validate`, `test` | pass |

Matched before and after screenshots (360 to 1920 px, light and dark, full page) and the
assessors' tiles are attached to the pull request as verified artifacts, each bound to the
commit it shows.

## Limits and residual risks

- The relay's clients are SDK stand-ins on a synthetic GitHub. Real hosted clients are evidenced
  only by the integrations table and the repository case, and the page says which is which.
- The file exchange is shown from the SDK demo and the repository case, not in the relay, for
  the reason given above.
- The chapter is long on a phone, and the client choice needs a tap to show the coding agents'
  paths.
- The word count is over the ceiling, for the reason given above.
- Lighthouse's mobile LCP is one simulated round trip slower and desktop 46 ms slower, both
  [unresolved](#lighthouse-lcp-a-regression-and-what-it-is). Unthrottled LCP, FCP and CLS are
  unchanged.
- `CodeCopy`'s tab row still clips at 390 px. This change does not touch `CodeCopy`, and it stays
  [deferred](homepage-005.md#deferred-findings).
