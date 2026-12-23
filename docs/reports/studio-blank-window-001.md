# Studio blank window 001: one refused launch took the whole window with it (issue #214)

The owner's Comforge Studio 0.1.7 showed a title bar over an empty dark window: no navigation, no
message, no way back. The cause is one field. When the dispatcher refuses to launch a job, it records
one finding: what was missing and how to fix it. The window read that finding as a list. The exception
froze the first screen, and a few seconds later removed everything from the window. The dispatcher and
its jobs were never affected.

This change reads the finding correctly, makes sure that a failure costs only what failed, and gives a
window that fails anyway a bounded way back.

Specification: issue #214 (digest `83dd464b…`). Base `1b3d4d32`; the released 0.1.7 has the same
application code. Machine: Apple silicon, macOS 26.5.

## What the owner's computer had recorded

The system log of the afternoon of the report (22 December 2026) holds four sessions of the installed
0.1.7 or its predecessor, three of them within three minutes:

| Session | Length | What the log shows |
|---|---|---|
| 13:13:34 | 2 min 31 s | ends as an update's restart does: the next one starts 4 s later |
| 13:16:09 | 75 s | the first screen, a refresh every 4 s to the end, no request that a click would make |
| 13:17:32 | 37 s | the same |
| 13:18:18 | 2 min | some screens opened, then covered, then closed |

No page process ended in any of them, there is no crash record, and the refreshes went on until each
window was closed. So the page was alive and had nothing on it. That ruled out a WebKit crash before
any code was read. The log does not say what was on the screen: that these sessions were the blank ones
is an inference from the closing and reopening, and the reproduction below is the evidence.

## The cause

`comforge dispatch status` gives a refused job `preflight`: one object, or null. `ui/types.ts` declared
a list, and `jobStatus` called `.find` on it for every blocked job. The unit test for that line was
written from the same type, with a list, and passed.

`store.inbox` calls `jobStatus`, and the shell itself reads `store.inbox` for the count beside
**Overview**. So the exception was the shell's, not a screen's:

1. **At the first read** Vue meets the exception while it checks whether the shell must be drawn again,
   and does not draw it. The window stays on its loading rows.
2. **At a read that differs from the last** it draws the shell, the exception comes from the drawing,
   and Vue puts nothing in its place. The window is empty. A status always differs: it holds ages in
   seconds.

This explains "intermittent". It depends on the queue, not on time or luck: with such a job in it, the
window went blank within about ten seconds of every start; without one, never.

The defect came with #206 (`d7a862b8`), so 0.1.6 and 0.1.7 have it. The job's own screen had the same
wrong type and never showed the finding.

| The same build, 0.1.7 | Result |
|---|---|
| the owner's queue, a status that changes as in life | frozen, then empty at the second refresh |
| the owner's queue, the same answer every time | frozen, never empty |
| the owner's queue, the finding as the list the code expected | normal |
| packaged application, a synthetic queue with one refused job | empty from the second look, 8 s in; the page still draws frames ([`before.json`](../../evidence/studio-blank-window-001/before.json)) |

The first three ran the production bundle in WebKit over the owner's own read-only answers, which stayed
on that computer. After the fix the same queue was walked through every screen: 282 checks over 21 jobs
and all their tabs, none empty, no exception.

## What changed

- **The field** has the type the engine writes, and the finding's remedy is shown on the job.
- **A contract with the engine**: `engine/test/statusContract.test.ts` writes a refused job with the
  pinned dispatcher's own store, reads it through the pinned CLI and compares the answer with
  `contract/status-refused.json`; the window's tests draw from that file. A record written by hand
  repeats the mistake it should catch.
