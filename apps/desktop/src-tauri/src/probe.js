// The performance probe (issue #211): put in the page before its own code, only by a build with
// the `proof` feature that is started for a measurement. It notes when things happened and how
// large they were; never what they said. Times are epoch milliseconds, so they compare with the
// clock of the program that started the application.
(() => {
  if (window.__probe) return;
  const now = () => performance.timeOrigin + performance.now();
  const probe = { origin: performance.timeOrigin, marks: {}, calls: [], rows: [], mutations: 0, long: [], frames: [] };
  Object.defineProperty(window, "__probe", { value: probe });
  const mark = (name) => (probe.marks[name] ??= now());
  const texts = new Map();
  const look = () => {
    if (!probe.marks.shell && document.querySelector(".shell .rail")) mark("shell");
    if (!probe.marks.heading && document.querySelector(".shell h1")) mark("heading");
    if (!probe.marks.data && document.querySelector(".shell [data-job]")) mark("data");
    for (const id of probe.watch ?? []) {
      const text = document.querySelector(`[data-job="${id}"]`)?.textContent ?? null;
      if (texts.has(id) && texts.get(id) !== text) probe.rows.push({ id, at: now(), text: (text ?? "").length });
      texts.set(id, text);
    }
  };
  new MutationObserver((records) => {
    probe.mutations += records.length;
    look();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  // Frames only while asked for: a page that asks for every frame is not idle.
  probe.record = (ms) => {
    probe.frames = [];
    const end = performance.now() + ms;
    const frame = (t) => {
      probe.frames.push(t);
      if (t < end) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  // Each native call: its name, when, how long, how large. Tauri sends one as a request to its own
  // scheme; request and answer pass through untouched.
  const send = window.fetch;
  window.fetch = function (input, init) {
    const answer = send.call(this, input, init);
    const url = String(input?.url ?? input);
    if (!/^ipc:|ipc\.localhost/.test(url) || probe.calls.length >= 20000) return answer;
    let command = decodeURIComponent(url.split("/").pop());
    if (command === "engine_read" && typeof init?.body === "string") command += `:${/"method":"(\w+)"/.exec(init.body)?.[1]}`;
    const call = { command, at: now(), ms: null, bytes: null };
    probe.calls.push(call);
    answer.then(
      (r) => {
        call.ms = now() - call.at;
        call.bytes = Number(r.headers.get("content-length")) || null;
      },
      () => (call.ms = now() - call.at),
    );
    return answer;
  };
  // One navigation by a real click, to the new heading in the document.
  probe.navigate = (label) =>
    new Promise((done) => {
      const button = [...document.querySelectorAll(".rail button")].find((b) => (b.getAttribute("aria-label") ?? "").startsWith(label));
      const before = document.querySelector(".shell .page");
      const began = performance.now();
      const observer = new MutationObserver(() => {
        const page = document.querySelector(".shell .page");
        if (page !== before && page?.querySelector("h1")) {
          observer.disconnect();
          done(performance.now() - began);
        }
      });
      observer.observe(document, { subtree: true, childList: true });
      button.click();
    });
})();
