# Blind review: MCP App visual and accessibility (final, from screenshots)

Reviewed commit `4264d49a6abe520e27e75bca40c5d582b9fee323`. An independent subagent on the owner's subscription (no paid API), read-only, briefed with the scope and files only, not with the author's conclusions. Recorded verbatim; only local paths are replaced by `<checkout>`, `<scratch>` and `<home>`. What was done about each finding: [the report](../../../docs/reports/mcp-modernization-001.md#revision-2-owner-revision-comment-of-2026-12-14).

---

Review of the MCP Apps review dashboard View (@comforge/mcp, checkout comforge-mcp-modernization-001 at 4264d49). Read-only: I looked at the 4 screenshots and results.json, then read view.ts, view.css, viewHost.ts and viewCheck.ts. I computed contrast ratios from view.css with a scratch script (<scratch>/review-final-app/c.py). Nothing in the repository was changed.

Overall: the hostile-content handling holds. Nothing in any screenshot is rendered as markup, and the U+202E override is shown as escaped text, not obeyed. Every text and badge colour passes WCAG AA in both themes. The real weaknesses are in what the page tells a reviewer at a glance (findings 1–5) and in what the automated checks would let a regression through (finding 14).

FINDINGS

1. MEDIUM: An untrusted review's positive verdict looks as strong as the usable one, and green dominates a row that is not usable.
   - Where: all screenshots, Advisory reviews, row 1 ("mallory · no_blocking_findings"); view.ts:176-177.
   - Consequence: the mallory row shows the same verdict text in the same weight and colour as the usable bot row, next to a green "integrity verified" pill. A skimming reviewer sees "no_blocking_findings" plus green and can take the untrusted copy as a clean review. The only negative signals are an amber "not usable" pill and an amber "untrusted author" pill.
   - Fix: render rows that are not usable in muted text, or prefix their verdict with "claims:". Show integrity in green only when the whole row is usable; otherwise use neutral.

2. MEDIUM: "not usable" never states its reason, and every cause gets the same amber colour.
   - Where: view.ts:175 (`badge(usable ? "usable" : "not usable", usable ? "current" : "stale")`).
   - Consequence: a tampered copy (integrity mismatch), an untrusted author and an older head all show the same amber "not usable". Tampering, the most serious case, gets the same primary signal as "outdated". The reviewer has to work out the reason from three secondary pills.
   - Fix: name the first failing condition in the badge ("not usable: tampered", "…: untrusted author", "…: other head") and use the error colour for a mismatch.

3. MEDIUM: Only the PR title is labelled untrusted, and that label is weaker than the text it labels.
   - Where: header "Untrusted:" (view.ts:55-58; .label is 12px muted at view.css:97-100). Unlabelled untrusted fields: check names, author logins, verdicts, file paths, base ref, artifact filenames.
   - Consequence: author logins, check names, file paths and artifact filenames are just as attacker-controlled but look identical to text the View itself wrote. Artifact filenames even sit next to a green "trusted publisher" pill. The "Untrusted:" label is smaller and lighter than the 14px title after it, so the emphasis is inverted.
   - Fix: give all untrusted text one visual treatment (for example a subtle dotted underline or tinted background on the bdi, with a legend line). Make the label at least the same size and colour as the text it qualifies.

4. MEDIUM: You cannot see at a glance which artifacts belong to the shown head, and "current" means two different things.
   - Where: Artifacts rows (view.ts:331-350).
   - Consequence: whether an artifact is at the shown head is shown only as grey text ("at the shown head" vs "at commit abc…"). An artifact with no commit shows nothing at all. Meanwhile the "latest version" pill (supersession) looks like a currency signal. An artifact from an older head therefore reads as "trusted publisher · latest version" with no warning. The fixture never exercises this: every artifact is at the head.
   - Fix: add a pill for the commit relation ("shown head" neutral / "other commit" amber / "commit unknown" amber), matching the reviews section. Rename "latest version" to "not superseded".

5. MEDIUM: Superseded versions of one artifact get identical accessible names, which also breaks focus restore.
   - Where: view.ts:312 (`aria-label: Preview ${filename}`) and view.ts:433-450 (focus restored by matching aria-label).
   - Consequence: superseded versions usually share a filename. Their buttons then all read "Preview x.png", so screen-reader users cannot tell them apart. After a re-render the focus loop runs to the end, so focus lands on the last button with that label, not the one the user was on.
   - Fix: make the name unique, e.g. "Preview x.png, sha256 1a2b…, superseded", or use aria-describedby pointing at the row. Restore focus by artifact id (a data attribute), not by label.

6. MEDIUM: The preview appears far from the control that opened it.
   - Where: narrow screenshots, bottom; view.ts:355-360 (status and preview are placed after the whole list, up to 50 rows).
   - Consequence: at 360px the preview for the first artifact appears about 2,000px below its button. A keyboard user must Tab through every remaining Preview button to reach the focusable <pre>. aria-controls is not announced by most screen readers.
   - Fix: render the preview directly after the selected row. Alternatively, move focus to the preview region (tabindex=-1) once a preview is shown, or add a "Go to preview" link in the status line.

7. MEDIUM (wording, server-side): gone.txt is refused for the wrong reason, and the list still calls it the latest version.
   - Where: results.json previews."gone.txt"; viewHost.ts:378-380 deletes the release asset.
   - Consequence: the bytes were removed, but the status says "stored for writers (a draft release): reading it needs push access; ask the publisher to publish it". The listing still shows "trusted publisher · latest version". The reviewer is sent after access they do not need for an artifact that no longer exists.
   - Fix: distinguish "asset missing" from "draft release" in the artifact read error mapping. Tighten the check, which today accepts any message matching /^gone\.txt: /.

8. LOW: Status changes are not reliably announced.
   - Where: view.ts:385 then view.ts:434; error paragraphs at view.ts:160, 297 and 437.
   - Consequence: "Reading the pull request…" is a role=status that the final render replaces, so finishing loading is never announced. The artifact status region is recreated on every render; a live region inserted with content is often not announced. Errors from a failed section read (class "error", no role) are silent.
   - Fix: keep one persistent live region outside #app and write "Loaded: N reviews, N files, N artifacts" or the error into it. Give section errors role="alert", or mirror them into that region.

9. LOW: The dashboard never names the repository.
   - Where: header, view.ts:109.
   - Consequence: "Pull request #100" is ambiguous for anyone working across repositories. target.repository is known but not shown.
   - Fix: "acme/widgets #100" in the h1.

10. LOW: The word "verified" covers several unrelated facts.
    - Where: view.ts:153, 177, 278, 347-348; view.css:109-113.
    - Consequence: the same s-verified green and wording cover the review digest ("integrity verified"), the artifact bytes ("sha256 verified"), trusted author and trusted publisher. "head unverified" (meaning the review's head claim cannot be checked) can be misread as the PR head being unverified. The artifacts note says a verified hash does not say "who made them", while a green "trusted publisher" pill on every row does say who. Readers will merge these meanings.
    - Fix: keep green for integrity and hash only; show trust as text, e.g. "author: trusted (bot)" in neutral. Rename "head unverified" to "head claim unchecked".

11. LOW: Bidirectional handling is complete for control characters but not for natural RTL text or invisible characters.
    - Where: view.ts:42-52 (bdi with no dir attribute, which behaves as dir=auto).
    - Consequence: a path or check name that starts with a Hebrew or Arabic letter becomes an RTL isolate, so its "/"-separated segments display in reverse (logical "א/src/a.ts" shows as "src/a.ts/א"). Zero-width and invisible characters (U+200B, U+2060, U+FEFF, U+00AD) are not escaped, and look-alike author logins are not flagged. Separately, the escape notation "[U+202E]" is plain text, so an attacker can type it literally and fake an escape.
    - Fix: use dir="ltr" on bdi for paths, refs, filenames, check names and logins (keep dir=auto for the title and verdict prose). Escape the invisible characters as well. Style escapes as a distinct element (class plus outline) so they cannot be forged with text.

12. LOW: Pressed and focused buttons look alike, and Preview buttons jump around at narrow width.
    - Where: view.css:170-178; narrow screenshots, Artifacts.
    - Consequence: the pressed state (blue border, bold) is close to the focus ring (blue outline). After tabbing on, the previous button still looks focused. At 360px the Preview button lands sometimes on its own line and sometimes at the end of the badge line (expiring-log.txt, gone.txt), so it is a moving target.
    - Fix: show pressed with a non-blue cue (filled background, or "Previewing" text). Put the button in a fixed slot (for example its own flex row aligned to the end) at narrow width.

13. LOW / INFO: a few smaller issues.
    - The "failing" count is `failing.length`, not `counts.failing` (view.ts:139). If the server ever caps the list, the count is wrong.
    - "Live from comforge_pr" suggests the page auto-updates; it is a single read. Prefer "Read from comforge_pr at …".
    - A full SHA is only in the `title` attribute (view.ts:63), so keyboard and touch users cannot reach it.
    - Revoked artifacts get the same amber as expired ones (view.ts:350); revoked should use the error colour.
    - Light muted text (#64748b) on the section background is 4.55:1, which passes but has almost no margin. Any token tweak will fail AA.

14. MEDIUM: Gaps in viewCheck.ts, i.e. regressions that would still pass.
    - a. State colours are never asserted, only textContent. Turning "not usable" or "integrity mismatch" green would pass. "checks state" passes on the substring "failing", which also matches "1 failing", so dropping the badge passes too. Fix: assert the badge classes per row.
    - b. Markup-injection detection only counts `main img, main svg` (before previews) and `script`. An injected <a>, <iframe>, <form>, <style> or <meta> passes. Fix: assert that every element under main has a tag from an allowlist, or that hostile strings appear only as text nodes.
    - c. Isolation is checked as `bdi count >= 10`, so removing bdi from one field passes. The bidi assertion covers only Changed files. Fix: assert per field: title, check names, author, verdict, base ref, artifact filename.
    - d. The fixtures have no hostile author login, verdict, base ref or artifact filename. They have no natural-RTL or zero-width strings. They never exercise these states:
      - untrusted publisher or author_not_verified;
      - revoked or superseded artifacts;
      - an artifact at another commit;
      - duplicate filenames;
      - the 50-item truncation ("x of y shown");
      - review pagination;
      - a reviews or artifacts read that fails.
    - e. Theme: the browser context's colorScheme always matches the host theme. A broken data-theme path, or the two duplicated dark-token blocks drifting apart, is hidden by the prefers-color-scheme fallback. Fix: run once with the host theme opposite to the OS scheme.
    - f. Focus: only `outlineStyle !== "none"` on a programmatically focused button is checked. Not checked: outline contrast, Tab order, the focusable <pre>, focus restore after a re-render, and the duplicate-name case.
    - g. Live regions: nothing checks that a status update happens in a region that existed before the change, or that section errors are announced.
    - h. Narrow layout: only document-level scrollWidth is checked. Reading order, element-level clipping and button placement are not.
    - i. The empty (101) and moving-head (102) fixtures are checked by text only: no axe run, no dark theme, no narrow width, no screenshot. Screenshots capture only the image-preview state, never the red error statuses.
    - j. Error reasons are matched loosely (/^gone\.txt: /, /expired/i), so a wrong reason passes (see finding 7).
    - k. Reduced motion is not tested (low risk: the only transition is a border colour, and it is disabled under reduce).

CHECKED AND SOUND
- Rendering: built with createElement and textContent only; no innerHTML or HTML parsing of data. The title, the `src/"><img…>.ts` path, the Markdown <script> and the SVG <script> all show as literal text. SVG is previewed as text, never as an image. results.json shows no dialogs, no console errors, no requests outside the host, and no host-refused calls.
- U+202E: escaped and shown in the check name and the file path, in all four screenshots. The control-character set covers LRE/RLE/PDF/LRO/RLO, LRI/RLI/FSI/PDI, LRM/RLM and ALM.
- Long strings: the unbroken path and the timestamp wrap with overflow-wrap:anywhere, with no horizontal overflow at 360px or 1280px.
- Contrast, light theme (on the section background):

  | Token | Ratio |
  |---|---|
  | Text | 9.90 |
  | Muted | 4.55 |
  | Success | 6.81 |
  | Error | 7.94 |
  | Warning | 6.78 |
  | Focus | 8.34 |
  | Heading | 17.06 |

- Contrast, dark theme (on the section background):

  | Token | Ratio |
  |---|---|
  | Text | 9.85 |
  | Muted | 5.71 |
  | Success | 8.40 |
  | Error | 5.29 |
  | Warning | 8.76 |
  | Focus | 5.75 |
  | Heading | 13.98 |

- All of these meet AA for the 12px bold badges. Button borders meet the 3:1 non-text minimum, and the focus outline is visible against the section in both themes. Every state is spelled out in words, so nothing relies on colour alone; this matters because green and amber are nearly equal in luminance (1.01:1 in light).
- Landmarks and semantics: a single h1; sections have h2 and aria-labelledby; the root is main with aria-busy while loading. Buttons have type, a name, aria-pressed and aria-controls. The image alt names the file and its verified hash. The text preview is a focusable, labelled <pre> that does not announce the whole file.
- Narrow reading order: reviews read badge, author and verdict, then the qualifiers, a sensible order.
- Logic: the usable rule (integrity verified, not stale, reviewed head equals shown head, trusted author) is sound. The head claim is shown as fact only for verified reviews. A newer head is refused, not mixed in (fixture 102). Stale preview replies are dropped, and large and binary artifacts are never read.
- Explanatory notes correctly say that check runs are not merge readiness and that an advisory review is not an approval.
- prefers-reduced-motion disables the only transition.
