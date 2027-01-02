# Comforge Studio: changelog

Called Comforge Dispatcher Desktop before 0.1.5.

One section per released version, newest first. The release intent
([`release.json`](release.json)) names the version a merge to `main` releases; its section here is
required before that release starts ([release](../../docs/guides/dispatcher-desktop.md#release)).

## 0.1.16

Setting up a repository (issue #241). A developer preview, like 0.1.15.

- **If you update from 0.1.13 or earlier**, stop every dispatcher on this computer first, in Studio and
  in a terminal, and let no agent work ([why](#0114)). From 0.1.14 this is not needed.
- **The bundled engine** is CLI 0.32.0 with dispatcher 0.10.0 and validation 0.8.0. Only the CLI is new.
- **Overview › Setup steps** sets a repository up in four stages: Discover, Configure, Connect and Verify.
  You choose assurance, connected agents or a software factory, and see every file first.
- **One plan.** Nothing is written before you confirm it in a system dialog. If the folder changed since,
  the plan is made again. Your own files are kept, and what needs your decision is listed.
- **Where the setup stands** is said: a local draft, or on the base branch; and how to go on in a terminal.
- **Security.** The engine no longer sends a GitHub token to an address that a branch names by itself. If two
  branches claim to be the trusted base, new governed work waits until you confirm one
  ([how](../../docs/getting-started/onboarding.md#when-two-branches-claim-to-be-the-base)).
- No permission, timer or network request was added to the window.

## 0.1.15

Reports about a repository's own models (issue #236). A developer preview, like 0.1.14.

- **If you update from 0.1.13 or earlier**, stop every dispatcher on this computer first, in Studio and
  in a terminal, and let no agent work ([why](#0114)). From 0.1.14 this is not needed.
- **The bundled engine** is CLI 0.31.0 with dispatcher 0.10.0 and validation 0.8.0. Only the CLI is new.
- **Repository › Verification** also opens the report that `comforge verification check --scope consumer
  --json` wrote about models that a repository brings itself. Each shows its answer, its bounds, what is
  taken for granted, and which guards are needed, redundant or not as declared.
- **What a report does not say** is said: the models that were not asked in that run, that names and
  bounds are the repository's own words, and that Studio does not check the report's digests.
- **A long counterexample** lists its first 500 steps. The step buttons still reach all of them.
- Studio still does not run the model checker. No permission, timer or network request was added.

## 0.1.14

A safer start of an agent, on the published engine (issue #232). A developer preview, like 0.1.13.

- **Before you update**, stop every dispatcher on this computer, in Studio and in a terminal, and let
  no agent work. The two versions write a running agent's start time in different forms, and an older
  dispatcher can take an agent that this version started for ended.
- **The bundled engine** is CLI 0.30.0 with dispatcher 0.10.0 and validation 0.8.0.
- **One agent for a job.** An agent waits at its start until its process is recorded under a valid
  lease. A dispatcher that stalled in between cannot start a second one, and an agent whose start was
  not recorded ends without having begun.
- **No job completed over newer work.** Recover and **Mark delivered** refuse while the job's checkout
  holds another commit or files that are not committed. When the checkout cannot be compared, Studio
  shows the reason; you look there and confirm in a terminal, with `--confirm`.
- **More imports are seen.** Architecture checks now judge imports of files they did not list before,
  such as another domain's `.json` or `.js` file. A repository can get findings it did not have.
- **A wider policy asks you.** A change of the architecture policy that lets files import something they
  could not before needs your approval, also when it only adds a domain.
- **Repository › Verification** opens the report that `comforge verification … --json` wrote: what
  was asked, whether every state was seen, of which commit it is, and the steps to a counterexample. The
  model checker is optional and off by default. Studio does not run it and starts nothing from there.
- No permission, timer or network request was added.

## 0.1.13

Who is acting, and as what, on every screen (issue #227). A developer preview, like 0.1.12.

- **Who acts now.** A job, an audit, a rule, a search and a check each say what is acting: a coding
  agent that was recorded, the fixed checks on this computer, the dispatcher, Studio's own guidance,
  or you. Six responsibilities are named the same way everywhere: Builder, Inspector, Guardian,
  Librarian, Verifier and Coordinator. They are ways of showing a responsibility, not new workers.
- **A face only for an agent.** Only a coding agent that was recorded at work has the robot's face.
  Everything else is a tile of its own shape and says "not AI". Before a launch the configured agent
  is named as configured and not started. A face is a runner that was recorded: a job whose record
  names none shows a dashed tile, however many attempts were counted. A quick audit is never shown
  as an agent; a deep audit shows one only once its investigation ended with a result or its report
  names the client, and says until then that the agent's launch is not confirmed.
- **What it is about, and how it got there.** The specification, the context, the checks, the
  question, the pull request or the report an actor's state is about is shown beside it, with the
  recorded handoff that led there: the dispatcher to the agent, the agent to validation, validation
  to delivery, delivery to you.
- **A handoff you can see.** Who passed what to whom is drawn as a line with the thing on it: at the
  receiver when it was passed on, before a named boundary when something stopped it (a launch check,
  a failed validation), still at the source when it is only what comes next.
- **A start is shown when it is recorded.** The dispatcher counts an attempt and names its agent just
  before it starts the process. Until the process itself is recorded, the job says **Start not
  confirmed**, the specification stays with the dispatcher, and nobody is shown at work.
- **Each step has a gesture of its own.** A question is a balloon that rises to you; changes go into
  a gate that closes; a verified result gets its tick; a pull request opens as a card, without a tick, since it
  is not merged; what is stopped rests against a bar; a failed check comes back the other way. When
  a job's record changes while you watch, the step plays once. At rest, without colour and with reduced
  motion, the drawing says the same.
- **What comes next is what will happen.** Work that is kept is validated next without a launch, an
  answer is drawn as yours only until a launch has used it, and your returned changes are yours until
  an agent works on them again. Where the queue does not say, nothing is drawn.
- **Copying a prompt is your step.** It is drawn as prepared, then as on your clipboard. Whether an
  agent took it, Studio does not know, and says so.
- **Stages in their own words.** Verified, Delivered, Merged and Not launched, where the lane said
  Recorded and Blocked; the stage that comes next is marked. The overview shows where each repository's
  job is, and Workflows draws each job's step in its row.
- **A rule in one view.** The file that declares it, what would run it, and **Draft a change** are in
  the rule's own panel. **Set to stop** is what the file declares; **Enforcement not verified** is what
  is known. In Architecture, a chosen domain shows its imports against the policy's list.
- **Nothing is said to be going on from a read that failed.** The dispatcher is not shown in green, and
  the job's tag, its sentence, its stage
  and its actor say "Out of date" together, with when it was last read.
- **Where it comes from**, opened in place: the kind, the client as recorded or configured, the
  model as approved, the attempt, the commit, the source and its time, and whether the read is out
  of date.
- **Said as it is.** Completed is not shown as validated, approved or merged. A rule that is only
  configured is not said to run. An outcome that is unknown is never said to be sent again. No
  thought, reason, tool call, percentage or time left is shown that no record holds.
- **Motion once, for a change of record.** The thing an actor holds comes in once when a record
  brought it, in at most 520 ms; a stop only changes the face. A reload, the same record read again,
  an out-of-date read, another job in the same place, a hidden window and the first read after the
  window came back move nothing. With reduced
  motion everything is there at once, with the same words.
- **The overview across repositories** counts all jobs by where they stand, with who is at work in
  each group; a count opens exactly those jobs.
- The presentation contract (`contract/presentation-v1.json`) gains `actors`: kinds, roles, states
  and the motion catalogue. Nothing in it was renamed or removed.
- No command, permission, timer or network request was added. A scene offers no action of its own.

## 0.1.12

A repository first, the dispatcher when you want it (issue #223). A developer preview, like 0.1.11.

- **Any folder, no setup.** Choose a cloned repository and press **Run quick audit**. It needs no GitHub
  sign-in, no dispatch configuration and no running dispatcher. Studio remembers the last eight folders
  on this computer; **Repositories** takes one off the list. The dispatcher's setup is still there, under
  **Let agents work on its issues**.
- **A front page for each repository**: the one step that helps most, then health, governance,
  architecture, knowledge, validation and capabilities, each with what was read and nothing guessed.
- **Rules in words.** What each does, what breaking it means, whether its file is the one on the base
  branch, and which validation command runs it, or that none was seen to.
- **Architecture**: the imports between the domains your policy names, counted from the source by the
  bundled analyzers. A picture, the same as a table, and what the rules reported. An analyzer that could
  not read everything says so first.
- **Findings** have their evidence beside the list, a severity filter, and one step to a specification
  draft. What you had chosen in a repository is there when you come back to it.
- **One next step.** Each screen recommends at most one action and says why; the others are drawn quietly.
  The overview starts with what needs you most, or with the draft you left unfinished.
- **One at a time.** Go through findings, or what needs you, one by one: arrows to move, Escape to go back
  to the row you were on. Nothing moves on by itself, and nothing is sent from there without its own review.
- **Ten states, ten signs.** Running, waiting for you, blocked, failed, unknown and the others each have
  their own icon beside the words.
- **Changes show sooner.** When a job, a check or a setup step changes, the new state is there at once instead
  of after the old one has faded. Rows no longer glide when a list changes, and only something new comes in
  with a movement: not a filter, not a first look, not a refresh.
- **Interrupted work is kept.** If the window reloads, the finding, the filter and the draft you were editing
  are there again. The long **Governance** page is folded into named parts.
- **Copy for your own agent**: a draft or an audit as a prompt for Claude Code, Codex or another. It
  starts nothing, gives no permission and leaves your home directory's name out.
- **The bundled engine compiles again (macOS).** Its JavaScript runtime is now signed with the
  `allow-jit` entitlement. That is an exception to macOS's hardened runtime, given to that one program:
  the application itself and everything else in it have none. Compiled code takes memory: the engine's
  process can hold several times as much after a large audit, until it ends a minute later
  ([decision 0016](../../docs/decisions/0016-desktop-release-and-updates.md#amendment-223-the-runtimes-one-entitlement)).
- **Fixed:** looking at another repository during an audit could end the audit after two minutes.
  Changes written faster than the window read them were kept in a queue without a limit. When the engine
  did not start, each screen waited for it again. An expired approval or question was shown as open
  for up to half a minute.
- **Knowledge** and **Architecture** refuse a folder that names a program which reading it would run (in its
  Git configuration, or a Rust toolchain by path), unless you routed that repository. A
  configuration that cannot be read whole is refused too. They say so.
- Two window commands were added: they list the folders you opened, and take one off that list.

## 0.1.11

Faster, and quiet while nothing happens (issue #211). A developer preview, like 0.1.10.

- **A change is shown when it is recorded.** Studio watches the dispatcher's state directory and reads
  when something in it changed. Before, it read everything every four seconds. A dispatcher
  started in a terminal is noticed the same way. Where the directory cannot be watched, Studio reads
  every four seconds as it did; either way it also reads every half minute.
- **Starting is faster.** The bundled engine is still verified file by file before it is started, now
  beside the start of the window and not before it. Overview is the first script; the other screens are
  read right after the first one is drawn.
- **Idle means idle.** An answer that says the same as the last one changes nothing on the screen, and
  the engine process that answers slow checks ends after a minute without one.
- **Long histories** open with their newest events. An event recorded a moment after a later one
  of another job is read; before, it could be missed until **Read the journal again**.
- **Changing screens no longer uses up memory.** On macOS each visit to a long list of executions kept
  about 10 MiB of drawn pictures, in 0.1.9, 0.1.10 and perhaps before. Now a screen's drawing goes with it.
- **A closed PDF** gives its memory back: the worker that read it ends with the viewer.
- One window command was added. It tells the window that the record changed, never what changed, and
  allows nothing.

## 0.1.10

Repository Health, a stopped job continued by hand, and the model of a launch (issue #216). A developer
preview, like 0.1.9.

- **Repository Health** audits one exact commit in up to seven categories. **Quick** runs fixed checks.
  **Deep** also starts Claude Code, after a system dialog, with nothing but a reader over a copy of that
  commit; the parts it reads go to its model provider. Each finding has its lines and a suggested change,
  and the report says what was not checked. There is no score.
- **From findings to work**: select findings, preview a draft and continue in **New specification**.
  Publishing and approving stay separate steps. **History** compares two audits.
- **Continue manually…** on a blocked or failed job: take it over, work and commit in your own terminal,
  and return it. Nothing else starts in that checkout meanwhile. **Retry** verifies your commits without
  another launch. **Save context pack** writes the facts to a file without this computer's paths.
- **The model of a launch**: choose a model, an effort and token limits when you approve, within what the
  configuration allows. The approval is bound to them. The estimate says what it is based on; a forecast
  needs five comparable launches, so a new installation shows none.
- **Engine**: CLI 0.29.0 and dispatcher 0.9.0. It now holds the parsers that architecture checks of
  TypeScript, Rust and Go need; before, those checks were incomplete here.

## 0.1.9

Four reads the application refused to its own window (issue #206). A developer preview, like 0.1.8.

- **Readiness, Capabilities and MCP connections** were never on the native side's list of reads, so from
  0.1.6 to 0.1.8 each answered "that is not a read operation of this application" and Readiness said
  **Unknown** for every repository. Nothing was wrong with the repositories.
- **The approval screen** reads readiness too: it names the required checks that cannot run here and
  does not offer the approval then, as 0.1.6 meant it to. When readiness cannot be read it says so, with
  **Read again**; before, one row said "Not read".
- **Marking a job delivered** by an existing pull request reads the engine's evidence first; that read
  was refused as well.
- All four only read, and no permission was added. A test now looks up every read the window makes in the
  native side's own list.

## 0.1.8

The window that went completely blank (issue #214), and a way back from any window that fails. A
developer preview, like 0.1.7. Nothing gains authority, and no command was added.

- **The cause**: a job whose launch the dispatcher refused carries one finding (what was missing and
  how to fix it). Studio 0.1.6 and 0.1.7 read that finding as a list. The exception it raised froze
  the first screen and, when the next status differed from the last, removed everything from the
  window: about ten seconds after the start, each time, for as long as that job was in the queue. The
  dispatcher and its jobs were not affected. The finding's remedy is now shown on the job.
- **A failure costs what failed**: a record this version cannot read is one row that says so; a screen
  that cannot be drawn is replaced by a notice and the navigation stays; a window that cannot be
  drawn says so, with **Try again**, **Reload interface**, **Copy details** and **Export diagnostics**.
- **A page that ended or hangs** is loaded again: at once when its process ended (macOS), after about
  45 seconds without an answer, after about 20 when it shows nothing. At most three times in ten
  minutes, then Studio asks. Only a window in front of you is judged, and never across a sleep.
- **Loading the window again only reads.** Your place, the inspector's tab and the answers you were
  writing are kept for this session; a control that was on its way comes back as unknown and is never
  sent again; files fetched for the old page are removed. The dispatcher and its jobs are not touched.
- **Tray menu**: **Reload window** and **Export diagnostics**, for a window that cannot offer them.
- **Diagnostics** list the last 50 events of the window: the kind of error, its place in the code, the
  component and the screen; never a message, a path or your data. The file stays on this computer.
- **A start or a refresh whose answer never came** no longer stops every later one: what is shown is
  marked out of date, and reading goes on.
- The record of a crash is now also kept on a new profile, whose folder did not exist yet.

## 0.1.7

A visual execution workspace: a job reads as one execution with one inspector, its files open in
the window, the agent's question is answered in place, and the overview says at a glance who is
working where. A developer preview, like 0.1.6. Nothing gains authority: every action is the
dispatcher's own control, confirmed natively as before.

- **One inspector per job**: Activity, Checks, Evidence, Files and Details, one at a time, the tab
  kept per job. Activity is the dispatcher's journal as a log (who acted, when, in which attempt,
  repeats counted on one row); it follows new rows only while you are at its end, and **Jump to
  latest** brings you back. A new row arrives with one short halo, never on the first read or after
  a reconnect; reduced motion makes it instant.
- **Files**: the specification issue's and the pull request's artifacts, by kind and name, as a
  list or a gallery, each with what it is worth (trusted manifest, superseded, expired, revoked,
  untrusted, or unmanaged and never verified). A file is read only when you open it and checked
  against its manifest (size, SHA-256, a type its bytes do not contradict) before it is shown.
- **The file fills the viewer**: one toolbar, the job's other files beside it, and everything about
  its provenance in a drawer (I). Images zoom and pan; an HTML mockup is drawn as a picture in which
  nothing runs, loads or can be used, with its outline and source one choice away; a PDF is drawn
  page by page, read only; a recording plays with its controls. The window's content security
  policy gained `media-src blob:` for that, and nothing else.
- **Large files**: up to 100 MB (the published CLI's limit), read in parts with progress and
  **Cancel**. **Save a copy** checks the digest as it writes a private file beside the chosen one,
  then renames it: a save that fails leaves what was there. Fetched files are removed when you
  close the viewer and however the application ends.
- **Evidence by what it is worth**: verified at the exact head, not run or incomplete, failed, for
  another head, a protected or a same-user tool record, not observed, or the agent's own report.
  Green only for exact-head verification and protected records.
- **The agent's question** in one surface: its words, its job, attempt, request and expiry, one
  answer field that grows as you type, Cmd+Enter (Ctrl+Enter) to send once; the draft is kept when
  you open another job, and a newer question never takes it without you choosing to answer it.
- **Overview as a workspace**: one row per repository with who is recorded working (never the agent
  that is only configured), the job to look at first and its jobs by phase; a count opens Executions
  showing only those jobs. What needs you is grouped by kind, a few rows each. Executions shows fifty
  rows at a time.
- **The action beside its stage**: what is happening and the one action stand right under the stage
  they are about; every stage says its state with a glyph and words; where a fact was read from is on
  demand. An answer whose reply was lost is said to be unknown, never offered as unsent.
- **Workflows**: each job at a stage has its one next action and a Files entry.

## 0.1.6

Repository settings that work by their route, say what stands in the way, and describe outcomes.
A developer preview, like 0.1.5. Readiness, capabilities and the configuration in use need the
engine with CLI 0.28.0, which this version bundles.

- **Fixed: a repository's effective policy and doctor failed** (0.1.4, 0.1.5) for every route
  whose key is not its GitHub name, which is onboarding's default: the window asked the engine by
  name, and the engine looks routes up by key. "In force now" said "save a configuration first"
  and Run doctor failed. Nothing in the configuration changes.
- **Fixed: every value said "No value stored"** when the credential store refused to read one of
  them. Each value now says Available, Missing value, Unreadable or Unknown, with Resolve for a
  missing or unreadable one. Stored values are not touched.
- **Fixed: "Started outside this application" after you stopped the dispatcher**, for up to 15
  minutes. The application's own last heartbeat is never another runtime's, also after a restart
  of the application; a heartbeat that cannot be checked from here says so.
- **Readiness**, before you approve: one list of what stands in the way (missing programs,
  commands not permitted, values missing or not given to verification, network and browser needs,
  a dispatcher running an earlier configuration), each with its impact and one fix. Approval shows
  it and waits while a required check cannot run.
- **Capabilities as outcomes**: edit the code, run the repository's checks (each one allowed
  exactly), values, MCP tools, research, test-first, governance, CI corrections, review revisions
  and merge, with each agent's actual support; command rules one level down.
- **Environment**: one list with filters and four access modes (Excluded, Agent only, Verification
  only, Agent & verification); import one name or several, never a privileged-looking one in bulk.
- Repository tabs: Overview, Readiness, Environment, Capabilities, Governance, Automation. Limits
  for every repository moved to Settings › Dispatcher, in hours and minutes.
- A refused package update names the step that failed, its exit and output, and whether the
  rollback was verified.
- **Delivered outside the dispatcher?** A held job whose verified work you delivered yourself can
  be marked delivered, on the lifecycle's record and after the system dialog; never on a pull
  request merely existing.
- **Checks you run yourself**: a check the repository declares deferrable can be taken on in the
  approval; the job delivers a draft and reports it not run.
- A configuration saved while the dispatcher runs is applied between jobs when it allows;
  otherwise "Configuration in use" names what needs a restart.
- **MCP connections** in Capabilities: the policy's servers with their state (stale, different
  from a client's own entry, a pinned schema that changed), and **Add a server** from what
  Claude Code, Codex and OpenCode are configured with on this computer. Listing a server's
  tools starts it once, after a system dialog; you choose its tools, each pinned, and save
  them through the review. Nothing is imported or started by itself.
- **Tools used** on a job's page: per attempt, the MCP tools the dispatcher's proxy saw it
  call, used, failed, refused or not used; **Not observed** where nothing could see the calls.
- **Probe network and browser** on Readiness, when a check needs them: one connection to
  GitHub and a look for an installed browser, launching nothing.
- **Fixed:** a heartbeat written after the application's own dispatcher ended was taken for
  it when it named the same process id; it is now another runtime's.
- Shorter capability and profile descriptions.
- **Remote MCP servers**: add a Claude Code Streamable HTTP server and choose how the
  dispatcher signs in (none, a bearer token or an OAuth refresh), by a variable's name only.
- **Tools used says what the record is worth**: protected when the agent runs under another
  OS user, same-user and not tamper-resistant otherwise; older records are agent-writable
  telemetry.
- Readiness lists each MCP server of the policy, with a hosted server's probe stage and when
  it was probed.

## 0.1.5

The workflow workspace, the crash on "Check for updates", and a new name. A developer preview,
like 0.1.4.

- **Comforge Dispatcher Desktop is now Comforge Studio.** The dispatcher is the engine inside it
  and keeps its name, like the CLI, the packages, commands, configuration and records. The
  application keeps its identity (`dev.comforge.dispatcher`), so preferences, stored secrets, the
  update key and feed and the system's approval carry over. An update in place keeps the
  application where it is (`/Applications/Comforge Dispatcher.app`, the new name inside); the
  disk image installs `Comforge Studio.app`; keep one, not both. On Linux the `comforge-studio`
  package replaces `comforge-dispatcher`. Rehearsed with packaged builds from 0.1.3 and from 0.1.4
  ([guide](../../docs/guides/dispatcher-desktop.md#upgrade-uninstall-and-roll-back)).

- **Fixed: checking for updates closed the application.** In 0.1.3 and 0.1.4, "Check for updates"
  in the window ended the application: the check ran on a thread that may not wait for the
  updater, and the release build stops on such an error. The check, the download and the
  installation now wait on a thread of their own; signature verification, the refusal of an older
  or unsigned package, and the rule that nothing installs while the dispatcher runs are unchanged.
  The automatic check never crashed. Rehearsed with packaged builds, from 0.1.4's own source to
  this version, with a throwaway key and a feed on the build machine. If the application ever
  stops on an internal error again, the next start says so once and shows what it recorded under
  Settings › Advanced: a category, the place in the code, the version and the time, never a
  message, a path or anything from your repositories.
- **On 0.1.3 or 0.1.4, don't use Check for updates.** Let the automatic check offer 0.1.5, update
  from a terminal (`comforge-desktop --update-install`), or install the disk image by hand after
  checking its SHA-256 ([guide](../../docs/guides/dispatcher-desktop.md#recover-from-the-update-crash)).
- **Faster.** Reads that change nothing (a repository's check, the readiness check, policy,
  artifact and review lists) run in a second engine process, so the queue's refresh no longer
  waits behind them (a status read during a repository check: 190–295 ms before, about 5 ms now);
  everything that changes something still goes through one engine, in order. A refresh no longer
  reads the configuration and the update state every four seconds, and repositories are shown at
  once from what was read before, checked again only after a minute or when you ask.
- **Executions.** A job is shown as its execution, near the top of its page under a short blocker
  card: specification, authorization, agent, verification, delivery, pull request checks, review
  and cleanup, each with its state, the exact reason where it stopped, what may be done next and
  the record it comes from. Choose a stage to read it; nothing there acts. Attempts are read as the
  dispatcher records them: not launched, blocked, finished its work, failed, cancelled or unknown;
  an ended attempt is never shown as a success, and checks about another head are never ready.
- **Agents.** Each agent has a face (an original robot, one accent per runner: Claude Code,
  Codex, OpenCode, or another runner under its own name) and the state the record shows, on
  Overview, the job, Workflows and Activity. A job stopped before launch never shows a working
  agent; a handoff is shown only when the record names another agent for a later attempt. Nothing
  here says an agent is installed, online or using a given model, and nothing loops.
- **Workflows.** A new screen: the lifecycle every job follows as a lane of stages, with who or
  what decides each one, what the repository's configuration says about it, and the jobs and
  their agents at each stage now.
- **A smaller shell.** The navigation is Overview (what needs you), Workflows, Executions,
  Repositories and Settings; Knowledge is in the command palette (⌘K) and a repository's
  Governance tab. The top bar shows the dispatcher's state and when the window last read it, and a
  late heartbeat only when it is late.
- **Fewer words, one action system.** Workflows and a job's execution are lanes of equal boxes (a
  glyph, a short name, one state); rows and cards say a reason only where the status cannot; the
  main screens carry 31–53 % fewer words. Every button has a glyph and a short verb, without a
  trailing ellipsis; anything that changes something still asks in a system dialog first.
- **Fixed: the command palette.** ⌘K right after closing the palette with Escape could leave it
  closed, or close it again before Enter chose the place.
- **Settings** has four tabs (General, Notifications, Updates, Advanced) of compact rows; every
  on/off choice is a switch, saved when you change it. Notifications are grouped into what needs
  you and what is optional.
- **Repositories** are compact rows with their readiness and one next step; a repository opens on
  an overview that tells a trusted setup from a local draft. Folders, heads and detection notes are
  under Advanced.
- **Motion that follows what happened.** A stage that changes state, a newly chosen stage or tab,
  a dialog that opens and an attempt that arrives move briefly into place (160–240 ms, no
  bounce); an agent's face looks up when it has a question and alarmed when it failed, only when
  the record says so. Nothing loops, and with reduced motion everything is instant.

## 0.1.4

Repository permissions, development credentials and what follows a delivery. A developer preview,
like 0.1.3. The bundled engine moves to the published `@comforge/cli` 0.27.0 and
`@comforge/dispatch` 0.7.0, so the settings 0.1.3 showed as "available after the next engine
update" now work.

- **Repository › Permissions.** One screen for a repository's development values, the agent's
  commands and research tools (web search, URL reading; a tool permission, not a network
  boundary), test-first for new jobs, follow-up automation and the dispatcher's limits. One draft,
  one review that lists what widens first, and a system dialog that names each widening. While
  changes are unsaved, a bar at the foot of the screen counts them and leads to the review.
- **Development values from `.env` files.** The repository's own `.env` files are read by name
  only; selected values move into the system credential store after one system dialog naming
  every value and file. Each file is opened inside the repository folder without following a
  link, and read again after you confirm; a file that changed is refused. Templates such as
  `.env.example` are never imported. If the credential store fails part-way, every earlier value
  is put back; a value that could not be put back is named, and jobs do not receive it until you
  set it again. At most 64 values per import.
- **Approvals bound to permissions.** An approval records the permissions it was given under. A
  job approved before you change them, or before this version, waits for a new approval.
- **After delivery.** A delivered pull request's checks are shown as the engine classified them
  (failed, not run to the end, or cannot be judged; skipped checks never pass). Where a repository
  allows it, an approval may also give a bounded budget of follow-up rounds for failed CI and
  trusted reviews; each round is its own job, bound to its head, and you can stop the rounds from
  the job. A failed check appears in the Inbox. Nothing merges.
- **Attachments with the owner's grant.** In a repository that requires the owner's grant, the
  specification flow shows the grant template and attaches files only with that one-time grant.
- **Fixed.** The approval screen failed on the engine's real list of permitted commands.

## 0.1.3

A small engineering workspace around the dispatcher: a specification can be written, reviewed and
published from the window, knowledge searched and cited, and the window says what needs you. A
developer preview, like 0.1.2. It adds two narrow native operations (the file picker for
attachments, a test notification); everything else is the pinned engine's existing commands.

- **New specification.** The New button opens an editor with a preview beside it (tabs in a small
  window) and a starting text (feature, bug, refactor, research, audit). The draft is kept on this
  computer. Review shows what GitHub receives: the repository, whether it opens or replaces an
  issue, the ticket and the digest, and the owner's grant when the repository requires one. A
  system dialog confirms the publication. Publishing approves nothing. If the answer is lost, the
  window says the outcome is unknown and checks GitHub when you ask; it never sends it again.
- **Attachments.** Files chosen in the system's file dialog (never a path typed into the window)
  are attached to the published issue as their own reviewed step, each bound to its SHA-256.
  Links, folders, empty or oversized files and credential files are refused. Needs the
  repository's `artifacts:write` capability in operator mode.
- **Knowledge.** Search up to three repositories, each read on its own; each says whether its
  index is current enough to cite. Read a document's outline and sections as plain text, and add
  a cited section (path, lines, commit, content id) to your draft. This replaces the search under
  Repository › Governance, which showed empty rows.
- **What needs you.** Toasts for what just happened (errors stay until dismissed), an activity
  history behind the bell, and system notifications for approvals, questions, stopped jobs and a
  runtime that stopped, on by default. A notification names nothing on a locked screen unless
  you choose. Delivered pull requests, completions and updates are optional. A notification no
  longer moves the window to its job while you are working in it.
- **Getting around.** Cmd/Ctrl+K goes to any screen, repository, job or knowledge search; it never
  approves or publishes. A job shows its evidence on GitHub (attached files, advisory reviews) on
  request.
- **A job's lifecycle says what is happening.** The current step reads "Running and verifying" or
  "Delivering the pull request" instead of naming a result that is not recorded yet
  ("Verification passed · now").
- The bundled engine adds the published `@comforge/artifacts` 0.2.1, which the CLI's artifact
  commands use.

## 0.1.2

A redesigned, state-driven window, in the design language it now shares with the website. A
developer preview, like 0.1.1: nothing changes in what the application may do.

- **What needs you, first.** One status strip on every screen (listening or not, the heartbeat,
  how many jobs need you) and an inbox of one row per job with its action on the row: approvals,
  then an agent's questions, then stopped jobs, then pull requests waiting for your review. An
  inbox whose queue cannot be read says so instead of looking empty.
- **Each job says what is happening.** One banner with the reason in words, the next step and the
  one action, the exact code under Details; the lifecycle beside the recorded activity.
- **Reviews that cannot go stale.** The approval review shows the exact specification digest. If
  the job changes while it is open, it is marked stale and cannot be approved until you review it
  again. An agent's newer question never takes the answer you were writing.
- **Delivery as recorded.** A pull request the record names while delivery is not confirmed is
  said as exactly that; you reconcile it, and nothing is sent again.
- **One design language with the website.** Fira Sans, a framed workspace on a quiet canvas, pill
  status tags, chip and icon buttons. Motion only where a recorded state changed; Settings →
  Appearance chooses the theme and reduces motion whatever the system says.
- macOS updates from 0.1.1 through the signed updater; Linux packages are updated by installing
  the newer package.

## 0.1.1

Fixes the macOS disk image, which macOS refused as damaged, and adds signed updates.

- **macOS: the disk image opens.** The application bundle is signed ad hoc and sealed, together
  with its bundled runtime. 0.1.0 shipped with no seal, which macOS on Apple silicon reports as
  "damaged". The build is still not notarized: macOS asks before it opens it the first time.
- **Signed updates (macOS).** The application checks for a newer version and installs it only if
  the update archive verifies against the key built into the application. It never installs while
  the dispatcher is listening or a job is running. 0.1.0 has no updater: install 0.1.1 by hand once.
- **Settings → Updates.** Check now, release notes, download progress, and two preferences:
  automatic checks (on), and download automatically and install on quit (off).
- The build says what it is: a developer preview that is ad-hoc signed and not notarized.
- Linux packages are unchanged in kind: no code signature, verified by checksum, updated by
  installing the newer package.

## 0.1.0

The first developer preview: the dispatcher's inbox, jobs, repositories, repository setup, policy
editor, remote connections and settings in a desktop window around the published dispatcher.
Its macOS disk image is superseded by 0.1.1.
