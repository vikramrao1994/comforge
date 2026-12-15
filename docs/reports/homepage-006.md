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

**Revised twice on the pull request.** The sections up to [Verification](#verification) describe
the first delivery (`9b978e4`). [Revision 1](#revision-1-visual-storytelling) and
[Revision 2](#revision-2-positioning) changed the hero, the chapter order, the connected-agents
chapter, delivery and validation. Where they differ from the first delivery, the revision
sections and [the measurements after them](#measurements-after-the-revisions) are current.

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
| After the revisions: `test` (250), `test:e2e` (215), `check:output`, and the demo re-recording | pass |
| `bun run test:e2e` (214; desktop and mobile; no-JS, reduced motion, axe in both themes after the session, the gate, the clients and the relay were used) | pass |
| New tests | `connected.test.ts` (stages, principals, joins and the build problems they raise, the repository case); `homepage.test.ts` (client labels from `CLIENTS`, lanes, constellation anchors, the kicker says MCP); `setupPrompt.test.ts` (the remote step, no credential, URL validation); `design.test.ts` (the signal rule); e2e: chapter order with `#connected-agents`, the constellation's links, client and permission labels, the relay's keyboard, playback, pause, leaving the screen, reduced motion and quiet live region, the remote setup choice through to `/start`, the grammar across chapters, no-JS reading of the relay and the clients |
| Root `bun run lint`, `typecheck`, `validate`, `test` | pass |

Matched before and after screenshots (360 to 1920 px, light and dark, full page) and the
assessors' tiles are attached to the pull request as verified artifacts, each bound to the
commit it shows.

## Revision 1: visual storytelling

After the first delivery, a review of the desktop dark screenshot at `9b978e4` found the
engineering and evidence sound but the page "too documentation-like". It was published as a
discussion comment on #165 with three verified artifacts: two mockups and a motion note. The
owner asked for it to be executed.

| Asked | Done |
|---|---|
| Hero: the orbit as a signature visual, about 60% of the hero's visual area, on a full-bleed grid, with coherent active paths and restrained cyan; install and client detail moved to adoption | The constellation is about 2.5 times its former area: three fifths of the hero's width from 1024 px, on a 72 px grid that fades out from it. The tools' paths are drawn in the signal into the repository mark, with one faint glow where they meet. The install command and the client list left the hero; a test refuses `npm install` there |
| Connected agents: a visual ecosystem instead of a dashboard; packets moving along verified paths; no implied agent messaging; the transcript behind an Evidence disclosure; playback, pause and step, reduced motion, no-JS | `AgentRelay` is now a stage. A planning client, a coding agent and a review client sit around the repository's records. In each recorded stage one packet travels the path that stage used, and the repository's records fill in as the run creates them. Every path ends at the repository, never at another client. The transcript of all five stages, the refusal and the fixture's limits are behind "Recorded evidence", a native disclosure. The default story has no fixed-height frame and no nested scrolling. The parser, the joins, the refusal and the provenance are unchanged |
| Client marks only if permitted; configured clients apart from tested transports | No marks: none are ours to use. The stage names roles and transports as recorded. Named clients and how far each was verified are a separate, quieter section, which now lists Cursor as untested |
| Delivery: document, diff, seal and pull request instead of timeline labels; real evidence linked | Four objects on one rail: a sheet with the issue and its digest; the two lines the recorded commit appended to the `Makefile`, parsed from its command, where a changed command fails the build; a PASS seal on the commit; the pull request for that commit only. Each links the transcript |
| Governance: a dependency visualization instead of repetitive cards, where evidence supports it | One graph of the fixture's layers. `api → domain` is allowed (exit 0). `domain → storage` is refused (exit 1, with its rule). The import that resolved to nothing hangs from `api` as incomplete (exit 4). Layers are read from the fixtures' paths |
| Keep repository intelligence; vary layouts; fewer bordered panels; slate and both themes | Unchanged composition there. Stations, lanes and objects hang from hairlines instead of sitting in boxes |

Not done: "recognizable client marks" (not permitted), and anything the fixtures do not record.
The #163 screenshots' provenance is stated as before: bound to `e84a9c8`, not the merged head.

### Motion evidence

`evidence/homepage-006/motion.mjs` presses Play on the generated site and captures the stage 120 ms
after each stage change and again once settled, at 1440 px (dark) and 390 px (light), then with
reduced motion ([`motion.json`](../../evidence/homepage-006/motion.json)). In transit the packet
is 2 to 7 px from rest (the entrance curve covers most of the path in its first frames), and settled it is 0. The verify stage holds its packet (0 px, nothing
travels). After the last stage nothing is running and nothing loops. With reduced motion, Play
settles on the last stage in one step with no animation. The frames are attached to the pull
request.

## Revision 2: positioning

A second comment, the owner's positioning: lead with vendor independence, interoperability with
existing tools and productivity through continuity; governance and evidence are the means, not
the pitch. It proposed the hero line *Your tools. Your agents. No lock-in.* and asked for a blind
test of both headlines, keeping the brand headline if it was understood better.

**The comparison.** Three blind assessors each read three versions: the first delivery and the
revised page under each headline, otherwise identical. The rubric, written beforehand, is
[`trial-2/rubric.md`](../../evidence/homepage-006/trial-2/rubric.md). The replies are in
[`trial-2/assessors.md`](../../evidence/homepage-006/trial-2/assessors.md).

| Dimension (1–5, median of 3) | First delivery | Revised, brand headline | Revised, "No lock-in" headline |
|---|---|---|---|
| Vendor independence (first two chapters) | 2 | **4** | 5 |
| Interoperability with existing tools (first two chapters) | 3 | **4** | 4 |
| Productivity through continuity (first two chapters) | 2 | **3** | 3 |
| Visual distinctiveness | 4 | **4** | 4 |
| Visual hierarchy | 4 | **4** | 4 |
| MCP and permissions comprehension | 4 | **4** | 4 |
| Product credibility | 5 | **5** | 5 |
| Mobile usability | 4 | **4** | 4 |

**The headline.** Two assessors found the brand headline understood sooner, because it "names a
problem and a role for the product", where "No lock-in" "tells you what it is not, not what it
does". The third split it: the proposed line says sooner why a reader would want the product,
the brand line what it is. All three scored the proposed line equal or higher on vendor
independence. By the revision's own rule the brand headline stays, so the README and the social
card are unchanged. The proposed line was not dropped: it now stands directly under the
headline, large, ahead of the summary. That change was made after the assessment, in answer to
the weakness all three named in the brand version (the independence message was "one small grey
line"), and was not re-assessed.

**Disagreements and what the scores do not show:**

- The revisions did not raise visual distinctiveness or hierarchy above the first delivery's 4,
  on static tiles. One assessor scored the first delivery's hierarchy and MCP comprehension 3.
- Productivity through continuity reached only 3. What is saved is named ("without re-entering
  context") but bounded only further down the page. The chapter now links the proof ("What it
  saved, and where it did not").
- No assessor saw motion or an interactive state.

What else changed for the positioning:

| Asked | Done |
|---|---|
| Supporting copy; "no lock-in" qualified | "Connect your existing engineering tools, carry context across agents and ship with confidence." Under the actions: "No lock-in to one agent or provider: your context lives in your repository. Not a promise of zero migration cost or universal compatibility." |
| Existing tools, Comforge augmenting them | The constellation's outer orbit is now the tools a team already has (ChatGPT, Claude Code, Codex, OpenCode, GitHub) instead of protocol names. Each links to where its verification is stated. The repository station reads "Your repository on GitHub", and the coding agent runs "your checks" |
| The message in the first two chapters | Connected agents moved directly after the hero, as in the revision's mockup. The original specification placed it after the recorded session; the session is now third |
| Switching clients without re-entering context, from recorded operations | "Switched mid-task", from the cross-agent trial (`evidence/agent-interop-001/trial.json`). Claude Code started. Codex continued from the single prompt "continue DEMO-001". OpenCode reviewed and opened the pull request, with no duplicate write. The page states that it ran on a synthetic GitHub and that Codex also read a stray local draft (the trial's recorded contamination). The build fails if the record stops saying any of it |
| Productivity tied to continuity, with its limits | The proof's lead: "Continuity should mean less repeated context and rework. One exploratory campaign measured it; another found no saving." The figures, the method and the negative campaign are unchanged |
| Portability and incremental adoption, where implemented | In adoption: "Nothing is locked away: decisions are Markdown in your repository; specifications and reviews are GitHub issues and comments", with the recorded [adoption of work already under way](../demos/adopt-existing-work.md). The three install paths (read-only, agent setup, governed changes) were already there. No export feature is claimed: there is none beyond those formats |

## Measurements after the revisions

Final head, measured with the same scripts and on the same machine as before; nine Lighthouse
runs.

| | Base `338ceb9` | First delivery | After the revisions |
|---|---|---|---|
| Visible words (1440 px, hydrated) | 949 | 1,164 | **1,204** |
| Page height, 1440 / 390 / 360 px | 7,434 / 10,654 / 10,859 | 9,239 / 13,242 / 13,473 | 9,452 / 13,707 / 14,047 |
| Horizontal overflow at 360–1920 px, both themes | none | none | none |
| Lighthouse mobile LCP / FCP (median of 9) | 2,631 / 2,556 ms | 2,798 / 2,500 ms | **2,962** / 2,577 ms |
| Lighthouse desktop LCP (median of 9) | 591 ms | 637 ms | **633 ms** |
| Lighthouse performance, mobile / desktop; CLS | 93 / 100; 0 | 92 / 100; 0 | 91 / 100; 0 |
| Unthrottled local LCP, 1440 / 390 px | 80 / 64 ms | 96 / 72 ms | 96 / 92 ms |
| Homepage document, gzip (`check:output`) | 19,122 B | 23,871 B | 25,057 B (budget 35,000 B) |

**Words.** 1,204 is 154 over the issue's ceiling and 40 more than the first delivery. Revision 2 asked for
about 115 new words: the positioning line and its qualification (30), the switch between agents
with its contamination (20), the proof's lead (17), portability and adoption (24), and the tools
on the orbit and two links. Revision 1 hid the transcript (−45) and replaced three validation
cards with one graph (−24). The hero lost its install line and client list (−35), and Cursor's
"untested" moved into the client list. Meeting the ceiling would mean dropping a qualification
or a disclosure, which the issue rules out, so the count is reported, not met.

**Lighthouse, mobile: worse again, and partly understood.** The simulated LCP's median is now
2,962 ms: 2,631 ms on the base, 2,798 ms at the first delivery. FCP is 2,577 ms against 2,556 ms.
Desktop is 633 ms, and unthrottled LCP is 96 / 92 ms. Single runs land on steps one simulated
round trip apart: 2,625, about 2,790 or about 2,962 ms.

What this revision's tests add to [the first investigation](#lighthouse-lcp-a-regression-and-what-it-is):

- **The step depends on the document and the render-blocking stylesheet together.** At about
  60 KB gzip combined, FCP moves a step. At 61.4 KB every run was slow (FCP 2,719 ms); at
  59.9 KB FCP is back at the base's median.
- **What was done.** The Evidence disclosure now adds each stage's raw commands and output when
  hydrated. Without JavaScript it keeps the refusal, the fixture's limits and the transcript's
  link, and the page shows the picture, the five stages and the repository's records. That took
  1.1 KB off the document.
- **What was tried and not kept.** Not inlining three components' CSS made Nuxt inline the whole
  stylesheet instead: a 60 KB document, mobile back at the base's level, desktop 60 ms worse,
  and the document budget broken.
- **What remains.** LCP still lands on its slower steps in six of nine runs. The cause is the
  site-wide stylesheet (35 KB gzip, shared by every route) sitting next to a homepage document
  that grew by 6 KB over two initiatives. homepage-005 named the fix, splitting or trimming that
  stylesheet, and the issue says not to reopen it here. This is the main unresolved item of the
  change.

## Limits and residual risks

- The relay's clients are SDK stand-ins on a synthetic GitHub. Real hosted clients are evidenced
  only by the integrations table and the repository case, and the page says which is which.
- The file exchange is shown from the SDK demo and the repository case, not in the relay, for
  the reason given above.
- The chapter is long on a phone, and the client choice needs a tap to show the coding agents'
  paths.
- After the revisions, productivity through continuity is the weakest of the three promises as
  read by the assessors (median 3), and the revisions' motion and interactive states were not
  assessed by anyone but the tests.
- "Your tools" is evidenced for agents and GitHub only. No other engineering tool is integrated,
  and the page names none.
- The word count is over the ceiling, for the reason given above.
- Lighthouse's mobile LCP is two simulated round trips slower than the base after the revisions
  (2,962 against 2,631 ms) and desktop 42 ms slower, both
  [unresolved](#measurements-after-the-revisions). Unthrottled LCP, FCP and CLS are close to
  unchanged.
- `CodeCopy`'s tab row still clips at 390 px. This change does not touch `CodeCopy`, and it stays
  [deferred](homepage-005.md#deferred-findings).
