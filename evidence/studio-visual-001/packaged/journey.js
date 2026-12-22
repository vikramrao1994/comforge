window.__proofClock = "timer (the screen was locked: no display frames)"; window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16); window.cancelAnimationFrame = clearTimeout;
(() => {
  const P = (window.__proof = { steps: [], snap: null, snapped: null, done: false, failed: null, startedAt: new Date().toISOString() });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = async (what, f, ms = 90000) => {
    const end = Date.now() + ms;
    for (;;) {
      let v = null;
      try { v = f(); } catch {}
      if (v) return v;
      if (Date.now() > end) throw new Error(`waited for ${what}: ${(document.querySelector("dialog[open]") || document.querySelector("#main"))?.innerText.slice(0, 400)}`);
      await sleep(25);
    }
  };
  const $ = (s, r = document) => r.querySelector(s);
  const label = (b) => b.getAttribute("aria-label") || b.textContent.trim();
  const button = (name, root = document) => [...root.querySelectorAll("button")].find((b) => (name instanceof RegExp ? name.test(label(b)) : label(b) === name) && !b.disabled);
  const press = async (name, root) => (await wait(`button ${name}`, () => button(name, root && root()))).click();
  const viewer = () => $("dialog.artifact-viewer");
  const key = (k) => (document.activeElement && viewer().contains(document.activeElement) ? document.activeElement : viewer()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const step = (name, facts) => P.steps.push({ name, ...facts });
  const checked = () => wait("a badge", () => badge() && badge() !== "Not checked yet" && document.querySelectorAll(".viewer-bar .pill").length === 1, 5000).catch(() => {});
  const snap = async (name) => { await sleep(500); P.snapped = null; P.snap = name; await wait("a snapshot", () => P.snap === null, 15000); };
  const shown = () => $(".viewer-name")?.textContent;
  const settled = () => $(".viewer-stage")?.getAttribute("aria-busy") === "false";
  const badge = () => $(".viewer-bar .pill")?.textContent.trim();
  const facts = async () => {
    if (!$("#viewer-details")) await press("Details and provenance", viewer);
    const dl = await wait("details", () => $("#viewer-details dl"));
    const o = {}; const dts = [...dl.querySelectorAll("dt")];
    for (const dt of dts) o[dt.textContent] = dt.nextElementSibling.textContent;
    await press("Details and provenance", viewer);
    return { artifact: o["Artifact id"], sha256: o["SHA-256"], sizeAndType: o["Size and type"], attachedTo: o["Attached to"], bytes: o["Bytes"], commit: o["Commit"] };
  };
  const goTo = async (file) => {
    if (!$("#viewer-files")) await press(/Show the list of files/, viewer);
    const t = performance.now();
    (await wait(`${file} in the list`, () => [...document.querySelectorAll(".viewer-file")].find((b) => b.title === file))).click();
    await wait(`${file} shown`, () => shown() === file);
    return t;
  };
  const show = async (file) => { const t = await goTo(file); await wait(`${file} settled`, settled); const ms = Math.round(performance.now() - t); await checked(); return ms; };
  const save = async (file) => {
    const t = performance.now();
    await press("Save a copy", viewer);
    const toast = await wait(`${file} saved`, () => [...document.querySelectorAll(".toast")].find((x) => x.textContent.includes(file)), 120000);
    const text = toast.textContent; const dismiss = toast.querySelector("button"); dismiss && dismiss.click();
    return { saved: /^\s*Saved|Saved /.test(text), said: text.slice(0, 160), ms: Math.round(performance.now() - t) };
  };
  const main = async () => {
    const mode = window.__proofMode || "online";
    // Start once the window is really being drawn (30 frames within a second).
    for (let tries = 0; ; tries += 1) {
      const from = performance.now(); let n = 0;
      await Promise.race([new Promise((r) => { const f = () => (++n < 30 ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }), sleep(1500)]);
      if (n >= 30 && performance.now() - from < 1000) { P.visible = { afterTries: tries, visibility: document.visibilityState }; break; }
      if (tries > 0) { P.visible = null; break; }
    }
    await wait("the overview", () => $("h1")?.textContent === "Overview");
    P.clock = window.__proofClock; { const real = window.__TAURI_INTERNALS__; } P.engine = $(".foot")?.innerText; P.agent = navigator.userAgent;
    P.policy = $('meta[http-equiv="Content-Security-Policy"]')?.content || null;
    (await wait("the job", () => button(/^#208 /))).click();
    await wait("the job's page", () => $("h1")?.textContent.includes("#208"));
    await snap("1-job");
    (await wait("the Files tab", () => $("#job-tab-files"))).click();
    if (mode !== "online") {
      const said = await wait("why the files cannot be listed", () => $(".artifacts .field-error")?.innerText, 150000);
      step(`listing while ${mode}`, { said, listed: document.querySelectorAll(".artifact-row").length });
      await snap(`${mode}-listing`);
      return;
    }
    await wait("the files", () => document.querySelectorAll(".artifact-row").length > 10);
    step("listed", { files: document.querySelectorAll(".artifact-row").length, downloaded: 0 });
    await snap("2-files");

    // The issue's inputs.
    const row = await wait("the storyboard", () => button(/^Open studio-visual-storyboard/));
    row.focus(); let t = performance.now(); row.click();
    await wait("the storyboard shown", () => $(".viewer-stage .markdown") && settled());
    const first = Math.round(performance.now() - t); await checked();
    step("issue input, Markdown", { file: shown(), ms: first, badge: badge(), ...(await facts()), firstHeading: $(".viewer-stage .markdown .md-heading")?.textContent });
    await snap("3-markdown");
    step("saved the Markdown", { file: shown(), ...(await save(shown())) });
    let ms = await show("studio-execution-focus-concept.html");
    let img = await wait("the mockup drawn", () => { const i = $(".viewer-canvas img"); return i && i.complete && i.naturalWidth && i; });
    await press("Zoom in", viewer); await sleep(100); const at100 = img.width; await press("Fit to the window", viewer);
    step("issue input, HTML mockup as a picture", { widthAt100Percent: at100, file: shown(), ms, badge: badge(), drawn: [img.naturalWidth, img.naturalHeight], elementsOfTheFile: $(".viewer-stage").querySelectorAll("script, iframe, link, form, a[href]").length, ...(await facts()) });
    await snap("4-mockup");
    step("saved the mockup", { file: shown(), ...(await save(shown())) });

    // The pull request's outputs.
    const png = "after-large-overview-dark-standard.png";
    ms = await show(png);
    img = await wait("the screenshot drawn", () => { const i = $(".viewer-canvas img"); return i && i.complete && i.naturalWidth && i; });
    step("pull request output, a screenshot", { file: shown(), ms, badge: badge(), drawn: [img.naturalWidth, img.naturalHeight], ...(await facts()) });
    await snap("5-screenshot");
    step("saved the screenshot", { file: shown(), ...(await save(shown())) });
    key("ArrowRight"); await wait("the next file", () => shown() !== png); const next = shown(); await wait("settled", settled);
    key("ArrowLeft"); await wait("back", () => shown() === png); t = performance.now(); await wait("settled", settled);
    step("moved between files with the arrow keys", { next, back: shown(), fromMemoryMs: Math.round(performance.now() - t) });

    ms = await show("proof-document.pdf");
    const pages = await wait("the PDF drawn", () => $(".pdf-pages span")?.textContent);
    const ink = await wait("ink on the page", () => { const c = $(".pdf canvas"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n += 1; return n > 200 && n; });
    step("a PDF, drawn", { file: shown(), ms, badge: badge(), pages, darkPixels: ink, words: (await wait("its words", () => $(".pdf .sr-only")?.textContent)).slice(0, 80), ...(await facts()) });
    await snap("6-pdf");

    // A recording over 5 MB: cancelled while it downloads, then read whole, played and saved.
    const clip = "proof-recording.webm";
    await goTo(clip);
    await wait("a transfer to cancel", () => button("Cancel", viewer())); await sleep(400);
    t = performance.now(); button("Cancel", viewer()).click();
    await wait("cancelled", () => /nothing was kept/.test($(".viewer-stage").innerText));
    step("cancelled a large download", { file: clip, ms: Math.round(performance.now() - t), said: $(".viewer-stage p").innerText });
    const seen = new Set(); let frames = 0; let worst = 0; let lastFrame = performance.now(); let counting = true;
    const tick = () => { const now = performance.now(); worst = Math.max(worst, now - lastFrame); lastFrame = now; frames += 1; const p = $(".viewer-note progress"); if (p) seen.add(Math.round(p.value)); if (counting) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    t = performance.now(); await press("Read it", viewer);
    const video = await wait("the recording", () => { const v = $(".viewer-stage video"); return v && v.readyState >= 1 && v; }, 120000);
    counting = false; ms = Math.round(performance.now() - t); await checked();
    video.muted = true; await video.play().catch((e) => { P.playError = String(e); });
    await wait("it plays", () => video.currentTime > 0.3, 15000);
    step("a recording over 5 MB, played", { file: shown(), ms, badge: badge(), video: [video.videoWidth, video.videoHeight], seconds: Math.round(video.duration), playedTo: Number(video.currentTime.toFixed(2)), progressShown: [...seen].slice(0, 20), longestFrameMs: Math.round(worst), frames, ...(await facts()) });
    video.pause(); await snap("7-recording");
    step("saved the recording", { file: clip, ...(await save(clip)) });

    for (const [file, name] of [["proof-revoked.txt", "a revoked file"], ["proof-expired.txt", "an expired file"]]) {
      await show(file);
      step(name, { file, badge: badge(), said: $(".viewer-stage p").innerText, canSave: !!button("Save a copy", viewer()) });
    }
    await snap("8-withheld");
    viewer().close(); await wait("closed", () => !viewer().open);
    step("closed, focus back on the row that opened it", { focused: label(document.activeElement) });
  };
  main().catch((e) => { P.failed = String(e && e.message || e); }).finally(() => { P.finishedAt = new Date().toISOString(); P.done = true; });
})();
