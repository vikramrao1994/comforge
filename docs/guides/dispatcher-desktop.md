# Run the dispatcher from the desktop application

Comforge Studio (called Comforge Dispatcher Desktop before 0.1.5; a developer preview) is a
window around the [local dispatcher](local-dispatch.md): you
connect a repository, start listening, authorize jobs, answer an agent's question and follow a job
to its pull request, without a terminal for the ordinary work. It runs the published dispatcher
unchanged; it is not a second one. Check an installation first:

```sh
"/Applications/Comforge Studio.app/Contents/MacOS/comforge-desktop" --self-check
```

An installation updated in place from 0.1.4 or earlier keeps its location,
`/Applications/Comforge Dispatcher.app`: use that path in the commands below
([the rename](#upgrade-uninstall-and-roll-back)).

## Before you begin

- **Platform**: macOS on Apple silicon, or Linux on x86-64. Windows is not supported: the
  dispatcher itself refuses it. macOS on Intel is not built or tested.
- **Bundled engine**: `@comforge/cli` 0.31.0, `@comforge/dispatch` 0.10.0 and `@comforge/validation`
  0.8.0, run by Bun 1.4.1 (Studio 0.1.15).
  They ship inside the application; you do not install Node, Bun or the CLI for it.
- **On this computer already**: `git`, the GitHub CLI (`gh`), and one coding agent (Claude
  Code, Codex or OpenCode) signed in with its own account. The application can start the GitHub
  CLI's own sign-in for you; it never asks for a GitHub password or an agent's API key.
- **A repository you cloned**, with a GitHub remote named `origin`.
- **What it writes**: your dispatch configuration (`~/.config/comforge/dispatch.json`) and the
  dispatcher's state, both the same files the CLI uses; its own preferences; and, only when you
  apply a reviewed plan, Comforge's files in a repository. Every change asks you first, in a
  system dialog.
- **What it never does**: merge, approve, push for you, or open a network port.
- **A developer preview.** The macOS build is signed ad hoc and is not notarized: Apple has not
  checked it, and macOS asks before it opens it the first time. The application says "Developer
  preview" in its title bar. Linux is a preview platform. See
  [install](#1-install-and-check-the-application) and [Release](#release).
- **Version 0.1.0's macOS disk image does not open** (macOS reports it as damaged). Use 0.1.1 or
  later.

## 1. Install and check the application

Download from the release page of this repository on GitHub, nowhere else. Before you open the
file, compare its SHA-256 with the one in the release notes:

```sh
shasum -a 256 comforge-dispatcher-<version>-aarch64-apple-darwin-adhoc-preview.dmg
```

A match shows the file is the one that was published. It is not Apple's verdict on it, and it
does not show the software is free of malware. If it does not match, delete the file and
download it again.

**macOS.** Open the disk image and drag the application to Applications. The build is not
notarized, so the first time you open it macOS says it could not verify the application and does
not open it. If you verified the checksum and trust this project, open **System Settings →
Privacy & Security**, find the message about Comforge Studio and choose **Open Anyway**; that
allows this one application ([Apple's instructions](https://support.apple.com/en-us/102445)).
Do not turn Gatekeeper off, and do not remove the download's quarantine attribute by hand.

Stop if macOS says the application **is damaged**, or warns that it **contains malware**. That
is not the first-open prompt: a damaged bundle has a broken signature, and a malware warning is
Apple's block. Delete it and download it again; if the checksum matches and it still happens,
[report it](https://github.com/vikramrao1994/comforge/issues) and do not open it. Version 0.1.0's
disk image fails this way by a packaging defect: use 0.1.1 or later.

**Linux.** Install the package:
`sudo apt install ./comforge-dispatcher-<version>-x86_64-unknown-linux-gnu-preview.deb`. Linux
packages carry no code signature; the checksum is their only check.

Then run the self-check. It verifies the bundled engine against the digest built into the
application and performs the version handshake, without opening a window:

```sh
"/Applications/Comforge Studio.app/Contents/MacOS/comforge-desktop" --self-check
```

```text [output]
{"desktop":"0.1.1","engine":{…"protocol":"comforge-desktop-engine/v1","type":"hello","versions":{"cli":"0.26.0","desktop":"0.1.1","dispatch":"0.6.0","runtime":"bun 1.4.1"}},…,"ok":true,"problem":null,"signing":"adhoc","verification":"verified"}
```

`"verification":"verified"` means every bundled engine file is the one this build was made with.
`"signing"` says what the build may truthfully claim about itself: `signed` (Apple Developer ID
and notarized), `adhoc` (sealed, no Apple identity, not notarized) or `unsigned` (a Linux
package).

## Open a repository without the dispatcher

From Studio 0.1.12. Everything here works offline, with no GitHub sign-in, no dispatch configuration
and no running dispatcher. Nothing in the repository is run or changed.

1. Choose **Choose a folder** (on the first start, or **Add repository** under **Repositories**) and pick
   a Git repository you cloned.
2. Choose **Run quick audit**. The findings open with their lines beside them
   ([what an audit checks](audit-repository.md)).

The repository's **Overview** names the one next step that helps most, then six things to do. Each says
only what was read: a count that is missing has not been read, and there is no score.

| Task | What you get |
|---|---|
| **Health** | the newest audit's findings, or a first audit |
| **Governance** | each rule in words: what it does, what breaking it means, its file and place, whether that file is the one on the base branch, and which validation command would run it. **Set to stop** is what the file declares. **Enforcement not verified** means that no command was seen to run it: a script, a hook or CI may still do it |
| **Architecture** | the imports between the domains your policy names, counted from the folder as it is now. Choose a domain to see its imports against the policy's own list; **The same as a table** has them all. An analyzer that did not read everything is said first |
| **Knowledge** | [search](#search-knowledge) of the committed documents |
| **Validation** | the commands that must pass before delivery. Studio does not run them: use your terminal |
| **Capabilities** | the skills, hooks and tools that are set up |

**Work on it yourself.** A specification draft, and an audit's **History**, offer **Copy prompt** for Claude
Code, Codex or another agent. The text names the commit it was written from, says that it gives no
permission, and leaves out your home directory's name. Copying starts nothing: you paste it in your own
terminal.

Studio remembers the last eight folders, on this computer only, and opens the last one at the next start.
**Repositories** takes one off the list; the folder stays as it is.

## 2. Connect GitHub, a repository and an agent

Only for agents that work on issues. Open **Let agents work on its issues** on the first screen:

1. **GitHub account** shows the login `gh` is signed in with. If it is not connected, choose
   **Sign in with GitHub…**: after you confirm, the GitHub CLI's own browser sign-in starts, the
   window shows its one-time code, and you approve the GitHub CLI on github.com. The token stays
   in the GitHub CLI's store; the application never sees it, and notices the sign-in by itself.
   (`gh auth login` in a terminal does the same.)
2. **Repository and workspace**: choose **Choose a repository folder…** and pick the clone.
   Nothing in it is run or changed. **Add this repository…** asks GitHub for the repository's
   numeric id through your own sign-in and proposes the route; you confirm the save.
3. **Coding agent**: pick the client you are signed in to and choose **Use this agent…**. Its
   sign-in command is an interactive program of its own, so you run it in a terminal; the page
   checks again every few seconds while it is open.
4. **Review and start**: **Run readiness check** runs the dispatcher's own `doctor`. A failed
   check blocks the start and tells you what to fix.

A new route never queues the repository's existing backlog: discovery starts in preview.

## 3. Set up Comforge in the repository

Under **Repositories**, each repository is one row with its readiness and one next step (only a
setup verified on the base branch is called ready; a local draft never is). A repository opens on
**Overview**: its readiness, the trusted baseline against a local draft, and that one next step;
its folder, head and detection notes are under **Advanced**. The **Governance** tab shows the
repository's rules and, below them, its own version-controlled Comforge setup; **Permissions** is what its jobs may use;
the **Automation** tab is this computer's route for dispatching it. They are separate on purpose.

On **Governance**, the state and the next step come from `comforge doctor`. For a repository
without Comforge, choose what to configure and **Preview changes**: you see every proposed file
and its exact content, and nothing is written. **Apply local changes…** writes them after you
confirm. Existing values and policy files are kept.

With an engine of cli 0.32.0 or later, **Setup steps** on a repository's Overview does this in four stages,
also for a folder that no dispatcher routes. **Discover** says what is here, read from files and Git.
**Configure** offers assurance, connected agents, the software factory or single parts, then the plan: each
file that would be written, what is yours and stays, and what only you can answer. **Connect** shows each
agent's skills and the text to start it with. **Verify** offers a first quick audit, and says whether the
setup is on the base branch or still a local draft. [The same plan on the command line](../getting-started/onboarding.md#one-reviewed-plan).

Applying is not readiness. Commit the files and merge them to the base branch through your normal
review: the dispatcher trusts the remote base branch, never a local file or commit. The state
moves from "Local draft" to "Committed locally" to ready as that happens.

Below the setup, everything else on **Governance** is previewed first and written only after
you confirm, locally, as the same kind of reviewed plan. Each part is folded until you open it:

- **Policies and configuration** edits `comforge.config.json` (validation commands, test-driven
  development), `comforge.architecture.json` (domains and the imports each may make, rule
  severities), `comforge.hygiene.json` and `comforge.security.json` (rule severities and actions).
  **Preview changes** shows the exact difference and the published policy engine's verdict:
  stricter, the same, or relaxed, with each relaxation named. A draft the engine cannot parse is
  refused with its reasons. Values the editors do not show are kept. **Advanced** edits the whole
  file as JSON. A security policy is read from the base branch when a change is judged, so edit it
  in a change of its own.
- **Agent integration** can include the tool-call hook (observe or enforce). An existing Comforge
  hook entry is never replaced from here.
- **Comforge packages** moves exact `@comforge/*` pins together with `comforge consumer update`:
  each version is read back from the registry and its public release first, and any failure
  restores the previous pins. It needs the repository's consumer policy.
- **CI and the onboarding pull request** are steps you take: Comforge has no command that writes a
  CI workflow or opens a pull request, so the page lists them instead of offering a button.

## 4. Start listening and authorize a job

Choose **Start listening…**. Unless you declared an isolated deployment, the run is attended: a
dialog says so, and you stay at the computer. An agent runs as you and can read what your account
can read; this is not a sandbox ([unattended use](local-dispatch.md#keep-it-running)).

**Overview** starts with the one next step: what needs you most and why, or, when nothing does, a draft you
left unfinished. **One at a time** goes through everything that needs you, one by one: the arrow keys move, Escape
goes back to the list, and nothing moves on by itself.

Below it is what needs you, one row per job with its action on the row: approvals first,
then an agent's questions, then stopped jobs, then pull requests waiting for your review; its
badge in the navigation counts them. The top bar shows the dispatcher's state (this
application's, or one running outside it), when the window last read it, and a late heartbeat
only when it is late. If the queue cannot be read, Overview says so instead of showing itself
empty, and the top bar says the window is out of date.

A published specification issue appears as "Approval required". **Review approval** shows the
agent, the permitted commands, the secrets and the exact specification digest, then the launch
budget, the expiry and the delivery. **Approve…** opens a dialog with the exact repository, issue
and digest; confirming records a local authorization bound to that digest. If the job changes
while you review it, the review is marked stale and cannot be approved until you **Review again**.
Work starts when the runtime picks the job up, and the job's page shows its execution: each stage
(specification, authorization, agent, verification, delivery, pull request checks, review,
cleanup) only once the dispatcher recorded it ([follow an execution](#follow-an-execution)). A pull request is not a merge, and a merge is not a cleanup; a pull
request the record names while delivery is not confirmed is shown as exactly that, and you
**Reconcile…** rather than send it again.

When an agent asks a question, the job joins Overview with **Answer**. Its text is marked as the
agent's, untrusted; your answer is bound to that one open request. If a newer question replaces
it while you type, your draft is kept and is sent only after you choose **Answer this question**.

## 5. Give a repository a secret (optional)

On the repository's **Permissions** tab, under **Environment**, open **Add a value by name**,
enter the name, choose the phases that may receive it (verification, the agent, or both) and
**Add value…**. A system prompt asks for the value; it goes straight to the operating system's
credential store. The window never holds it, and it is handed only to the runtime's job phases
you chose. Review and save, then restart listening.

A bound secret is readable by the code in its phase. Bind only what the repository needs. To take
several values from the repository's `.env` files at once, see
[set a repository's permissions](#set-a-repositorys-permissions).

## 7. Connect a control plane (optional)

Local dispatch needs no remote service. To send job events to one you run, open **Settings →
Advanced → Event targets** and **Add an event target**: an HTTPS URL (plain HTTP only to `localhost`),
the repositories whose events it receives, and whether lifecycle events go too. The save's
confirmation names what is sent where. Then **Store signing secret…**: a system prompt takes the
secret (at least 16 characters) into the credential store, and the runtime receives it under the
variable the target's `secretEnv` names; nothing is sent unsigned. **Sealed questions** sends a
pending question's text to that target alone, sealed to the host's public key, optionally signed
with a dispatcher key file: follow the host-first order in
[answer from a hosted control plane](local-dispatch.md#answer-from-a-hosted-control-plane).
**Check delivery status** shows each target's delivered count, failures and next attempt; nothing
a target answers is read as a command.

## 6. Pause, stop and close

- **Pause** stops new jobs from being taken; running jobs continue.
- **Stop after active jobs** drains: no new job, running ones finish, then the runtime exits.
- **Stop and cancel…** also cancels the running jobs, after you confirm.
- Closing the window while it listens asks whether to keep listening in the tray or to stop after
  the active jobs and quit. Sleep stops local execution; it is not always on.

A runtime that stops unexpectedly is shown as such and is not restarted for you. Jobs it was
running are held as "outcome unknown" until you **Reconcile…** them; nothing is rerun.

**Settings → General → Appearance** chooses the theme (the system's, light or dark) and whether
motion is reduced whatever the system says (a switch); both apply at once and stay on this computer.

## Set a repository's permissions

**Repositories → (a repository)** holds this computer's defaults for the repository's future
jobs, in tabs (Comforge Studio 0.1.6). **Architecture**, since 0.1.12, is
[a view of its imports](#open-a-repository-without-the-dispatcher). Environment, Capabilities and Automation edit one
draft: a bar at the foot of the window counts the unsaved changes, lists them on **Review** (what
widens first), and **Save** names them again in a system dialog. Saving authorizes no job; each
job is still approved on its own.

1. **Overview.** The next step and what to do here; then the repository's setup, its values, its
   effective policy and routing, each with its state. A row opens its tab.
2. **Readiness.** First, **What stands in the way**: one list of root blockers, the ones that need
   action first, each with what it stops and one fix: a value with no stored value or one the
   credential store will not read (**Resolve**), a program missing from the agent's PATH
   (**How to fix**), a command not permitted (**Allow exactly this** drafts that one command for
   your review), a value not given to verification (**Choose access**), a network or browser need
   (manual verification), an agent this dispatcher does not allow, a dispatcher running an earlier
   configuration. Then each declared check, one by one, and **Configuration in use**: whether the
   running dispatcher uses the saved configuration or needs a restart. Readiness needs the engine
   with CLI 0.28.0; with an older one the tab says so and shows what is known, never "ready".
   When a check needs the network or a browser, **Probe network and browser** makes one
   connection to GitHub and looks for an installed browser; nothing is launched.
3. **Environment.** One list, by filter: **Given to jobs**, **Discovered**, **Needs attention**,
   **All**, with a search. Each name is in one of four modes: **Excluded**, **Agent only**,
   **Verification only**, **Agent & verification**. A bound value says whether the credential
   store holds it: **Available**, **Missing value**, **Unreadable** (denied or locked), **Not
   stored by Studio** or **Unknown**. Choosing a mode for a discovered name imports that value
   alone, through the system dialog; **Import from .env** imports several at once, from a sheet
   with search and filters. Nothing is selected for you; a name that reads like an administrative
   or production credential is never selected in bulk and needs its own confirmation. A name the
   dispatcher never passes (a GitHub, Comforge or system variable), one that would change an
   agent's own sign-in, an empty one, a template-only one and a value under 8 characters (a
   setting, not a credential: it cannot be masked in logs) are shown with their reason and cannot
   be imported. If a file changed since it was read, nothing is imported. If the credential store
   fails part-way, every earlier value is put back; one that could not be is named and withheld.
4. **Capabilities.** What a job may do, as outcomes: edit the code (always), run the repository's
   checks (each declared check's own command, allowed exactly; your other command rules are kept
   and listed), use development values, use MCP tools, research on the internet (a tool
   permission, not a network boundary), test-first (can only raise the committed mode), the
   repository's governance (required), correct CI failures and address trusted review revisions
   (released modes; each round needs the budget you approve with a job), and merge (a person).
   An agent that cannot honour a choice is named under it. A profile (Standard development,
   Research, Strict test-first, Security review) lists the changes it would draft before it drafts
   them; a draft that matches none is **Custom**. Command rules and acknowledgements for clients
   that cannot enforce a part are under **Command rules and client acknowledgements**. **In force
   for new approvals** shows what the engine computed from the saved configuration, read by the
   repository's configuration key; if it cannot be read, it says why.
   **Use MCP tools** lists the policy's servers with their state (stale, different from a
   client's own entry, a pinned schema that changed). **Add a server** opens a sheet with the
   servers each agent client is configured with on this computer and why one cannot be held;
   **List its tools** starts it once, after a system dialog, to list its tools. You choose
   the tools (a destructive one is never offered), each is pinned, and the server is a
   drafted change in the review. A remote (Streamable HTTP) server asks how the dispatcher
   signs in: none, a bearer token or an OAuth refresh, each by a variable's name; the value
   stays with the dispatcher. Needs CLI 0.28.0.
5. **Governance.** The repository's committed policies, changed only by a reviewed commit.
6. **Automation.** This computer's route (the configuration key, the GitHub repository and its
   id), **Run doctor**, what happens after a person merges, and the limits as they apply.
   Attempts, the attempt timeout and how many jobs run at once apply to every repository: change
   them in **Settings → Dispatcher**.

**Checks you run yourself.** When a repository declares a check `"defer": "owner"` and it cannot
run in a job here, the approval offers **I'll run it myself**: the system dialog names it, the job
delivers a draft at most, and the check is reported not run, never passed.

**Tools used.** A job's page lists, per attempt, the MCP tools that went through the
dispatcher's broker: used, failed, refused, interrupted or not used. A server nothing
mediates says **Not observed**, never not used. The record says what it is worth: a
**Protected record** when the agent runs under another OS user, a **Same-user record · not
tamper-resistant** otherwise. It stays on this computer unless the repository opts in to a
one-line summary in the pull request.

**Delivered outside the dispatcher?** A held job's page lets you name the pull request you
delivered from its governed checkout. Studio shows what the engine finds (the lifecycle's record
at the head the job verified) before the system dialog marks the job delivered; otherwise cancel
the job.

From dispatch 0.7.0 a job's approval records the permissions it was approved under. A job approved
before you change them is held (`policy-changed`) until you approve it again. A job approved
before 0.7.0 recorded none, so it is held too (`policy-unbound`) until you approve it again. The
approval screen shows the policy of the agent the job runs and the readiness of its checks, and
cannot be approved while the policy cannot be read, the job's repository is not routed exactly
once under its GitHub id and name, or a required check cannot run. A setting the bundled engine
does not support yet is shown as such and not offered.

## Follow a pull request after delivery

Where a repository allows it, **Review authorization** for a new job also offers **After delivery
(optional)**: corrections of failed CI checks, revisions trusted reviews ask for, how many rounds
and for how long. The system dialog names the budget before anything is recorded.

A delivered job then shows **After delivery**: its checks as the engine classified them (failed and
unfinished checks by name), the budget's rounds and launches, its expiry, and each round's job. A
failed check appears in Overview as **See checks**, unless a round for that head already runs.
**Stop follow-up rounds…** stops new rounds and keeps a queued one from launching; **Resume
rounds…** lifts your stop. A round's own job says which budget authorized it and what started it.
Nothing merges: merging stays yours, on GitHub
([how rounds are bounded](local-dispatch.md#follow-up-after-delivery)).

## Write and publish a specification

**New** (top right, or **Cmd/Ctrl+K** › New specification) opens the editor. Choose the repository,
a starting text, the ticket and the title, and write in Markdown with the preview beside it (in a
small window, switch between **Write** and **Preview**). The draft is kept on this computer as you
type; files to attach are chosen again in each session.

1. **Review publication** asks the engine for a dry run and shows what GitHub will receive: the
   repository, whether it opens or replaces an issue, the ticket and the specification's digest.
   The repository's own ticket pattern and its `issues:create` capability are checked here.
2. **Publish…** opens a system dialog with the same facts. Publishing does not approve or start
   anything: if the dispatcher routes the repository, the job appears in Overview for you to
   authorize. If the repository requires the owner's grant for publications, the review shows the
   template to sign (`comforge grant sign - --grant FILE --key FILE`) and a field for the result.
3. **Add files…** uses the system's file dialog. After publication, **Review attachments** shows
   each file's SHA-256 and where it is stored, and **Attach…** confirms it. Attaching needs the
   `artifacts:write` capability and operator authorization mode.

If the answer to a publication is lost, the window says the outcome is unknown. **Check GitHub**
runs the dry run again: the same text is found if it was published; nothing is sent again by itself.

In a repository that authorizes with owner grants (cli 0.27.0+), reviewing attachments also
shows the grant template for exactly those files on that issue. Sign it with `comforge grant sign`
on your own machine and paste the signed grant; **Attach…** waits for it. It authorizes that one
attachment and nothing else; it is not a repository setting.

## Follow an execution

**Executions** lists every job; open one to see its execution. Each stage has its state and, when
you choose it, what the record says about it: the exact reason where the job stopped, what may be
done next, and its source (a recorded event, the queue's summary or the job record) with its time.
Choosing a stage only reads; the job's one action stays on its banner, and anything that changes
an authorization still asks in a system dialog. The Agent stage lists every recorded attempt with
its agent, and a handoff only where a later attempt was run by a different agent.

From Studio 0.1.13, under the job's title you see **who acts on it now**: the coding agent with its
attempt, the dispatcher, the repository's validation, or you. Under it, what was handed over is
drawn as a line: the source on the left, the receiver on the right, and the thing passed between
them. It is at the receiver when it was passed on, before a named boundary when something stopped
it, and still at the source when it is only what comes next. **Start not confirmed** means that the
dispatcher recorded a launch and no agent process yet: the specification stays with the dispatcher
until the process is recorded. A pull request that waits for you carries no tick, since it is
neither approved nor merged. **About this actor** opens where each of these was read from: the client as recorded or as
configured, the model as approved, the attempt, the source and its time.

Only a coding agent that was recorded at work has the robot's face, in its runner's colour (Claude
Code, Codex, OpenCode, or another runner under its own name). The checks on this computer, the
dispatcher and Studio's own guidance are tiles without a face and say "not AI"; you are a round
tile. Before a launch no agent is shown, and the configured one is named as "configured · not
started". A face is never a sign that an agent is installed, online or using a given model. The
same is true on every screen: a quick audit, a rule, a search and a check are never drawn as an
agent. When a job's record changes while you watch, the step plays once, a question rising to you and a failed check coming back the other way, in at
most half a second; a reload, an out-of-date read and a window you come back to move nothing. When
the queue cannot be read, a job that was running says "Out of date" and when it was last read. A delivered pull request whose checks are pending or cannot be judged is not shown as
done, and a stage in progress while no dispatcher listens says it is not advancing.

What is happening and the one action you can take stand right under the stages; where each fact was
read from is under **Where this comes from**. Below, one inspector holds the rest of the job, one tab at a time, and keeps the tab
you chose for each job: **Activity** (the dispatcher's journal as a log, oldest first: who acted,
when and in which attempt, repeated events counted on one row; it follows new rows only while you
are at its end, and **Jump to latest** brings you back), **Checks** (validation, the pull
request, its head, the checks and cleanup, each on its own), **Evidence** (what each piece is
worth: verified at the exact head, not run or incomplete, failed, for another head, a protected
or a same-user tool record, not observed, or only what the agent says of itself), **Files** and
**Details** (the job's identifiers, its authorization and the end of the agent's output).

When the agent asks a question, the question is the call to action: its words (untrusted text),
the job, attempt and request it belongs to and when it expires, and one answer field. The answer
is kept if you open another job and come back, Cmd+Enter (Ctrl+Enter) sends it once, and a newer
question never takes it without you choosing to answer that one. If no reply comes back after you
send, Studio says it does not know whether the answer arrived and does not send it again by itself.

**Overview** has one row per repository: who is recorded working now (never the agent that is only
configured), the job to look at first, and how many jobs need you, are working, waiting, stopped or done;
a count opens **Executions** showing only those jobs. What needs you is grouped by kind, a few
rows each.

**Workflows** shows the lifecycle every job follows for one repository as a lane of stages, each
with a short label and how many jobs are at it; choose a stage to see who or what decides it, what
the repository's configuration says about it (names only), and the jobs at it with their agents. It changes nothing; a repository's agent, permissions and
follow-up are changed under **Repositories**.

### View a job's files

**Files** lists the specification issue's and the pull request's artifacts when you open the tab
(nothing is downloaded to list them), filtered by kind or name, as a list or a gallery. Each row
says what the file is worth: a trusted manifest, superseded, expired, revoked, untrusted, or an
attachment a person dropped into the issue with no manifest (never verified, never read here).
Opening a file reads it through `comforge artifacts get`, which checks it against its manifest,
and Studio checks the bytes twice more, natively and in the window (size, SHA-256 and a type the
bytes do not contradict), before it shows anything.

The file fills the viewer. One toolbar has its name, whether it is verified, zoom, previous and
next, **Save a copy**, its issue or pull request on GitHub, and **Details and provenance** (I): the
commit, publisher, full SHA-256, visibility and retention. The job's other files are a list beside
it, inputs and outputs apart, which you can filter or close.

| File | How it is shown |
|---|---|
| Image | fitted to the window; zoom with + and −, 0 fits, drag or scroll to move |
| HTML mockup | a picture at a window's, a phone's or a long page's size: nothing in it runs, loads or can be used; its outline and its source are one choice away |
| PDF | page by page, read only: its links, forms, attachments and scripts do not exist here |
| Recording | a player with its controls, from memory; a format this computer cannot decode says so |
| Markdown, JSON, logs, diffs | text; an SVG is shown as its source |
| Anything else | not opened: save a copy and open it with an application you trust |

A large file shows its size while it downloads and its progress while it is read; **Cancel** ends
the transfer and keeps nothing. Previews stop at 5 MB for text, 20 MB for images, 50 MB for PDFs
and 100 MB for recordings; any file up to 100 MB, the published CLI's own limit, can be saved.
**Save a copy** asks where in a system dialog, writes a private temporary file beside it while
checking the digest, and only then gives it the name you chose: a save that fails leaves what was
there. Fetched files live in a private directory that is emptied when you close the viewer and when
the application ends.

Arrow keys move between files and Escape returns to the row you opened. A file whose listing later
says it is revoked or expired is let go, never shown again. A matching checksum says who published
the bytes, not that they are safe to run. Workflow rows have the same **Files** entry.

## Audit a repository's health

**Repository Health** shows what one commit's checks found, with evidence, and what was not checked
([how audits work](audit-repository.md)). It needs Studio 0.1.10 or later.

1. Choose **Run quick audit** for every fixed check at the present commit, or **Choose checks** for a
   part of them or a deep audit. The buttons on a repository's tabs and in Knowledge preselect their own
   category. A folder that is not routed can be audited too.
2. Under **Choose checks**: the categories, and **Quick** (fixed checks) or **Deep** (also an agent that can only read a
   copy of the commit). The panel shows the commit, what will be read and which checks cannot run. A
   deep audit is confirmed in a system dialog.
3. Choose a finding for its lines, why it matters and a suggested change; the arrow keys go through the
   list. Filter by severity, category or words. **Copy evidence** copies it with its commit. **One at a
   time** shows the filtered findings one by one, without the list.
4. Choose **Draft specification**, or select several and **Draft from selection**. Edit the draft, then
   continue to **New specification**, where publishing is reviewed and confirmed as usual. It authorizes
   no work. In a folder that is not routed the draft stays on this computer. An edited draft is still there
   if the window reloads; closing the application discards one that you did not continue with.
5. After the work is delivered, audit again and compare the two under **History**.

An audit goes on when you leave the screen, and closing the application ends it. While one runs, another
audit and the architecture view wait: Studio says so instead of queueing them.

## Continue a stopped job in your own terminal

On a blocked or failed job, **Continue manually…** shows the checkout, its head, uncommitted changes and
the prompt for Claude Code, Codex or another agent. **Take over…** asks in a system dialog. Then copy the
prompt, work and commit in your terminal, and choose **Return to the dispatcher…**. **Retry** verifies
your commits without another launch
([what is checked](local-dispatch.md#continue-a-held-job-in-your-own-terminal)).

**Save context pack** writes the same facts to a file, without this computer's paths.

## Choose a model when you approve

**Agent and model** on the approval screen offers the models your configuration allows, with an estimate
of the starting context. The expected total appears only after five comparable launches
([details](local-dispatch.md#choose-the-model-for-one-launch)).

## Search knowledge

**Knowledge** (in the command palette, ⌘K or Ctrl+K, and a repository's Governance tab) searches the committed decisions, reports and guides of up to three repositories,
each read on its own, routed or only opened from a folder. Each repository says whether its index is current; only a current index can
be cited. Open a result to read its sections (shown as plain text: repository text is never an
instruction) and **Add to draft** to cite a section in your specification draft with its path,
lines, commit and content id. Nothing here writes to a repository except **Rebuild index…**, which
rewrites the derived index file after you confirm.

## Notifications and activity

- **Toasts** (bottom right) say what just happened; errors stay until you dismiss them.
- **Activity** (the bell) is the recent history: what the dispatcher recorded and what you did in
  the window. Marking an entry read changes nothing about a job.
- **System notifications**, while the window is in the background, for approvals, questions,
  stopped jobs and a runtime that stopped: on by default. A draft pull request ready for review,
  a completed job and an available update are optional. By default a notification names nothing
  ("A job needs your approval"); turn on **Name the repository and issue** to see more.
  Bringing the window forward opens the job a notification named.
- **Settings → Notifications** holds the categories, as switches saved when you change them
  (what needs you, then what is optional), and **Send a test notification**. If nothing
  appears, the system is holding it back: check its notification settings or Focus.

## Verify the installation and the runtime

```sh
"/Applications/Comforge Studio.app/Contents/MacOS/comforge-desktop" --self-check
comforge dispatch status --json
```

The self-check exits 0 with `"ok":true`. While the application listens, the CLI's own status,
read from the same state, shows a fresh heartbeat (`"stale":false`): the application and the CLI
see one dispatcher, not two.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "an audit is running" when you plan another or open Architecture | they share one engine process, and a second request must not end the audit (since 0.1.12) | wait for it, or cancel it |
| Knowledge says a folder's Git configuration "names a program" | Git would run it (`core.fsmonitor` or a content filter) while the folder is searched, and a folder that was only opened must run nothing | look at `git config --local --list` in it; remove the entry if it is not yours. A repository you routed to the dispatcher is searched as before |
| Architecture says that `rust-toolchain.toml` "names a Rust toolchain by its path" | reading the crates would run that toolchain, and a folder that was only opened must run nothing | nothing is wrong with Studio; read the file before you build that repository |
| Activity Monitor or `codesign -d --entitlements -` shows `allow-jit` on `comforge-runtime` | since 0.1.12 the bundled JavaScript runtime may compile to machine code; the application itself holds no entitlement | nothing. If any other part of the bundle has one, the build is not ours: do not run it |
| The window is completely blank (0.1.6, 0.1.7), about ten seconds after it opens | a job in the queue whose launch was refused; the window read its finding wrongly (fixed in 0.1.8). The dispatcher and its jobs are not affected | [update by hand](#upgrade-uninstall-and-roll-back) to 0.1.8 or later. To work in the meantime, use `comforge dispatch status` in a terminal |
| Readiness says **Unknown** with "that is not a read operation of this application" (0.1.6 to 0.1.8) | the application refused a read of its own window; the repository is not the cause (fixed in 0.1.9) | update. Until then, `comforge dispatch readiness --repository <key>` in a terminal says it |
| "Studio could not draw this window" or "This screen could not be drawn" | a defect in the window, contained; no job was changed | **Try again**, then **Reload interface**. If it comes back, **Export diagnostics** and attach the file to a bug report |
| The window loads again by itself, or Studio asks whether to load it again | its page process ended or stopped answering; Studio loads it at most three times in ten minutes | nothing to do the first time. If it repeats: tray icon → **Export diagnostics**, then **Reload window** |
| "the bundled engine does not match this build" (`engine-integrity`) | a file inside the application was changed, added or removed | reinstall the application from a verified download |
| `engine-version`, `engine-protocol` | the bundled engine is not the release this build pins | reinstall; do not replace files inside the application |
| Start refused with `doctor-failed` | a readiness check failed (an agent not signed in, a checkout that is not a Git repository) | fix what the listed check names, run the readiness check again |
| `policy-invalid` | the policy engine cannot parse the draft | fix the values it names; nothing was written |
| `policy-stale` | the policy file changed after the preview | preview again |
| The GitHub sign-in "did not finish" | it was cancelled, refused or took longer than 15 minutes | start it again, or run `gh auth login` in a terminal |
| "a dispatcher started outside this application is already running" (`runtime-external`) | `comforge dispatch watch` or a scheduler runs on the same state | stop it there; the application observes it and can pause it, never stops it |
| `runtime-still-draining` | a previous session's runtime is finishing its jobs | wait; it stops by itself |
| 0.1.4 or 0.1.5 says "Started outside this application" for up to 15 minutes after you stopped the dispatcher | its own dispatcher's last heartbeat was taken for another runtime's (fixed in 0.1.6) | in 0.1.6 the application's own last heartbeat never counts as another runtime; until then, wait, or quit and reopen once the heartbeat is stale |
| `runtime-unverified`, "Another runtime may be running" | a recent heartbeat whose writer this computer cannot check (another host or user) | stop that dispatcher where it runs, or wait until its heartbeat is stale; nothing here starts a second one |
| 0.1.4 or 0.1.5: **In force now** says "save a configuration first", **Run doctor** fails, although you saved | those versions asked the engine for the repository by its GitHub name; the engine names it by its configuration key (fixed in 0.1.6) | update; nothing in your configuration needs changing |
| Every value says **No value stored** (0.1.4, 0.1.5) | one value the credential store refused to read hid the state of all of them; the stored values are where they were | in 0.1.6 each value says **Available**, **Missing value** or **Unreadable**; unlock the keychain or allow Comforge Studio for an unreadable one, and **Resolve** a missing one. Nothing is reset |
| "the configuration changed since you opened it" (`config-stale`) | the file was edited elsewhere | reload, review the difference, save again |
| "that is not the preview you reviewed" (`plan-stale`) | the repository or a file changed after the preview | preview again |
| macOS: "is damaged and can't be opened" | the bundle's signature is broken: version 0.1.0's disk image (a packaging defect), or a changed or incomplete download | install 0.1.1 or later from a verified download; do not bypass the warning |
| macOS: "could not verify … is free of malware" at the first open | the build is not notarized | verify the checksum, then **Open Anyway** under Privacy & Security ([install](#1-install-and-check-the-application)) |
| Updates: "The download was refused: its signature did not verify" (`update-signature`) | the update archive is not the one the release signed, or the feed paired a version with another version's signature | nothing was installed; check again later, and install by hand from the release page if it repeats |
| Updates: `update-unreachable`, `update-feed-invalid` | the feed or the download could not be read | check again when you are online; nothing was changed |
| Updates: `update-deferred` | the dispatcher is listening or a job is running | stop after active jobs, then install |
| 0.1.3 or 0.1.4 closes when you choose **Check for updates** | a defect fixed in 0.1.5: the window's check waited on the updater from a thread that may not | don't use that button in those versions; update another way ([recover from the update crash](#recover-from-the-update-crash)) |
| Updates: "This build carries no update verification key" | a build made without the release key (a CI candidate, a local build) | install a released version |
| The agent or `gh` is "not found" | a windowed application does not inherit your shell's search path | add the program's folder under **Settings → Advanced → Extra program folders**, save, and restart the application |
| No password prompt on Linux | `zenity` is not installed | install it; without a prompt nothing is stored |

Dispatcher refusals keep their own codes: see [errors](../reference/errors.md).

## Upgrade, uninstall and roll back

- **Update (macOS, from 0.1.1)**: the application asks `https://comforge.dev` which version is
  current, shortly after it starts and every six hours, and shows **Update** in its title bar when
  there is a newer one. The request sends nothing about you or your repositories. Under
  **Settings → Updates**: **Check for updates**, the release notes, **Download**, then **Install
  and restart…**, which asks you first. An update is installed only if its archive verifies
  against the key built into the application, never an older version, and never while the
  dispatcher is listening or a job is running: stop after active jobs first. You can turn the
  automatic check off, or opt in to downloading automatically and installing when you quit.
  Your configuration, the dispatcher's state and stored secrets are not part of the application
  and are kept. From a terminal, the same check and installation:
  `"/Applications/Comforge Studio.app/Contents/MacOS/comforge-desktop" --update-check` and
  `--update-install`.
- **The rename (0.1.5)**: Comforge Dispatcher Desktop became Comforge Studio. An update in place
  replaces the application where it is, so an installation updated from 0.1.4 or earlier keeps
  the location `/Applications/Comforge Dispatcher.app` with the new name inside it; one installed
  fresh from the 0.1.5 disk image is `/Applications/Comforge Studio.app`. Both keep the same
  identity (`dev.comforge.dispatcher`): the same preferences, stored secrets, update key and
  update feed, and the system's approval of the application. Do not keep both: if you installed
  0.1.5 fresh beside an older copy, quit both and delete `Comforge Dispatcher.app`. On Linux the
  `comforge-studio` package replaces `comforge-dispatcher`. Downloads keep their
  `comforge-dispatcher-` file names, and the dispatcher, the CLI and every command keep theirs.
- **Update by hand** (version 0.1.0, which has no updater; Linux; or when an update fails): stop
  listening, replace the application with the newer one from a verified download, run the
  self-check.

### Recover from the update crash

In 0.1.3 and 0.1.4, **Check for updates** in the window closes the application. Update another
way; each leaves your configuration, the dispatcher's state and stored secrets as they are:

1. **Wait for the automatic check.** It runs shortly after the start and every six hours and never
   crashed; when it offers 0.1.5, install it from the title bar's **Update** chip, not from
   Settings.
2. **Or update from a terminal**, the same check, verification and installation without the
   window (verified on the published 0.1.3 and 0.1.4):
   `"/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop" --update-check`, then
   `--update-install`. Stop the dispatcher first; the installation is refused while it runs.
3. **Or install by hand**: download the 0.1.5 disk image from the release page, check its SHA-256
   against `SHA256SUMS-aarch64-apple-darwin.txt` on the same release (`shasum -a 256 <file>`), and
   replace the application.
- **Roll back**: install the previous version the same way. It reads the same configuration and
  state; a newer engine's records stay readable by the release that wrote them.
- **Uninstall**: stop listening and delete the application (Linux: remove the package with your package manager).
  Your data stays by default. To remove it too: the preferences and profile lock
  (`~/Library/Application Support/dev.comforge.dispatcher` on macOS,
  `~/.config/dev.comforge.dispatcher` on Linux), the secrets the application stored (service
  `dev.comforge.dispatcher` in the credential store), and, only if you no longer use the
  dispatcher at all, its configuration and state.

## Release

A release starts from a release intent: `apps/desktop/release.json` names the version, a summary
and the changes. The commit on `main` that changes that file releases the version, once CI passed
for exactly that commit. Nobody pushes a tag: `desktop-release.yml` plans the release without a
secret, builds and tests each target in the protected environment `comforge-desktop-release`,
stages a draft on the exact commit, reads it back, publishes it, and then checks the tag and
every public download without a credential. A pull request, a fork, a failed CI run, a commit
without the intent or a version that already exists releases nothing
([decision 0016](../decisions/0016-desktop-release-and-updates.md)).

What a build is called is what was verified of it:

| Platform | Build | File name ends in | What it means |
|---|---|---|---|
| macOS (Apple silicon), supported | signed and notarized | `.dmg` | an Apple Developer ID signature and a notarization, both verified before publication |
| macOS (Apple silicon), supported | ad-hoc signed | `-adhoc-preview.dmg` | the bundle is sealed, so it opens; no Apple identity and no notarization, so macOS asks first |
| Linux (x86-64), preview | no code signature | `-preview.deb`, `-preview.AppImage` | verify by checksum; built, tested and smoke-tested, not yet verified in use |

The release is a pre-release while the macOS build is not notarized, or when no supported
platform is present; a preview platform alone never makes it one. Each release carries its
checksums, a bill of materials, the record of the installed-image check, and, for macOS, the
update archive with its signature.

Two different signatures are involved, and neither stands in for the other. Apple's code
signature is about macOS opening the application. The update signature is the project's own: an
installed application accepts an update only if its archive verifies against the public key
compiled into that application.

The update feed is advanced last, by a person: the release carries
`desktop-release-<version>.json`, and the website serves the feed from the newest record
committed under `releases/desktop/`. Until that commit is merged, installed applications are
offered the previous version.

### Owner setup, once

1. **The update key.** On your own computer, not in CI and not through an agent:
   `bunx tauri signer generate --write-keys ~/.comforge/desktop-updater.key`, with a password.
   Put the private key file's content and its password in the environment
   `comforge-desktop-release` as `TAURI_SIGNING_PRIVATE_KEY` and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Commit only the public key (`.key.pub`, one line) as
   `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`, replacing the marker.
   Never paste the private key into an issue, a pull request, a chat or a log.
2. **Back the key up**, encrypted, somewhere that is not this repository or GitHub. Without it no
   installed application can verify another update. To rotate, release a version that carries
   the new public key while it is still signed with the old private key; after that, sign with
   the new one. If the key is lost, publish with a new key and tell users to install that release
   by hand once.
3. **The environment.** `comforge-desktop-release` is restricted to `main` and, if you want an
   approval before each release, has you as its required reviewer. It holds the release
   credential the publication uses (`COMFORGE_APP_ID` with `COMFORGE_APP_PRIVATE_KEY`, or
   `COMFORGE_RELEASE_TOKEN`).
4. **Apple, optional.** With `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
   `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` in the environment
   the macOS build is signed with your Developer ID and notarized. Without them it is signed ad
   hoc. If they are present and signing fails, the release fails.

### Release a version

1. In one pull request: raise the version in `apps/desktop/package.json`,
   `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.lock`, name it in
   `apps/desktop/release.json`, and add its `## <version>` section to
   `apps/desktop/CHANGELOG.md`. `bun test --isolate scripts` in `apps/desktop` fails when they
   disagree.
2. Merge it. When CI passes for the merge commit, the release runs by itself; if the environment
   has a required reviewer, it waits for your approval.
3. Open a pull request that adds the release's `desktop-release-<version>.json` as
   `releases/desktop/<version>.json`. Merging it puts the version on the website and in the
   update feed.

### Retry and recover

| What happened | What to do |
|---|---|
| The plan says the update key is not provisioned, or the build says the signing key is missing | finish the owner setup; then run the workflow by hand with the intent's commit as `sha` |
| A build or a test failed | fix it in a new pull request with a new version: a version is released from one commit |
| An upload stopped half way | re-run the failed jobs of the same run: files already there with the same bytes are kept, missing ones are uploaded |
| "the release holds other bytes" | a draft from another build exists; delete that draft yourself, then re-run |
| The public check after publication failed | read its message; nothing was deleted. Withdraw a wrong release yourself, and do not commit its record, so the feed never offers it |

Rehearse the update path between two packaged builds with a throwaway key, without publishing
anything: `bun scripts/update-rehearsal.ts` in `apps/desktop` (macOS, about ten minutes).

## Next steps

- [Run a local agent dispatcher](local-dispatch.md): the configuration, isolation and recovery
  the application drives.
- [Set up Comforge in a repository](../getting-started/onboarding.md): the onboarding the
  Governance tab previews.
- [Why the application is a shell around the published dispatcher](../decisions/0015-dispatcher-desktop.md).
- [How it is released, sealed and updated](../decisions/0016-desktop-release-and-updates.md).