- **A failure costs what failed.** An unreadable record is one row that says so. A screen that cannot be
  drawn is a notice, and the navigation stays. A shell that cannot be drawn becomes a page of plain
  elements: **Try again**, **Reload interface**, **Copy details**, **Export diagnostics**
  ([the rules](../contributing/desktop-frontend.md#when-the-window-fails)).
- **The page itself.** Tauri answers the end of a page process by loading the page at once, every time,
  without a limit. `src-tauri/src/window.rs` replaces that with at most three loads in ten minutes, then a
  question. It also asks the page every 10 s what is on the screen, and only a visible window in front is
  judged. No command was added: the native side evaluates one fixed expression.
- **A page that hangs** has its process ended first. The first version only loaded the page again; the
  packaged proof showed that this waits for the process that hangs.
- **A start or a refresh without an answer** no longer stops every later one. Before, a failed first
  call left the window without a refresh for good.
- **A reload only reads.** The place, the inspector's tab and the drafts are kept in the web view's
  session storage. A control that was on its way comes back as "outcome unknown". Files fetched for the
  old page are removed.
- **A local record** of the last 50 events of the window, for the diagnostics export: kinds and places,
  never a message. The crash record of #201 had never been written on a new profile, whose folder did not
  exist; both now make it.

## Packaged proof

`apps/desktop/scripts/recovery-proof.ts` runs the packaged application with a driver (`--features proof`,
which no workflow enables), each scenario with its own home, queue and state, and the network denied.
Real: the bundle, WebKit and its processes, the bridge, the bundled engine and dispatcher. Not real: the
queue, and that the window counts as "in front" although it takes nobody's focus.

| Scenario | Fault | Result |
|---|---|---|
| record | the cause itself, 24 s | drawn at all six looks |
| renderer | the page process killed three times | drawn again after 0.2, 2.2 and 10.1 s, on the same screen; at the fourth, one question |
| | a dispatcher running beside it | the same process, the same engine processes, its state byte for byte the same |
| unresponsive | an endless loop in the page | drawn again after 43 s |
| empty | the page emptied | drawn again after 18 s |
| drawing | an exception in the shell | the fallback within 2.5 s; it stays until chosen; **Try again** draws in 52 ms |
| engine | the engine processes killed, then stopped for 24 s | drawn throughout; "Out of date" while stopped; back by itself |
| suspended | every process of the application stopped for 38 s | the same page, drawn at once, nothing counted as a failure |
| launches | opened and closed eight times | the first screen after 1.7 s, none empty, no process left |
| soak | left open for 14 minutes, looked at every 15 s | drawn at all 56 looks, the same page throughout; the page held 69 MB at the start and 63 MB at the end, the application 91 and 82 MB |

"Drawn" is read from the page, with a check that it draws frames. Two earlier rounds were thrown away for
that reason: nine copies at once drew none, and copies opened behind other windows reported themselves
hidden.

Raw results: [`evidence/studio-blank-window-001/`](../../evidence/studio-blank-window-001/README.md).

Update from 0.1.7: fifteen of fifteen cases of the rehearsal pass between the two packaged builds, with a
key and a feed made for the run.

## Tests

- `ui/test/window.test.ts`: the failure as it happened, then each boundary, the reload, the lost answer.
- `src-tauri/src/window.rs`, `artifactfiles.rs`: the policy over a clock (limits, waits, a hidden window,
  a sleep), the record, the files of an old page.
- `e2e/app.spec.ts`, in WebKit and Chromium: the refused job over several refreshes; the fallback in both
  themes, by keyboard, without an accessibility violation.

The browser suite ran once as a whole: 258 passed, and two tests timed out because the computer slept for
seven minutes during them. Both passed when run again. A first soak of 20 minutes failed for a reason of
its own: the proof's driver closes the application after 15.

## Release

Studio 0.1.8 was published on 22 December 2026 from `d6fa7fbb`, the merge of #215, as
[`desktop/v0.1.8`](https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.8): a
pre-release, signed ad hoc and not notarized, as before. Its four installers were downloaded and match
the release record and both checksum files. The record is `releases/desktop/0.1.8.json`; the website's
download and the update feed follow it. The captures and the tour on the website are still those of
0.1.7: the screens they show did not change.

The first CI run of #215 failed on Linux: helpers that only macOS uses were unused code there. They are
now built on macOS only.

## Limitations

- **A real sleep, a locked screen and a closed lid were not tried on purpose.** The suspended scenario
  stops the processes, which is what a sleep does to them, and nothing else that a sleep does.
- **No job ran during a recovery.** The dispatcher in the proof was listening, without network and without
  work. That a reload touches no running job follows from where jobs run, in processes the page does not
  own, and was not observed.
- **A file open in the viewer and an answer being sent** during a recovery are covered by tests, not by the
  packaged proof.
- **Linux was not tried.** There is no event for the end of a page process there: a failure is noticed when
  the page in front does not answer, and the page is then loaded again without its process being ended.
- **The long run is minutes, not a day.** The measurements of a long session belong to #211, which can use
  this script.
- **Ending a hanging page uses a WebKit getter that is not documented** (`_webProcessIdentifier`), called
  only when it exists. Without it the page is only loaded again.
- **0.1.6 and 0.1.7 cannot be repaired from inside** while such a job is in the queue: the window is blank
  before its update button can be used. The [guide](../guides/dispatcher-desktop.md#troubleshooting) says
  how to update by hand.
