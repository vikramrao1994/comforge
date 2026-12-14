# Blind review: MCP App security and accessibility

Reviewed commit `c3df6a49293e824974f63000a35eebb929fa9c96`. An independent subagent on the owner's subscription (no paid API), read-only, briefed with the scope and files only, not with the author's conclusions. Recorded verbatim; only local paths are replaced by `<checkout>`, `<scratch>` and `<home>`, and the ext-apps bridge module's path is spelled out so the repository's disclosure check does not mistake it for a private path. What was done about each finding: [the report](../../../docs/reports/mcp-modernization-001.md#revision-2-owner-revision-comment-of-2026-12-14).

---

## Review of the MCP Apps review dashboard (packages/mcp, commit c3df6a49)

**Overall:** I found no way for untrusted data to become HTML, script, style or a URL in the View. The CSP metadata is correct and is applied to both the resource list entry and the read content. Every call the View makes goes through the same principal, profile and repository checks as any other call.

The real problems are elsewhere:
- **Write tools rely on the host.** The View is kept away from write tools only by host-side `visibility`. The official AppBridge does not enforce it, and I reproduced a View-to-write-tool call through it.
- **Advisory reviews are misleading in two ways.** The dashboard shows only the oldest 10 reviews with no "more" note. It also paints a review green when it shouldn't be trusted.
- **Accessibility and robustness.** There are issues in the live region, overflow and race handling.

I edited nothing in the repository. Scratch files are only under `<scratch>/review-app/`. Existing tests pass: `bun test --isolate packages/mcp/test/apps.test.ts` gives 8 pass, and `bun tooling/apps/buildViews.ts --check` gives "views up to date".

### Findings

**1. Medium (security, defence in depth): the official AppBridge lets the View call write tools.**
- **Where:**
  - `packages/mcp/src/server.ts:524-530` gives write and executing tools `_meta.ui.visibility: ["model"]`.
  - `packages/mcp/test/apps.test.ts:196-210` and `:216-236` test this.
  - `@modelcontextprotocol/ext-apps` 2.0.4 `the bridge module (`app-bridge.js` under `dist/src`)`: when built with a client, `connect()` sets `oncalltool` to forward every `tools/call` to `client.request`. `isToolVisibilityModelOnly` is exported but never applied.
- **Scenario:** a host built the simple way, `new AppBridge(client, …)` exactly as in the test, forwards any View `tools/call` to comforge.
  - Reproduction: `<scratch>/review-app/bridge.test.ts`, run with `bun test --isolate` from the repo root.
  - Setup: principal `read-only + publisher + reviewer`, `apps.reviewDashboard: true`.
  - Calling `app.callServerTool({name: "comforge_publish_comment", …, execute: false})` reaches the handler and returns its own refusal (`config-invalid: discussion comments need a discussion section`), not a visibility refusal.
  - So with a configured discussion section and `execute: true`, a compromised or injected View could publish.
- **Why the test misses it:** the test at `apps.test.ts:205-210` only shows that a read-only principal lacks `comforge_publish_review` (the tool isn't registered). It never checks a View-to-model-only call for a principal that has the tool. The test at `:216-236` checks metadata only.
- **Exploitability:** none today, because I found no injection (see the checked list). The exposure is that a View compromise, or a lax host, gains the principal's write authority. The server cannot tell a View call from a model call.
- **Suggested fix:**
  - Document that the host must enforce `visibility`; the ext-apps default bridge does not.
  - Add a test with a publisher principal that calls a write through an AppBridge which does enforce it (`isToolVisibilityModelOnly`), so the contract is pinned.
  - Consider marking every read the View doesn't need as model-only (see finding 9).
  - Optionally offer a host hook that refuses calls the host tags as App-originated.

**2. Medium (correctness): only the oldest 10 advisory reviews are shown, and nothing says more exist.**
- **Where:**
  - `views/review-dashboard/view.ts:316` calls `comforge_reviews` without `pageSize` or `cursor`.
  - `view.ts:120` ignores `page`.
  - `LIMITS.pageSize = 10` (`packages/mcp/src/contracts.ts:26`); `paginate` is at `results.ts:207-221`.
  - `listAdvisoryReviews` returns reviews in comment order, oldest first (`packages/github/src/reviews.ts:60-121`).
- **Scenario:** a PR with 11 or more advisory reviews (common after several revisions) shows the 10 oldest, all "other head". The review for the current head is on page 2 and is never shown, and no "N of M" note appears. The summary line the server sends is not displayed.
- **Suggested fix:**
  - Pass `pageSize: 50` (the max), or follow `page.next`.
  - Show "X of `page.total` shown" as `renderFiles` does.
  - Or sort newest first and show the newest review per head.

**3. Medium (correctness, trust signalling): a review that shouldn't be trusted is painted green.**
- **Where:**
  - `view.ts:129-137` shows "current head" whenever `!r.stale && reviewedHeadSha === shownHead`, whatever the integrity.
  - `view.ts:139` shows provenance only as small muted text.
  - Per `packages/github/src/reviews.ts:12-23`, the marker is unkeyed. `reviewedHeadSha` is unverified unless integrity is `verified`, and acting on a review needs `verified` AND `trusted_author` AND `!stale`.
- **Scenario A:** any commenter forges a marker naming the current head that fails integrity.
  - The row shows a red "integrity mismatch" next to a green "current head".
  - The green badge comes from an unverified field.
- **Scenario B:** any commenter publishes a protocol-valid review. This is possible because the scheme is unkeyed. The row shows:
  - green "integrity verified"
  - green "current head"
  - verdict `no_blocking_findings`
  - and only a muted `untrusted_author`.

  Two green badges suggest a usable review.
- **Suggested fix:**
  - Compute "current head" only when `integrity === "verified"`; otherwise show "head unverified".
  - Render provenance as a badge (`trusted author` in green, `untrusted author` or `author not verified` in warning colour).
  - Or show one combined state, "usable: verified, trusted, current", that is green only when all three hold.

**4. Medium (accessibility): the preview live region reads out a whole file.**
- **Where:** `view.ts:239` makes the preview container `aria-live="polite"`, and `view.ts:213-221` inserts the full `<pre>` (up to `MAX_TEXT_CHARS = 40_000`, `artifactTools.ts:39`) into it.
- **Scenario:** a screen reader user presses Preview on a text or markdown artifact. The screen reader queues the whole file text, up to 40k characters, and the user can't easily interrupt it before reaching other content. Images also announce their alt text, which is fine.
- **Suggested fix:**
  - Keep a separate small status element (`role="status"`) for "Reading…", "Shown: review-notes.md (2 KB, truncated)" or an error.
  - Put the content in a non-live container. Optionally move focus to the `<pre>` (already `tabindex=0`) or a heading.

**5. Low (robustness, race): `show()` has no generation guard, and `preview()` reads the global `input` when clicked.**
- **Where:**
  - `view.ts:290-334`: there is no request counter for `show`, unlike `preview` at `view.ts:175-179`.
  - `view.ts:182-186` uses the global `input` at click time.
  - `view.ts:336-342` replaces `input` on every tool input.
- **Scenario A:** a host reuses a View for two `comforge_pr` results, PR 1 and then PR 2. If PR 1's three bridge reads finish after PR 2's, `root.replaceChildren` paints PR 1's data over PR 2.
- **Scenario B:** a `ui/notifications/tool-input` for a new call (repo B, PR 2) arrives while PR 1's dashboard is still shown. Clicking Preview then asks for artifact X of PR 1 under repo B, PR 2.
  - It fails safe: either not-found, or the sha check at `view.ts:190` shows "Not shown: the bytes read do not match…", which misattributes a tampering-style message.
- **Suggested fix:**
  - Add a `showGeneration` counter checked after the `Promise.all`.
  - Capture `{repository, number}` in `renderArtifacts`' closure and pass it to `preview`.

**6. Low (security, UX side effect): Preview of a non-image, non-text artifact makes the host mint a download link.**
- **Where:**
  - `view.ts:182-186` calls without `delivery`, so the default is `"image"` (`artifactTools.ts:269`).
  - For a PDF, archive, binary or image over 5 MB, `artifactTools.ts:314-333` calls `access.download(...)`, a host-issued expiring link. On a remote host this may copy bytes to storage.
  - The View discards it and shows "Not previewed here (link)" (`view.ts:224-230`).
- **Scenario:** clicking Preview, which is documented as read-only, creates a download link and a `resource_link` with a URL in the result, for nothing.
- **Suggested fix:**
  - Check `artifact.mime` and `bytes` from the listing first. For anything outside raster up to 5 MB or text, show "not previewable" without calling.
  - Or add a content delivery mode that never mints a link.

**7. Low (correctness): a corrupt raster shows a broken image labelled "verified".**
- **Where:** `view.ts:203-209`, together with `packages/artifacts/src/policy.ts:122-128` (the PNG/JPEG/GIF/WebP decision is magic bytes only).
- **Scenario:** bytes with a valid PNG signature and a garbage body are classified `image/png`, delivered as image content, and fail to decode. The View shows a broken-image icon whose alt text is "x.png (verified sha256 …)", with no visible message.
- **Suggested fix:** add an `img` `error` listener that replaces it with "The verified bytes are not a decodable image."

**8. Low (correctness, completeness): other silent truncation and missing context.**
- **Artifacts:** `view.ts:238` slices to 50 with no "more" note, unlike files.
- **Files:** `view.ts:310-315` doesn't pass `pageSize`, so only 10 files show, with "10 of N shown". That is honest, but there is no way to page.
- **Checks:** the note at `view.ts:109-113` doesn't say commit statuses and required checks aren't read (`tools.ts:501-559`).
  - A PR gated only by status contexts shows `none` / "0 runs" in muted grey, which reads as "nothing to worry about".
- **Integrity colour:** "unreadable" has no colour class (`view.css:104-123`), so it isn't flagged in warning colour.
- **Untrusted text labels:** only the PR title carries the "Untrusted:" label. File paths, check names, branch refs, review authors and artifact filenames, and artifact text previews, are unlabelled.
- **Ambiguous "current":** the artifact "current" badge (`view.ts:255-273`) means not superseded, expired or revoked, but sits beside reviews' "current head". The artifact's `commit` versus the PR head is never shown.
- **Suggested fix:** add "N more" notes, add "commit statuses and required checks not read" to the note, add `.s-unreadable` to the warning set, show the artifact commit, and rename the artifact badge to "latest version".

**9. Low (least privilege): the View can call reads it doesn't need.**
- **Where:** `server.ts:524-530` marks only writes and executes as model-only.
- **Scenario:** the scratch test lists the App-visible tools for a publisher principal:
  - `comforge_capabilities`, `context`, `status`, `evidence`, `issue`
  - `pr`, `prs`, `comments`, `reviews`
  - `artifact`, `artifacts`, `artifact_content`
  - and, where served, the knowledge tools.

  A compromised View reaches all of the principal's readable data (other issues, comments, lifecycle state). The authority is the same as the model's, but larger than the View's four calls.
- **Suggested fix:** when `apps.reviewDashboard` is on, mark every tool except `comforge_pr`, `comforge_reviews`, `comforge_artifacts` and `comforge_artifact_content` as `visibility: ["model"]`. Assert it in a test.

**10. Low (accessibility): overflow at narrow widths and bidi spoofing.**
- **Where:**
  - `view.css` sets `overflow-wrap: anywhere` only on `.grow` (`:142-146`) and `pre` (`:181`).
  - Not covered: the title `<p>` (`view.ts:77`), `base <ref>` (`view.ts:83`, a flex item with `min-width: auto`), the Failing/Pending check name lists (`view.ts:107-108`), provenance and meta spans, and `.error` messages.
- **Scenario A:** a PR title containing a long URL or an unbroken token, or a 200-character branch name, scrolls the View sideways at about 320 px.
- **Scenario B:** untrusted text with U+202E or other bidi controls (titles, check names, paths, refs, authors) can reorder visually. Artifact filenames are already validated upstream.
- **Suggested fix:**
  - Set `body { overflow-wrap: anywhere }`, or apply it to `p`, `.meta` and `.error`, and set `min-width: 0` on row children.
  - Wrap untrusted strings in `<bdi>`, or use `unicode-bidi: isolate` with `dir="auto"`.

**11. Low (accessibility): state, focus and status announcements.**
- **`aria-current` on buttons:** `view.ts:249-251` puts `aria-current="true"` on Preview buttons. That marks the current item in a set, not a pressed or selected control. `aria-pressed` or `aria-expanded` plus `aria-controls` pointing at the preview would be correct.
- **Selection shown by colour only:** the selected state is a border colour change (`view.css:164-166`). The colour itself contrasts well with the background (8.34:1 light, 5.75:1 dark), but use of colour alone should be paired with a text or weight change.
- **Button boundaries:**
  - Button border `#e2e8f0` against section `#f8fafc` is 1.18:1 (dark: 1.41:1).
  - Button fill against section is 1.05:1 (dark: 1.22:1).
  - Buttons are identifiable only by the "Preview" text, a borderline WCAG 1.4.11 case.
- **`pre` focus style:** `pre[tabindex=0]` has no themed `:focus-visible` style, so it relies on the browser default.
- **Loading not announced:** the main "Reading…" and the later full replacement (`view.ts:296`, `:322`) aren't announced; there is no `role="status"` or `aria-busy`.
- **Focus lost on re-render:** a second `show()` drops focus to `body`.
- **Stale "Reading…":** when the repository is missing, "Reading…" stays on screen next to the error (`view.ts:296-299`).
- **Redundant labels:** sections use `aria-label` duplicating their `h2` (`view.ts:66`); `aria-labelledby` is preferable.
- **Suggested fix:**
  - Use `aria-pressed` or `aria-expanded`, plus a text or weight change on the selected button.
  - Use a border colour of at least 3:1 (e.g. `--ui-text-muted`).
  - Add `pre:focus-visible` with the same outline.
  - Add a `role="status"` line.
  - Replace "Reading…" when erroring.

**12. Info (build robustness): case-sensitive script escaping in the bundle builder.**
- **Where:** `tooling/apps/buildViews.ts:53-54` uses `replaceAll("</script", …)` and `replaceAll("</style", …)`, which are case-sensitive, and doesn't guard `<!--`.
- **Current bundle is fine:** exactly one case-insensitive `</script` (the real closing tag, offset 421096 of 421122), one `</style`, and no `<!--`.
- **Risk:** a future dependency string `</SCRIPT` would break the document.
- **Suggested fix:** use `/<\/(script|style)/gi` and escape `<!--`, or assert this in `apps.test.ts`.

**13. Info (tests and test host).**
- **String scan only:** the injection test (`apps.test.ts:60-79`) scans `view.ts` for sink strings. No DOM-level test renders hostile data, and no repo dependency provides a DOM (no happy-dom or jsdom). The hostile title and markdown are checked only by the manual browser host.
- **Hard-coded CSP:** `tooling/apps/hostPage.ts:19-24` hard-codes the CSP instead of deriving it from `_meta.ui.csp`, despite its comment. It doesn't test that metadata becomes a CSP.
- **Local test host:** `tooling/apps/viewHost.ts:253-255` runs `JSON.parse(body)` outside `try`, so a malformed POST causes an unhandled rejection. The body size is unbounded. The Origin check (`:247-251`) skips requests without an Origin header. It is local and 127.0.0.1-only, so impact is minimal.
- **Unnecessary patches:** for reviewer, executor or publisher principals (`DETAIL_PROFILES`, `contracts.ts:895`), the View's `include: ["checks","files"]` call also returns untrusted `patch` text (`tools.ts` `comforge_pr`). The View never renders it; this is wasted transfer only.
- **Missing structured content:** `structured()` (`view.ts:46-56`) reports "the call was refused" when a host drops `structuredContent` but `isError` is false, which is misleading.
- **No refresh:** the dashboard has no refresh control, and "read <time>" is stamped before the reads finish (`view.ts:291`).

### Checked and found correct

**Injection**
- All rendering goes through `el()`, which uses `createElement`, `setAttribute` and text `append` (`view.ts:21-30`). The source has no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`.
- The built bundle (`src/apps/reviewDashboardView.ts`, 421 KB) has none either: no case-sensitive `Function(`, no `fetch(`, `XMLHttpRequest`, `sendBeacon`, `window.open` or `import()`.
- The only `postMessage` is the transport's, to `window.parent`. Incoming messages are source-checked (`n.source !== this.eventSource`).
- Attributes set from data are `title` (sha), `aria-label` (filename) and `alt`, all via `setAttribute`.
- `badge` class names are sanitised to `[a-z-]` (`view.ts:34`).
- No inline `style` from data, and no `<a href>`; the PR url and comment urls are never rendered, so there is no `javascript:` vector.
- The only URL is a `data:` URL for the image:
  - its MIME is limited to the `RASTER` allowlist of PNG, JPEG, GIF and WebP (`view.ts:16`, `:203`);
  - the server's MIME comes from magic bytes, never the file name (`packages/artifacts/src/policy.ts:171-195`);
  - SVG, HTML and JS are `active` and are delivered only as text (`policy.ts:268-272`), shown with `textContent` in a `<pre>`.

**Network and CSP**
- `_meta.ui = { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true }` is on both the `resources/list` entry (`apps.ts:52`) and the `resources/read` content (`apps.ts:63`). Both are asserted (`apps.test.ts:102-104`, `:232-234`).
- Keys match `McpUiResourceMeta` in ext-apps 2.0.4. Omitting `frameDomains` and `baseUriDomains` means `frame-src 'none'` and `base-uri 'self'`. No `permissions` or `domain` are requested.
- The View holds no token. Results pass through `redact` with the call's secrets (`server.ts`), and host paths are hidden over HTTP.

**Bridge authority**
- Every bridge call goes through the same `registerOne` callback (`server.ts:546-618`):
  - the profile is checked (`permitted`);
  - the repository is resolved against the principal's allowlist (`resolveBinding` / `resolveRemoteBinding`);
  - checkout-free repositories are limited to `REMOTE_READ_TOOLS`.
- Artifact access derives the repository from the trusted config, not from the input (`tools.ts:251-253`, `:343`).
- A foreign repository is refused (`apps.test.ts:196-204`).

**Artifact integrity**
- An `id` read goes through `ex.get`. It refuses untrusted, revoked and expired artifacts, bounds reads by the manifest's byte count, and runs `verifyBytes` (sha256 and length) before returning (`packages/artifacts/src/exchange.ts:592-620`).
- `verified: true` is set only on that path (`artifactTools.ts:233`). The View also checks that the read manifest's sha256 equals the listed one (`view.ts:190`).
- Size bounds:
  - images up to 5 MB (`artifactTools.ts:37`, `:295`);
  - text up to 40k characters, with "Truncated." shown;
  - the `pre` is scrollable (`max-height: 24rem`) and keyboard reachable (`tabindex=0`).
- Race between previews: the `previewRequest` counter drops slower earlier replies, including errors (`view.ts:175-187`, `:232`).

**Head binding and checks**
- The View's `comforge_pr` passes `expectedHeadSha`, so a moved head is refused, not mixed in (`view.ts:314`; test `apps.test.ts:188-192`).
- Checks always carry text labels (passing, failing, pending, neutral, none; skipped and neutral counted).
- Failing and pending names are capped at 50 with "and N more".
- The files note "X of total shown" uses `page.total` correctly.

**Fallback for clients without Apps**
- `_meta.ui.resourceUri` plus the legacy `ui/resourceUri` sit only on `comforge_pr`. Write tools gain only `_meta.ui.visibility`.
- Results are byte-identical (the same JSON text and `structuredContent`).
- The extension and resource are present only when opted in and `comforge_pr` is listed (`server.ts:339`; `apps.test.ts:111-126`).
- A non-Apps client still sees the `ui://` resource in `resources/list` and the extension capability, which is harmless.

**Theme and contrast** (computed WCAG ratios)

| Theme | Text on section `#f8fafc` / `#1e293b` | Focus ring | Lowest |
|---|---|---|---|
| Light | highlighted 17.06, body 9.90, muted 4.55, success 6.81, warning 6.78, error 7.94 | 8.34 | 4.55 |
| Dark | highlighted 13.98, body 9.85, muted 5.71, success 8.40, warning 8.76, error 5.29 | 5.75 | 5.29 |

- Every text pair passes AA. Light muted is at the edge (4.55) and is used at 0.75rem for "Untrusted:" labels and neutral badges.
- `applyDocumentTheme` sets `data-theme`, which the CSS keys on. The `prefers-color-scheme` fallback respects an explicit `data-theme="light"`.

**Keyboard and motion**
- Only native `<button type="button">` elements and a focusable `pre`.
- `:focus-visible` gives a 2px outline with offset.
- Targets are about 28×67 px, above the 24 px minimum.
- `lang="en"`, a `<title>`, a `<main>`, and an h1 then h2 heading order.
- `prefers-reduced-motion` removes the only transition (a 160 ms border change).
