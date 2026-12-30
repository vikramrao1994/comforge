# Website frontend: architecture, styling and motion

Rules for `apps/website` (Vue 3, Nuxt 4, Nuxt UI). They exist so that a change has one obvious
place to go. `bun run check:design` (in `apps/website`) enforces the mechanical ones; the
[website guide](website.md) covers building, checking and hosting.

## Principles

1. **Architecture removes decisions.** Every styling or behaviour decision has one owner; a new
   page reuses that owner instead of deciding again.
2. **Inherit guarantees.** Documented Nuxt UI components and their props first (`UButton`,
   `UCollapsible`, `UModal`, `UCommandPalette`, `UAlert`, `UBadge`), this site's components
   second, local markup last. Nuxt UI brings focus handling, keyboard support and theming.
3. **One implementation, many entry points.** A behaviour has one component wherever it appears:
   the workflow playground is `WorkflowPlayground` (on the homepage and on `/workflows`, where
   `share` makes its state the page's link), the setup prompt is `utils/setupPrompt.ts` on
   `/start` and on the homepage, an agent's face is `AgentAvatar` on the site and in Comforge
   Studio. Do not
   fork behaviour or chrome for a second page.
4. **Motion communicates a named state change.** Nothing moves for decoration, and nothing loops
   unless the user started it. One narrow exception, by the owner's request (#116): the homepage's
   [ambient scene](#ambient-scene), whose motion is finite and never carries information.
5. **Structural detection.** CSS owns layout and breakpoints; `IntersectionObserver` owns
   visibility; composables own behavioural differences (`useReducedMotion`, `useReveal`,
   `useSceneVisibility`).
6. **The user's intent wins.** A manual control stops automation; a motion preference is honoured
   at startup and when it changes; the page never scrolls by itself.
7. **Deviations carry evidence.** A rule broken on purpose has a comment at the exception saying
   why (for example the workflow's stage dwell time).

## Styling ownership

| Decision | Owner |
|---|---|
| Palette (slate), semantic colours (`--ui-primary`, `--ui-success`, …), surfaces, text, borders, light/dark values | `app/assets/css/main.css` `:root`/`.dark` |
| Code and terminal panels (dark in both themes) | `.code-surface` and `--site-code-*` in `main.css` |
| Motion timings and curves | `main.css` motion tokens |
| The visual grammar's tokens (`--site-connector`, `--site-node`, `--site-signal`, `--site-code-signal`, `--site-grid`) and its shared parts (`.grid-band`, `.packet`) | `main.css` ([visual grammar](#visual-grammar)) |
| Focus ring of Nuxt UI controls (full-strength action colour, 2 px offset) | `main.css` (one rule; Nuxt UI's own halo is 25% alpha and under 3:1) |
| Long-form documentation typography | `.prose-content` in `main.css` (the only consumer is `DocsPage`) |
| Shared in-place value change (`<Transition name="state">`), one-shot reveal | `main.css` |
| A page's or section's kicker (`.eyebrow`: 12/600, uppercase, 0.08em, action colour) | `main.css` (every page with a kicker, and the desktop window) |
| The shared design language with the desktop window (#192): Fira Sans (`--font-sans`, served from `@fontsource/fira-sans`), surface tokens (`--border-subtle`, `--shadow-card`, `--shadow-capsule`, `--surface-inset`, `--surface-row-hover`, `--surface-row-current`, `--radius-plate`, `--radius-group`, `--tone-*`) and their parts: `.card` (a group on the page: the inset tint), `.card-frame` (a hairline-bounded list or table), `.plate` (what floats: a capture), `.pill` (a status badge), `.chip` and `.chip-secondary` (every button) | `main.css`; which buttons are chips: `utils/buttonTheme.ts` (Nuxt UI's button theme, read by `app.config.ts` and by the desktop window) |
| A component's chrome (borders, local states, its one exceptional animation) | that component's `<style scoped>` |
| Placement and spacing between components | the page that places them |

- Share a rule when independent consumers encode the **same decision**, at their nearest common
  owner; matching numbers alone are not a shared decision.
- Surfaces: canvas, content surface, floating chrome (header, modal). Do not nest elevated cards
  inside cards; group inside a surface with type, spacing and hairlines (`border-t`). A card on a
  page is `.card` (the inset tint and the group radius), a list or table `.card-frame`, a capture
  `.plate`; muted words on a tint take the toned step. The desktop window follows the same rules
  ([desktop frontend](desktop-frontend.md)).
- Actions: one primary (`UButton`), secondary (`variant="outline"`), tertiary (`variant="ghost"`
  or `link`) per region.
- Progressive disclosure hides evidence detail, never essential information.
- Both themes, every change: slate, WCAG AA contrast (the axe tests run both). Colour never
  carries meaning alone: an active or decided state also changes weight, border or label. Green,
  red and amber mean success, denial and warning, nothing else.
- Colours come only from the tokens in `main.css` or the slate scale; `check:design` rejects a raw
  hex colour in a component and any other Tailwind colour family.
- No vendor-prefixed selectors, no global rule without a consumer, no abstraction for one caller.

## Homepage

The homepage tells one story, top to bottom (#239; before it #162, #165, #190, #203, #227): a governed
software factory of your own. Then its parts, the five questions of its quality control, how to take up a part of it, the agents it
connects, the knowledge that stays when they change, real runs to step through, the rules, what was measured, the
optional Studio, and the way in. Each chapter is a kicker, a
heading, one sentence and **one visual**; evidence detail sits behind a native disclosure that
works without JavaScript, and the depth stays in the docs it links. #203 cut what the page shows by
default by about half and its length by a quarter, against the same build and viewport
([website-experience-001](../reports/website-experience-001.md#measurements)). Every anchor the page
had before still lands on the content it names. A new section goes where its subject belongs, not
at the end, and adds a visual, not a wall of feature cards.

| Order | Chapter (anchor) | Owner | Rule |
|---|---|---|---|
| 1 | Claim (`#handoff`): over the ambient scene and a large-module grid; the category, the headline in two lines, one sentence, two actions (`/start` "Get started", `#handoff` "See the factory in action"), the four pillars, each a link to its chapter, the three ways in (CLI, MCP server, Studio as an optional developer preview), what "no lock-in" means and does not, and each client with how far it was verified. Beside it the repository, what it keeps (each a link to its chapter) and one piece of work in six recorded steps of one run | `index.vue`, `utils/homepage.ts` (`HERO`, `HEADLINES`, `PILLARS`, `CONTEXT`), `AmbientField`, `RepositoryContextScene`, `HandoffWorld`, `lib/scenes.ts` | the headline is one of `HEADLINES`; every step is a [scene](#scenes); it is a whole step in the server's HTML, moves only for the reader's choice or Play, and plays once |
| 1b | The factory (`#factory`): its six parts, what each is in Comforge and whether it is needed | `index.vue`, `utils/homepage.ts` (`FACTORY`) | a map of what there is: what is optional says so, and a person always decides |
| 2 | Quality control (`#capabilities`): five layers, each with its question and whether it is optional. Four are a picture at rest with the way to the chapter or guide that shows it in full. The fifth, behavior, is a bounded model that the reader walks: the recorded steps to a counterexample, the repair, and the model as it is | `AssuranceLayers`, `ModelExample`, `ModelPicture`, `lib/assurance.ts`, `lib/modelGraph.ts`, `utils/modelScene.ts`, `utils/homepage.ts` (`LAYERS`) | the pictures are never hydrated and a schematic says that it is one; a layer that is off or unfinished is never called a pass; the model's steps, results and numbers are from the engine's two recorded answers, and its proof is said to be of the model; its states are drawn only while they agree with all that the engine recorded; no result is drawn or said before its step has arrived |
| 3 | Adaptability (`#adaptability`): three ways to take it up, each whole by itself, with its packages and one command | `index.vue`, `utils/homepage.ts` (`STACKS`) | a command and a package that the docs have; no claim for engines that were not tried |
| 4 | Interoperability (`#connected-agents`, kicker "Interoperability · MCP"): the recorded handoff with who acted and under which principal, files handed between agents (`#artifacts`), this repository's own case and, on request, which client takes which path and how far it was verified | `AgentRelay`, `ClientPaths`, `lib/connected.ts`, `utils/connected.ts` (`CONNECTED_CLIENTS`, `LANES`) | every path ends at the repository, never at another client; a role is not a runner; nothing claims a shared secret or a transferred authorization; each client's verification is `CLIENTS`', an untested one listed as untested; the run is the `connected-agents` demo, every join checked at build time |
| 5 | Shared knowledge (`#knowledge`): the records of a recorded switch between three coding agents, each in its place while the agents change; then how a search finds a decision and cites one section | `KnowledgeLedger`, `ContextFlow`, `lib/knowledge.ts`, `utils/connected.ts` (`SHARED`) | no record moves or leaves with an agent; a stand-in is told apart from a real session; what went wrong in the trial is said; no claim that a conversation, a permission or a secret is passed on, or that every client sees every record |
| 6 | The interactive workflow (`#workflow`, `#ledger`): seven scenarios from recorded runs on one rail of faces, each stage with its recorded command and the line it printed | `WorkflowPlayground`, `lib/scenarios.ts`, `utils/playground.ts` | recorded steps are resolved from the demo transcripts at build time; the one documented scenario (failing CI) is labelled as released behaviour over synthetic data; a replay, never an execution; the shareable link is `/workflows` |
| 7 | Governance (`#governance`, `#validation`): what an agent may do, each verdict with what decides it and where it holds; architecture rules (the three recorded verdicts and, on request, every language) | `OperationGate`, `ValidationVerdicts`, `ValidationDemo` (in a `UCollapsible`) | hard blocks, the one allowed decision and advisory guidance are told apart by label and icon |
| 8 | Evidence (`#proof`, `#measured`): two questions, each before a repair and after it: the bounded model, and the recorded run of one change. Behind a disclosure of its own, the four figures of an exploratory efficiency campaign under their conditions, its method and the negative campaign | `index.vue`, `utils/homepage.ts` (`outcomesOf`, `measuredFigures`, `campaignMethod`), `lib/assurance.ts` | what checks found comes first, with what it does not prove; no number is typed; efficiency is never shown as evidence that something is correct; no universal saving is claimed |
| 9 | Comforge Studio (`#studio`, `#policy-review`, `#session`): optional, local, a developer preview; a policy change under review (a capture); then the work itself, the released window in a tour (a video) and, on request, the recorded terminal session | `ProductCapture`, `MediaPlayer`, `SessionReplay` | the picture and the tour are a recorded release's, the proof after the story; no claim of a release that is not on the Desktop page |
| 10 | Get started (`#start`): the agent, where it connects, the setup prompt (copy, or every option on `/start`), what stays yours with adopting work already under way, the three install paths, the docs | `AgentSetup`, `CodeCopy` | the prompt is `renderPrompt` with its defaults; the choice travels to `/start` in its URL |

`index.vue` places the chapters and owns their scale: one inner grid up to 96 rem (1,536 px),
text columns of about 60 characters, one chapter rhythm, full-width bands (canvas, muted, and the
dark code surface for the session and the proof), and a fluid type scale: the hero, beside its scene,
56–80 px on a desktop and 36–48 px on a phone, chapter headings 48–64 px (36 px on a phone), the figures
sized to their cell. Its words and derivations live in `utils/homepage.ts`, where they are unit-tested,
including a ceiling on the page's own copy.

The chapters' interactive visuals below the claim (`SessionReplay`, `ClientPaths`, `AgentRelay`,
`ModelExample`, `KnowledgeLedger`, `WorkflowPlayground`, `OperationGate`, `AgentSetup`) hydrate when they come into view (`hydrate-on-visible`): their chunks stay out of
the document's head, so they do not compete with its first paint on a slow connection (#162
measured +165 ms of mobile LCP when they were preloaded). Their server HTML is complete, and
their controls are disabled until hydrated, as everywhere else. Four of the assurance layers are
server-rendered and never hydrated, so their code stays out of the page's preloaded chunk. The video's player is the browser's own, with `preload="none"`: no video
byte is fetched until the reader plays it. The hero has no picture to wait for (#227): its scene is
server-rendered and hydrates when the page is idle. A link that is visible on load and leads into the docs is
`no-prefetch`: a visible link fetches its page's code, 46 kB on a phone before anything was pressed. `content-visibility` was tried for the chapters below the claim and
rejected: skipped chapters drop out of the page's text and of full-page captures, and the
scrollbar jumps as estimated heights are replaced ([homepage-006](../reports/homepage-006.md#measurements)).

The homepage document has a budget of 35,000 B gzip (`bun run check:output`). It was 14,400 B, the
first round trip; the owner raised it on issue #145 so that recorded outcomes can be
server-rendered visuals that read without JavaScript, accepting that a first visit may pay a
second round trip. The budget is a ceiling, not a target: an interactive demo still loads as its
own chunk (`ValidationDemo`, only when opened), and full transcripts are links, not inlined. The
other ceilings, all gzip: largest JavaScript chunk 250,000 B, all client JavaScript 900,000 B,
search index 270,000 B ([docs-skill-001](../reports/docs-skill-001.md#budgets); raised by the owner from
250,000 on issue #227 and from 260,000 on issue #236).

### Scenes

A scene is one recorded step drawn as a handoff: who passed what to whom, and how it ended (#227, R3 to R6).
`lib/scenes.ts` names the step and what is drawn for it; `buildScenes` resolves it from the playground's
scenarios at build time and **refuses a scene that its record does not carry**:

- a call of the MCP test client and a command are told apart, and labelled as what they were;
- a stop needs a line that the record calls a refusal or a failure, and names its boundary; a return needs
  the failed step before it; a tick needs a line that says pass;
- an outcome that the record leaves open is unknown, is drawn at its source and never moves;
- every number on the drawing was printed by one of its steps, which are of one run and in order;
- an agent is a runner that one of its steps names, under the one name the page may give it (`RUNNERS`);
- what no step shows is a `schematic`: planned, no runner, no outcome, and labelled "not a run".

No build can check a sentence: a new or changed one is compared with its transcript and with
[known limitations](../troubleshooting/known-limitations.md) before it is shown.

Meaning and movement are two files, and only the first may read a record:

| File | Owns |
|---|---|
| `utils/handoffProjection.ts` | what may be said of a step: the run, what stands at each end, the thing, the outcome, the record, and whether anything is known. Only an agent that the record names is a robot. `saidOf` is the drawing in words, for assistive technology, the status and the list of all steps |
| `utils/handoffMotion.ts` | where every shape is for a progress from 0 to 1: a pure function with no clock. At 1 it is the picture that the server sends. The figures, the way, the token and the boundary share one box, so that a hand meets the token at every width. An agent is a rig: a head that turns, eyes that narrow, two bones to an arm, a hand with fingers; `detail` says how much of it is drawn. Its body swings when something is caught, stopped or let go (`springEnvelope`); the token, the boundary and a result never do. What is not known does not move; what was stopped ends before its boundary; only agents move |
| `utils/handoffWorld.ts` | the hero's world (#239): everybody in one row, each in a place that never changes, and a camera that goes along it. The picture is one list of numbers. A movement is the step's own function plus what was left over when it began, the difference in place and speed to what was on the screen, and that dies out before the token is met. So every movement begins with the last frame of whatever was there, also in the middle of another one, and for both renderers |
| `HandoffWorld` | draws what the camera sees of the world as SVG: a group for each figure and an element for each name, the same ones for as long as they are in the picture |
| `HandoffStage` | draws one step at rest as SVG, with its two ends: the stills of the assurance layers |
| `useOneMovement` | the site's only frame clock (`check:design`, `timers`): the milliseconds of one movement, 1.05 to 1.4 s by the step (`durationOf`) and up to 0.3 s more where the camera has to go somewhere. It can be held and let go on; at rest nothing is scheduled |
| `useStagePainter`, `utils/framePace.ts`, `gpu/` | the same shapes once more with volume and every joint, by WebGPU ([below](#webgpu)) |

A pose is changed in `poseOf` and looked at for every step at 0, .15, .35, .55, .7, .85 and 1; .55 (`MEET`) is where the
token is caught or stopped, and the blow follows it. What swings is added to the pose (`press`, `sway`, `nod`, `lag`) and
is 0 at both ends, so the still picture is the pose alone. The hand that acts stays where the token is while the body
moves behind it, and the feet stay on the ground. `tests/logic/scenes.test.ts` then holds what the eye misses: no part of
an agent on the token, near a boundary or outside the picture, a hand that keeps the token's edge, bones of constant
length, a body pressed by 14 % at most, and no shape that jumps between two moments. A step moves for the reader's choice, also of the step that is there, or while
Play goes on. Pause holds the pose and goes on from it; Stop lets the step on screen come to its rest and starts no
other. Off screen, in a hidden page and with reduced motion a step is whole at once. Behind what passes goes a wake that
is gone when it lands: no line joins the figures. `tests/logic/world.test.ts` samples every way from one step to another,
and 200 presses at any moment, for a jump in place, turn or speed.

Comforge Studio keeps its own drawing (`HandoffLine`, `utils/verbs.ts`, `handoff.css`, `actors.css`), which
it imports by path; the homepage does not use it since R4, and a change to one is no change to the other.

### WebGPU

A pinned [`vgpu`](https://vgpu.sh) draws the hero's figures over the SVG, from the same shapes (#227, R4 to R6).
It is on by the owner's decision, before people were asked or real phones measured
([homepage-009](../reports/homepage-009.md#limitations)); `?renderer=svg` in the address leaves it out, and
one condition in `useStagePainter` turns it off for everyone. Nothing depends on it:

- its code, adapter and device are asked for only when a step moves, never on load, with reduced motion, off
  screen or in a hidden page; `check:output` fails if a page names the chunk, or if it is over 76,800 B gzip (it was 51,200 until
  the owner raised it for R6, which used 50,917);
- the SVG stays until the first frame of the step on screen that finished **without an error**. `Frame.done` never
  rejects, so errors are taken from the device;
- a failure lasts for the session it happened in, one press or one playing: the steps after it are the SVG's, and
  only another press asks again. A request that is still unanswered is never doubled, also after leaving the page
  and coming back; what answers late is disposed of;
- a resize, a theme change, a hidden page and leaving the scene drop the canvas and everything it holds;
- frames are drawn by the time between a screen's frames (`framePace`), about 30 a second on a device that keeps
  missing them, and not while the device still draws the one before. One device, one pass, one uniform array that is reused, at most 512 by 384 pixels, nothing at rest.

`tests/e2e/gpu.spec.ts` runs it in CI on a software device and breaks it in each of these ways. After a
change to `gpu/handoff.wgsl`, run `bunx vgpu check app/gpu/handoff.wgsl --require-validation`.

### Recorded evidence

The homepage's visuals show recorded output, never an illustration of it. `lib/session.ts`
reads the demos' text transcripts (`docs/demos/*.md`), which CI re-records on every pull request,
and selects whole steps by their command; `lib/proofs.ts` reads the demos' structured evidence.
A transcript that no longer says what the page states fails the build. Two display rules are the
only changes to a recorded step: a subshell `( cd <checkout> … )` is shown as its commands, and a
display filter (`| jq …`, `| grep …`) as `| …`. The search's highlight markers (`«term»`) are
drawn as emphasis rather than as characters; the text is otherwise as recorded. The forge motif
was the workflow simulation's illustration until #203 replaced both with the playground of
recorded runs; the schematics (`MechanismFlow`) say how a mechanism works, never what it measured, and are labelled
"(schematic)". A capture of the desktop application
(`ProductCapture`) is a third kind: the released window's real interface over synthetic data. It
shows what the application looks like, never that something happened, and its caption says so.

The connected-agents chapter reads the `connected-agents` demo the same way (`lib/connected.ts`):
each stage is the transcript's own narration and the whole steps under it, and the build fails if
the digest the planner published is not the one the coding agent started with, if the commit that
passed is not the pull request's head, the commit in the evidence the reviewer read and the head
its review is bound to, or if the read-only principal's write was not refused. The repository case
(`evidence/homepage-006/repository-case.json`) is read from GitHub with the published CLI and says
what it did not record. Switching agents mid-task is the cross-agent trial of
`evidence/agent-interop-001/trial.json`: three agents, the one prompt the second was given, and,
stated wherever it is shown, that the second also read a stray local draft (the knowledge ledger). Delivery's change is
the lines the recorded commit appended, parsed from its command (`lib/session.ts`).

## Visual grammar

One drawing language for the homepage (#165), so its chapters look like one product without a wall
of cards. It is geometry and evidence, never decoration: every element either shows a recorded
value or shows how two things are related.

| Element | Drawn as | Means | Used by |
|---|---|---|---|
| Node | a 10 px dot in `--site-node`; a tool you already have is a diamond, named in mono | a thing that exists: a record, a client, a stage | `ClientPaths`, `AgentRelay`, `DeliveryTrail`, `AgentSetup` |
| Face | an agent's face (`AgentAvatar`): one silhouette, the runner's identity accent, a status badge; eyes lit only for an observed activity | who takes a stage: a runner or a principal, never a person or Comforge itself | `KnowledgeLedger`, `WorkflowPlayground` (the current stage's recorded state) |
| Connector | a 1 px hairline in `--site-connector`; dashed where the path is not taken | a relationship or a path | the same |
| Orbit | concentric ellipses around the repository mark | what sits around one repository | none since #203 (the constellation became a map, and that the knowledge ledger in #239; it was the shared-repository map) |
| Rail | a hairline through a sequence of nodes, filled up to the current one | an order of stages | `AgentRelay`, `DeliveryTrail`, `WorkflowPlayground` |
| Station and path | a client or the repository as a labelled station; a hairline path between a client and the repository, never between two clients; the packet in transit is a small tag on its path | who takes part in a stage, and the one route it used | `AgentRelay` |
| Object | the thing a stage left, drawn as what it is: a sheet, added lines, a seal, a pull request | a recorded result you could open | `DeliveryTrail` |
| Evidence packet (`.packet`) | a mono tag, notched at one corner, with a heavier left edge | one recorded value with what it is: a digest, a commit, a file, a decision | `AgentRelay`, `DeliveryTrail`, `ContextFlow`, `OperationGate` |
| Precision grid (`.grid-band`) | 1 px lines on a 48 px module in `--site-grid` (on a code surface, its border colour) | a working surface; behind a full-width band, never inside a panel | `#connected-agents`, `#workflow`, `#proof` |
| Signal (`--site-signal`, `--site-code-signal`) | the one accent: cyan 700 on light, cyan 300 on dark, `#a5d8e8` on code panels | a live path or a binding (the chosen client's lanes, the stages reached, a packet bound to the run) and nothing else | grammar owners only (`check:design`, `signal`) |

- **Tokens.** Colours are the five tokens above, set for both themes in `main.css`; every pairing
  meets WCAG AA (non-text 3:1 at least, text 4.5:1). Green, red and amber keep their meanings.
- **The signal is never alone.** A live lane also gets a heavier border and node and says whose
  path it is; a reached stage is filled and the chosen one underlined; a bound packet has a label.
  `check:design` refuses the signal outside the grammar's owners, and in an owner that names no
  such state.
- **Compositions vary.** The hero is a row of figures that a camera follows, the connected chapter is a stage of stations and paths, validation
  is a dependency graph, delivery hangs objects from a rail, proof sits on the grid: one grammar, different arrangements, and no boxed-in card wall.
- **Static unless asked.** The grammar's only motion is the handoff (the packet travelling its
  path once and the rail filling to the chosen stage) and the client choice changing in place,
  named state changes on the motion tokens; with reduced motion nothing travels. The
  records of the knowledge ledger never move: only the agent beside them is exchanged (`--motion-base`). The playground's rail fills to the chosen stage and its face
  changes expression once, on `--motion-base`.
- **Picture first, evidence on request.** A chapter's default state is its picture and one or two
  lines; raw transcript sits behind a native disclosure that works without JavaScript and holds
  every stage (#165, revision 1). The default story has no nested scrolling.

## Icons

Icons are monochrome Lucide glyphs from the local bundle (no network request), in
`currentColor`. Each capability has one glyph, owned by `utils/capabilities.ts`
(`CAPABILITY_ICONS`); a component imports it from there instead of naming the glyph.

| Role | Size | Where | Rule |
|---|---|---|---|
| section | 32 px (`ICON_ROLE.section`) | a section's kicker, where a page gives one a glyph (none on the homepage since #162) | one per section; beside the heading it decorates |
| feature | 20 px (`ICON_ROLE.feature`) | beside a feature's name (the workflow takes its glyph names from the registry and keeps its own size) | beside the name it decorates |
| functional | 16 px (`ICON_ROLE.functional`) | a link's arrow; Nuxt UI controls (copy, search, theme) keep their own sizes | part of a control; the control has an accessible name |

- A glyph is decorative and `aria-hidden`: the text beside it carries the meaning, so the page
  reads the same without it. `check:design` enforces it for `<UIcon>` in `index.vue`,
  `MechanismFlow`, `WorkflowPlayground`, `OperationGate` and `DeliveryTrail`. A verdict's glyph
  (blocked, allowed, advisory) always has its word beside it.
- One meaning, one glyph: a registry glyph used elsewhere is the same meaning, and the line says
  so with an `icon-role:` comment (`check:design` refuses it otherwise).

## Motion

| Token | Value | Use |
|---|---|---|
| `--motion-press` | 100 ms | the answer to a press, in Comforge Studio (#223); the site presses on `--motion-fast` |
| `--motion-fast` | 160 ms | feedback: copy confirmation, press, staggered items |
| `--motion-base` | 240 ms | state change: a decision, a metric, a workflow stage |
| `--motion-slow` | 520 ms | entrance: one-shot reveal, progress |
| `--motion-ease-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | state changes |
| `--motion-ease-entrance` | `cubic-bezier(0.16, 1, 0.3, 1)` | entrances |
| `--motion-ambient` | 1,800 ms | the homepage ambient scene's one radial ripple, played once; its only consumer is `AmbientField` ([ambient scene](#ambient-scene)) |

- **Inventory.** The playground's stages (the rail filling to the chosen stage, the inspector
  changing in place and the face's expression, once, `--motion-base`; stages advance only after
  the reader presses Play, at a reading pace of 3.2 s), an agent's face (eyes lit for an observed
  activity, an expression for a recorded state, one transition each), retrieval
  convergence (on the homepage, `ContextFlow`'s connectors drawing once into the cited section
  when first seen), allow/deny and the governance gate's verdict, artifact verification and
  failure, validation verdicts, benchmark metric changes, copy feedback, the docs menu
  disclosure, one entrance per homepage section, the recorded session's playback (a line printed,
  a scene changed, only after the reader presses play), the connected-agents handoff (the
  packet travelling its path once and the rail filling to the chosen stage, `--motion-slow`;
  stages advance only after the reader presses play, at a reading pace of 3.2 s), a step of the hero's
  scene (1.05 to 1.7 s, once, for the reader's choice or Play), the client choice (in place, `--motion-base`), and the homepage's
  [ambient scene](#ambient-scene). Nothing else moves, and nothing loops: neither the workflow
  nor the session has a continuous animation, even while it plays; `check:design` rejects
  `infinite`.
- **Progressive enhancement.** The server HTML is the complete, readable state. `useReveal` arms
  only content that is wholly below the viewport at mount (no visible-hidden-visible flash), uses
  one observer for all of a page's sections, never replays, and does nothing on narrow screens, with reduced motion or
  without `IntersectionObserver`. Controls render disabled until mounted, so nothing shifts.
- **Separate mechanisms.** Mount (`onMounted`), viewport (`IntersectionObserver`), load (`fetch`
  on demand, e.g. the search index) and product state (component refs) are never mixed.
- **Reduced motion.** Tokens collapse globally in `main.css`. An exceptional animation (the
  retrieval convergence) has its own `prefers-reduced-motion` rule next to it; with reduced
  motion the session's and the playground's Play settle on their last scene or stage. `useReducedMotion` lets scripts skip timers and observers and settle the final state; step
  controls and textual state stay.
- **Lifecycle.** Playback stops on pause, next, reset, a scene chosen by hand, leaving the
  viewport, a hidden page and unmount; every timer is cleared; a finished run does not restart
  itself. A playback's pace is a reading time named beside it (the playground's stage dwell, the
  session's per-line pace), not a motion token. A video is the reader's: the browser's own player,
  nothing autoplays, loops or plays sound.
- **Async results.** A result computed for input that has since changed is discarded (the
  artifact demo's generation counter); busy state is cleared in `finally`; failures and
  unsupported APIs are shown, never swallowed.

## Ambient scene

The one decorative motion on the site, added at the owner's request (#116, revised in #129) and
kept narrow, so principle 4 holds everywhere else. `check:design` enforces the mechanical parts
(`ambient-scene`, `no-loop`); `tests/e2e/homepage.spec.ts` the behaviour.

| Rule | Detail |
|---|---|
| One owner, one place | `AmbientField`, placed only by the homepage, behind its hero; `aria-hidden`, no pointer events, behind the content (`-z-10` in an isolated hero), no layout of its own; no other file declares `ambient-` keyframes |
| Geometry, not illustration | a sparse, irregular field of star-like dots in `--ui-text-muted`, fading out towards the edges: eight dots, each repeating on its own tile whose sizes share no factor, so the field does not visibly repeat. CSS gradients only: no canvas, WebGL, image, filter, blend mode or colour, and no random number, so the server and the client draw the same field. The forge stack stays the only motif |
| Finite motion | one ripple from the centre of the hero outwards on `--motion-ambient` (1,800 ms, its only consumer): four rings of the same field, brighter (`--ui-text-toned`), light up in turn and fade, so no dot moves. Played once and never replayed: not on hover, focus, a theme change, a resize or a return to the top. No interaction pulse, and no continuous motion: a continuous ambient default needs a separate owner decision |
| Compositor only | keyframes change `opacity` and `transform`; no filter, no layout property, no moving text or controls; nothing runs once the ripple settles (the idle window records no layout, style recalculation or script) |
| Armed by script, static otherwise | the ripple runs only after mount, with `IntersectionObserver`, and without reduced motion; without JavaScript, with reduced motion or without the observer the field is drawn and nothing moves. A change to reduced motion disarms it for good. The scene has its own `prefers-reduced-motion` rule |
| Lifecycle | `useSceneVisibility` pauses it off screen and while the page is hidden; no timer and no frame loop |

## The validation demo

`ValidationDemo` shows recorded fixtures (`apps/website/data/validation/`), never a second engine:
`scripts/record-validation.ts` records each fixture's graph with the published
`@comforge/validation` pinned in `apps/website/package.json`, and the build re-evaluates it with
the same engine as a supplied graph whose content digests must match the fixture. The pin must be
the newest recorded release (`releases/records/validation/`), and a language is labelled
published only when that release's policy schema accepts its analyzer; otherwise it is
`implemented, not released` or `planned`, with no demo. The parity test re-records every graph
(Rust where `cargo` is available). Dependency validation only: authorization decisions stay in
`PolicyExplorer`.

## Reuse inventory

| Component | Owns | Used by |
|---|---|---|
| `SiteHeader`, `SiteFooter`, `SiteLogo`, `ThemeToggle` | site chrome. The header carries five links (Overview, Workflows, Studio, Docs, Benchmarks); every other page is in the footer and in the menu on a narrow screen | `app.vue` |
| `DocsSearch` | search modal, lazy index, shortcuts | `SiteHeader` |
| `DocsPage` | docs layout: breadcrumb, previous/next inside a sequence, TOC, edit link, version context | `/docs/**`, `/integrations/**` |
| `content/DocsDiagram` | a Mermaid diagram in a doc: both themes' images, its description, the source disclosure, the scrolling frame ([diagrams](website.md#diagrams)); `app/components/content/` holds the components Markdown blocks name | docs pages (`::docs-diagram`, written by `scripts/sync.ts`) |
| `DocsNavTree` | the documentation tree from `docs/pages.json`: groups, sub-groups as native `<details>`, the current page | `DocsPage` (sidebar and mobile menu) |
| `WorkflowPlayground` | the workflow playground (#203): seven scenarios from recorded runs (`lib/scenarios.ts`), a rail of stages with the faces of who acts, an inspector with each stage's recorded command and line, step, back, reset and user-started playback, and with `share` its state as the page's link (`?scenario=&step=`, `utils/playground.ts`) and every scenario as text | `/` (`#workflow`), `/workflows` (`#playground`) |
| `lib/scenarios.ts`, `utils/playground.ts` | the scenarios (closed ids; each recorded step resolved from its demo transcript at build time, which fails if the transcript no longer says it) and the playground's pure state machine and link | `WorkflowPlayground` (through `scripts/sync.ts`) |
| `AgentAvatar`, `utils/agentIdentity.ts` | an agent's face and identity (#201, one source with Comforge Studio since #203: the window imports both and the face's rules in `main.css` by path) | `KnowledgeLedger`, `WorkflowPlayground`; the window's `AgentIdentity`, `StageLane`, `ExecutionMap`, `JobRow` |
| `MediaPlayer`, `lib/media.ts` | one video from the media manifest: the browser's player (`preload="none"`, captions), what the video is, its chapters with shareable links (`?chapter=`) and its transcript ([videos](website.md#videos)) | `/` (`#session`), `/desktop` (`#tour`) |
| `ProductCapture` | one capture of the desktop application from the capture manifest: both themes as static images with their dimensions, the content area at a legible size on a narrow screen, a full-size link, and a caption that says what the picture shows and that it is the released window over synthetic data ([desktop captures](website.md#desktop-captures)) | `/` (hero, `#policy-review`), `/desktop`, `/workflows` |
| `useDesktop`, `lib/desktop.ts` | the desktop application's releases (versions, files, checksums, signing states, defects, what updates to what) and captures, from the committed release records and the capture manifest; the update feed | `/desktop`, `ProductCapture` (through `scripts/sync.ts`) |
| `utils/homepage.ts` | the homepage's own words (the hero, the clients, each chapter's kicker, heading and lead, the links further in) and its pure derivations from the generated facts (the hero's command, the proof's figures and method) | `/` |
| `utils/validation.ts` | the wording of a language's validation state | `ValidationDemo` |
| `AmbientField` | the homepage's ambient scene ([rules](#ambient-scene)) | `/` |
| `ValidationDemo` | recorded validation fixtures: source, graph edge, finding, exit status ([the demo](#the-validation-demo)) | `/` (`#validation`, loaded when opened) |
| `SessionReplay` | the recorded session: four scenes of transcript output in a fixed frame, user-started playback, its status, each scene's transcript link ([recorded evidence](#recorded-evidence)) | `/` (`#session`) |
| `lib/session.ts` | the session's scenes, the governance gate's recorded outcomes and the delivery trail, parsed from the demos' transcripts | `SessionReplay`, `OperationGate`, `DeliveryTrail` |
| `ContextFlow` | documents found converging into the cited section, with its provenance; the retrieval convergence | `/` (`#knowledge`) |
| `OperationGate` | operations an agent may try, each with its verdict (blocked, allowed, advisory), what decides it and where it holds | `/` (`#governance`) |
| `DeliveryTrail` | one recorded initiative from specification to pull request, each stage as the object it left, on one rail, and the reconciled write | `/` (`#workflow`), `/workflows` (`#delivery`) |
| `RepositoryContextScene`, `lib/scenes.ts` | the hero's scene and every recorded handoff on the page ([scenes](#scenes)): steps as tabs, one bounded playback, all six in words in a disclosure | `/` (`#handoff`) |
| `AssuranceLayers` | four of the five layers, at rest, placed with `hydrate-never` | `/` (`#capabilities`) |
| `ModelExample`, `ModelPicture`, `utils/modelScene.ts`, `lib/assurance.ts`, `lib/modelGraph.ts` | the bounded model that the reader walks: its words and results from the engine's answers, its states from a second writing of the public model that the build compares with them, one picture on the site's clock, drawn once it is live | `/` (`#capabilities`) |
| `HandoffWorld`, `HandoffStage`, `utils/handoffProjection.ts`, `utils/handoffWorld.ts`, `utils/handoffMotion.ts`, `utils/remainder.ts`, `useOneMovement`, `useStagePainter`, `gpu/` | the drawing of a recorded handoff: the hero's row of figures and its movement, and the stills of the layers ([scenes](#scenes), [WebGPU](#webgpu)) | `RepositoryContextScene`, `AssuranceLayers` |
| `HandoffLine`, `utils/verbs.ts`, `handoff.css`, `actors.css` | Comforge Studio's drawing of a handoff, kept beside `AgentAvatar` and imported by path (#227); no page of the site uses it since R4 | the window's `ActorHandoff` |
| `KnowledgeLedger`, `lib/knowledge.ts` | the records of a recorded switch between agents, and who was connected in each turn; every record and join checked at build time | `/` (`#knowledge`) |
| `utils/connected.ts` | the connected-agents chapter's words: the three paths (`LANES`), the clients with their verification (`CONNECTED_CLIENTS`, labels from `CLIENTS`) and what agents share (`SHARED`); a module apart so that the page's preloaded chunk carries only what the page renders | `ClientPaths`, `KnowledgeLedger` |
| `ClientPaths` | which client takes which of the three paths to the repository's records (local CLI and hook, read-only principal, writes if granted), and each client's verification | `/` (`#connected-agents`) |
| `AgentRelay` | the recorded cross-agent handoff as a stage: stations, paths and the travelling packet, the repository's records filling in, who acted and the permission decision, user-started playback, "Recorded evidence" (every stage's transcript, the refusal, the fixture's limits); switching agents mid-task, the files handed between agents (`#artifacts`) and the repository case | `/` (`#connected-agents`) |
| `lib/connected.ts` | the connected-agents demo and the repository case as typed facts, every join checked at build time | `AgentRelay` (through `scripts/sync.ts`) |
| `AgentSetup` | the homepage's setup prompt: the agent, where it connects, copy, every other option on `/start` | `/` (`#start`) |
| `utils/capabilities.ts` | the capability glyphs and the icon roles ([icons](#icons)) | `ArtifactLifecycle`, `ValidationVerdicts`, `/workflows` |
| `MechanismFlow` | a schematic: an ordered list labelled "(schematic)", stacked on a narrow screen; more than four steps are numbered and wrap into a grid until `xl` | `/security` (test-first) |
| `ValidationVerdicts` | the three validation outcomes of the published language as one dependency graph: the fixture's layers as nodes, each recorded import as an edge with its verdict and exit status, server-rendered from the build-time fixtures | `/` (`#validation`) |
| `CodeCopy` | commands with copy feedback: tabbed, or `compact` for one command | `/`, `/security` (test-first) |
| `utils/setupPrompt.ts` | the setup prompt generator's pure functions: the prompt text, the validated URL options (including where the agent connects: on this machine, or also a remote MCP host, whose prerequisites the prompt lists without asking for a credential) and why a capability cannot be chosen, over the catalog `scripts/sync.ts` builds from the CLI's `src/adoption.ts` (`lib/adoption.ts`) | `/start`, `AgentSetup` |
| `URadioGroup`, `USelect`, `UCheckbox`, `UTextarea`, `UFormField` (Nuxt UI) | form controls: label, focus, keyboard and theming; disabled until mounted, so the server HTML is a complete, readable state | `/start` |
| `BenchmarkExplorer` | metric/view selection, bars and table | `/benchmarks` |
| `PolicyExplorer` | real policy decisions over fixtures | `/workflows` (`#policy`), `/security` |
| `ArtifactLifecycle` | manifest and in-browser SHA-256 verification | `/workflows` (`#artifacts`) |
| `ComparisonMatrix`, `StatusBadge` | the comparison grid and status labels (`StatusBadge` is the shared `.pill`) | `/compare`, `/compare/*` |
| `utils/buttonTheme.ts` | which buttons carry the shared chip (every one; secondary is the quiet chip) | `app.config.ts`; the desktop window's `vite.config.ts` |
| `useSite`, `useDocsNav` | generated repository facts, docs tree (groups and sub-groups in manifest order) | pages and components |
| `useReducedMotion` | the motion preference: one media-query listener for the page | motion consumers |
| `useReveal` | the one-shot reveal of a page's sections: one observer for all of them | `/` |
| `useSceneVisibility` | whether a moving scene can be seen: one observer for the scene and the page's visibility | `AmbientField`, `WorkflowPlayground`, `SessionReplay`, `ContextFlow`, `AgentRelay`, `RepositoryContextScene`, `ModelExample` |

Before adding a component, search this table; extend an owner rather than adding a sibling. A
change to this table belongs in the same pull request as the component change.

## Checks

```sh
cd apps/website
bun run check:design   # motion tokens only, reduced-motion pairs, no loops, the ambient scene, the signal accent, the icon grammar, no orphan global rules, no React, no selector after :global
bun run test:e2e       # includes no-JS, reduced motion, observer fallback and playback lifecycle
```
