/**
 * The review dashboard: a read-only MCP Apps View for one pull request, opened from a
 * `comforge_pr` result. Everything it shows comes from comforge's own read tools, called through
 * the host's tool bridge (`app.callServerTool`), so the same principal, profile and repository
 * checks apply as to any call; the View holds no token, fetches no URL and changes nothing.
 *
 * Rendering is DOM construction with textContent only: no HTML string from data is ever parsed.
 * Text from the pull request is isolated (`<bdi>`), so bidirectional controls cannot reorder what
 * surrounds it. Images are shown only for raster types the server delivered as image content, by
 * data URL. What it states: check runs are not merge readiness, an advisory review is not an
 * approval, and a verified artifact hash says the bytes are the published ones, not who wrote
 * them or whether they are correct.
 */
import { App, applyDocumentTheme, PostMessageTransport } from "@modelcontextprotocol/ext-apps";

type Json = Record<string, unknown>;
const RASTER = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** Types the server returns as text (when they are UTF-8); anything else is not read here. */
const TEXTUAL =
  /^(text\/[a-z0-9.+-]+|application\/(json|xml|yaml|x-yaml|x-ndjson)|image\/svg\+xml)$/;
/** The server's own bound for image content (artifactTools.ts MAX_IMAGE_BYTES). */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_LIST = 50;
/** Advisory reviews are read in pages of 50, at most this many pages. */
const MAX_REVIEW_PAGES = 4;

const root = document.getElementById("app") as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null) node.append(c);
  return node;
}
const text = (v: unknown) =>
  typeof v === "string" ? v : v === undefined || v === null ? "" : String(v);
/**
 * Bidirectional controls and invisible characters: shown, not obeyed, so `docs/<U+202E>txt.exe`
 * cannot read as `exe.txt`. Each is an element of its own, so text cannot imitate one.
 */
const HIDDEN = /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
/**
 * Text from the pull request, its comments or its artifacts: untrusted, isolated, never markup.
 * Names (paths, refs, logins, check and file names) read left to right whatever they contain;
 * prose (a title, a verdict) takes its own direction.
 */
function data(v: unknown, kind: "name" | "prose" = "name") {
  const node = el("bdi", { class: "untrusted", dir: kind === "name" ? "ltr" : "auto" });
  let rest = text(v);
  for (let m = HIDDEN.exec(rest); m; m = HIDDEN.exec(rest)) {
    node.append(rest.slice(0, m.index));
    const code = (m[0].codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0");
    node.append(el("span", { class: "escape", title: "a hidden character, shown" }, `U+${code}`));
    rest = rest.slice(m.index + 1);
  }
  node.append(rest);
  return node;
}
const badge = (label: string, state: string) =>
  el("span", { class: `badge s-${state.replace(/[^a-z-]/g, "")}` }, label);
const untrustedText = (v: unknown) => {
  const value = v && typeof v === "object" ? (v as Json).text : v;
  // The label is text, not CSS generated content, so assistive technology reads it too.
  return el("span", {}, el("span", { class: "label" }, "Untrusted: "), data(value, "prose"));
};
const capped = (names: string[]) =>
  names.slice(0, MAX_LIST).join(", ") +
  (names.length > MAX_LIST ? ` and ${names.length - MAX_LIST} more` : "");
const short = (sha: unknown) => el("code", { title: text(sha) }, text(sha).slice(0, 12));
const more = (shown: number, total: number, order = "") =>
  total > shown ? el("p", { class: "note" }, `${shown} of ${total} shown${order}.`) : null;

/** The structured result of a tool call, or the refusal it carried. */
function structured(r: { structuredContent?: unknown; isError?: boolean; content?: unknown }) {
  if (!r.isError && !r.structuredContent)
    throw new Error("The host passed the result without its structured content.");
  if (r.isError || !r.structuredContent) {
    const first = (r.content as { text?: string }[] | undefined)?.[0]?.text ?? "";
    let message = "the call was refused";
    try {
      message = text((JSON.parse(first) as Json).message) || message;
    } catch {}
    throw new Error(message);
  }
  return r.structuredContent as Json;
}

const app = new App({ name: "comforge-review-dashboard", version: "1" }, {}, { autoResize: true });
/** The repository and number of the latest tool input; each dashboard keeps its own copy. */
let input: { repository?: string; number?: number } = {};
interface Target {
  repository: string;
  number: number;
  head: string;
}

async function call(name: string, args: Json) {
  return app.callServerTool({ name, arguments: args });
}

let sectionCount = 0;
function section(title: string, ...body: (Node | null)[]) {
  const id = `section-${++sectionCount}`;
  return el("section", { "aria-labelledby": id }, el("h2", { id }, title), ...body);
}
/** One live region outside the re-rendered page, so each change of state is announced. */
const announcer = el("p", { class: "visually-hidden", role: "status" });
root.before(announcer);
function announce(message: string) {
  announcer.textContent = message;
}

function renderPullRequest(pr: Json, fetchedAt: string | null, repository: string | undefined) {
  const head = (pr.head ?? {}) as Json;
  const base = (pr.base ?? {}) as Json;
  return el(
    "header",
    {},
    el("h1", {}, `${repository ? `${repository} ` : ""}pull request #${text(pr.number)}`),
    el("p", { class: "title" }, untrustedText(pr.title)),
    el(
      "p",
      { class: "meta row" },
      badge(pr.merged ? "merged" : pr.draft ? "draft" : text(pr.state) || "unknown", "neutral"),
      el("span", {}, "head ", short(head.sha)),
      el("span", {}, "base ", typeof base.ref === "string" ? data(base.ref) : "unknown"),
    ),
    fetchedAt
      ? el("p", { class: "note" }, `Read from comforge_pr at ${fetchedAt}; not updated live.`)
      : el("p", { class: "note" }, "From the comforge_pr result."),
    el(
      "p",
      { class: "note" },
      el("bdi", { class: "untrusted" }, "Dotted underlined"),
      " text comes from the pull request, its comments or its artifacts: untrusted.",
    ),
  );
}

function renderChecks(checks: Json | undefined) {
  if (!checks) return section("Checks", el("p", { class: "note" }, "Not read."));
  const counts = (checks.counts ?? {}) as Json;
  const state = text(checks.state) || "unknown";
  const pending = ((checks.pending as string[] | undefined) ?? []).map(text);
  const failing = ((checks.failing as string[] | undefined) ?? []).map(text);
  return section(
    "Checks",
    el(
      "p",
      { class: "row" },
      badge(state === "none" ? "no check runs" : state, state === "none" ? "unknown" : state),
      el(
        "span",
        { class: "meta" },
        `${text(checks.total)} runs: ${text(counts.passed)} passed, ${text(counts.skipped)} skipped, ${text(counts.neutral)} neutral, ${text(counts.failing ?? failing.length)} failing, ${text(counts.pending ?? pending.length)} pending`,
      ),
    ),
    failing.length > 0 ? el("p", { class: "meta" }, "Failing: ", data(capped(failing))) : null,
    pending.length > 0 ? el("p", { class: "meta" }, "Pending: ", data(capped(pending))) : null,
    el(
      "p",
      { class: "note" },
      "Check runs only: commit statuses and the branch's required checks are not read. Check runs are evidence, not merge readiness: the repository's branch rules decide that.",
    ),
  );
}

const PROVENANCE: Record<string, [string, string]> = {
  trusted_author: ["trusted author", "neutral"],
  untrusted_author: ["untrusted author", "unknown"],
  author_not_verified: ["author not verified", "unknown"],
};

function renderReviews(result: { reviews: Json[]; total: number } | Error, shownHead: string) {
  if (result instanceof Error)
    return section("Advisory reviews", el("p", { class: "error" }, result.message));
  // Newest first: the review of the shown head is usually the latest one.
  const reviews = [...result.reviews].reverse().slice(0, MAX_LIST);
  const list = el("ul", {});
  for (const r of reviews) {
    const integrity = text(r.integrity) || "unknown";
    const verified = integrity === "verified";
    const provenance = PROVENANCE[text(r.provenance)] ?? ["author unknown", "unknown"];
    // The reviewed head is the marker's claim; only a verified review's claim is shown as fact.
    const atShownHead = verified && !r.stale && text(r.reviewedHeadSha) === shownHead;
    const usable = atShownHead && r.provenance === "trusted_author";
    // The first reason a review cannot be used; tampering outranks everything.
    const reason = !verified
      ? integrity === "mismatch"
        ? "tampered"
        : "integrity unreadable"
      : r.provenance !== "trusted_author"
        ? provenance[0]
        : "other head";
    list.append(
      el(
        "li",
        { class: usable ? "row" : "row unusable" },
        badge(
          usable ? "usable" : `not usable: ${reason}`,
          usable ? "current" : integrity === "mismatch" ? "mismatch" : "stale",
        ),
        el(
          "span",
          { class: "grow" },
          data(r.author),
          usable ? " · " : " · claims ",
          data(text(r.verdict) || "no verdict", "prose"),
        ),
        // Green only for a review that can be used: a verified copy is not a usable review.
        badge(
          verified ? "integrity verified" : `integrity ${integrity}`,
          verified ? (usable ? "verified" : "neutral") : integrity,
        ),
        badge(provenance[0], provenance[1]),
        badge(
          !verified ? "head claim unchecked" : atShownHead ? "shown head" : "other head",
          !verified ? "unknown" : atShownHead ? "neutral" : "stale",
        ),
        el("span", { class: "meta" }, "reviewed ", short(r.reviewedHeadSha)),
      ),
    );
  }
  return section(
    "Advisory reviews",
    reviews.length === 0 ? el("p", { class: "note" }, "None.") : list,
    more(reviews.length, result.total, ", newest first"),
    el(
      "p",
      { class: "note" },
      "Usable means integrity verified, a trusted author and the head shown here; even then an advisory review is a marked comment, never an approval. Integrity says the review is the one published, not that it is right.",
    ),
  );
}

function renderFiles(files: Json[] | undefined, page: Json | undefined) {
  if (!files) return section("Changed files", el("p", { class: "note" }, "Not read."));
  const list = el("ul", {});
  for (const f of files.slice(0, MAX_LIST))
    list.append(
      el(
        "li",
        { class: "row" },
        el("code", { class: "grow" }, data(f.path)),
        el("span", { class: "meta" }, text(f.status)),
        el("span", { class: "meta" }, `+${text(f.additions)} −${text(f.deletions)}`),
      ),
    );
  const shown = Math.min(files.length, MAX_LIST);
  return section(
    "Changed files",
    files.length === 0 ? el("p", { class: "note" }, "None.") : list,
    more(shown, Number(page?.total ?? files.length)),
  );
}

/** How an artifact can be shown here, decided from the listing before anything is read. */
function previewable(a: Json): "image" | "text" | null {
  const mime = text(a.mime);
  if (RASTER.has(mime) && Number(a.bytes) <= MAX_IMAGE_BYTES) return "image";
  if (TEXTUAL.test(mime)) return "text";
  return null;
}

let previewRequest = 0;
async function preview(
  target: Target,
  area: { status: HTMLElement; content: HTMLElement },
  artifact: Json,
) {
  // Only the latest selection may render: a slower earlier reply is dropped.
  const mine = ++previewRequest;
  const current = () => mine === previewRequest;
  const name = text(artifact.filename);
  const say = (message: string, kind: "note" | "error" = "note") => {
    area.status.className = kind;
    area.status.textContent = message;
  };
  /** Keyboard focus follows to what was shown, so it is not a list away from its button. */
  const reveal = () => area.content.focus();
  area.content.replaceChildren();
  if (!previewable(artifact)) {
    // Nothing is read: a read of this type would only produce a download link.
    say(
      `${name} is not previewed here (${text(artifact.mime) || "unknown type"}). Retrieve it with comforge artifacts pull.`,
    );
    return;
  }
  say(`Reading ${name}…`);
  try {
    const r = await call("comforge_artifact_content", {
      repository: target.repository,
      pr: target.number,
      id: artifact.id,
    });
    if (!current()) return;
    const body = (structured(r).data ?? {}) as Json;
    const manifest = (body.manifest ?? {}) as Json;
    if (manifest.verified !== true || text(manifest.sha256) !== text(artifact.sha256)) {
      say(`${name} is not shown: the bytes read do not match the published manifest.`, "error");
      return;
    }
    const image = (r.content as { type: string; data?: string; mimeType?: string }[]).find(
      (c) => c.type === "image",
    );
    if (body.delivery === "image" && image?.data && RASTER.has(text(image.mimeType))) {
      const img = el("img", {
        src: `data:${image.mimeType};base64,${image.data}`,
        alt: `${name} (verified sha256 ${text(artifact.sha256).slice(0, 12)})`,
      });
      img.addEventListener("error", () => {
        if (!current()) return;
        area.content.replaceChildren();
        say(`${name}: the verified bytes are not a decodable image.`, "error");
      });
      area.content.replaceChildren(img);
      say(`Shown: ${name}, image, sha256 verified.`);
      reveal();
      return;
    }
    const t = body.text as Json | undefined;
    if (body.delivery === "text" && t) {
      area.content.replaceChildren(
        el("pre", { tabindex: "0", "aria-label": `${name} contents` }, text(t.text)),
      );
      say(`Shown: ${name}, as text, sha256 verified${t.truncated ? ", truncated" : ""}.`);
      reveal();
      return;
    }
    say(`${name} is not previewed here (${text(body.delivery) || "no inline form"}).`);
  } catch (error) {
    if (current()) say(`${name}: ${(error as Error).message}`, "error");
  }
}

function renderArtifacts(target: Target, result: Json | Error) {
  if (result instanceof Error)
    return section("Artifacts", el("p", { class: "error" }, result.message));
  const all = (result.artifacts as Json[] | undefined) ?? [];
  const artifacts = all.slice(0, MAX_LIST);
  const area = {
    status: el("p", { class: "note", role: "status" }),
    // Not a live region: a whole file is never read out; the status line says what is shown.
    content: el("div", {
      class: "preview",
      id: "artifact-preview",
      tabindex: "-1",
      role: "region",
      "aria-label": "Artifact preview",
    }),
  };
  const list = el("ul", {});
  const buttons: HTMLButtonElement[] = [];
  for (const a of artifacts) {
    const state = a.revoked
      ? "revoked"
      : a.expired
        ? "expired"
        : a.superseded
          ? "superseded"
          : "not superseded";
    const commit = text(a.commit);
    // Unique per version: superseded versions usually share a file name.
    const button = el(
      "button",
      {
        type: "button",
        "aria-label": `Preview ${text(a.filename)}, sha256 ${text(a.sha256).slice(0, 12)}${state === "not superseded" ? "" : `, ${state}`}`,
        "aria-pressed": "false",
        "aria-controls": "artifact-preview",
        "data-id": text(a.id),
      },
      "Preview",
    ) as HTMLButtonElement;
    button.addEventListener("click", () => {
      // Pressed state, shown by weight and border; the visible text stays within the name.
      for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
      void preview(target, area, a);
    });
    buttons.push(button);
    list.append(
      el(
        "li",
        { class: "row" },
        el("span", { class: "grow" }, data(a.filename)),
        el("span", { class: "meta" }, `${text(a.mime)}, ${text(a.bytes)} bytes`),
        el("span", { class: "meta" }, "sha256 ", short(a.sha256)),
        // The same relation the reviews show: is this about the head on screen?
        !commit
          ? badge("commit unknown", "unknown")
          : commit === target.head
            ? badge("shown head", "neutral")
            : el("span", {}, badge("other commit", "stale"), " ", short(commit)),
        badge(
          a.trusted ? "trusted publisher" : "untrusted publisher",
          a.trusted ? "neutral" : "unknown",
        ),
        badge(
          state,
          state === "not superseded" ? "neutral" : state === "revoked" ? "error" : "stale",
        ),
        el("span", { class: "action" }, button),
      ),
    );
  }
  return section(
    "Artifacts",
    artifacts.length === 0 ? el("p", { class: "note" }, "None.") : list,
    more(artifacts.length, all.length),
    area.status,
    area.content,
    el(
      "p",
      { class: "note" },
      "A verified hash means these are the published bytes, not who made them or that they are correct.",
    ),
  );
}

let shown = 0;
async function show(prResult: Json, requested: { repository?: string; number?: number }) {
  const generation = ++shown;
  const first = (prResult.data ?? {}) as Json;
  const pr = (first.pullRequest ?? {}) as Json;
  const head = text(((pr.head ?? {}) as Json).sha);
  const number = requested.number ?? Number(pr.number);
  root.setAttribute("aria-busy", "true");
  if (!requested.repository) {
    root.replaceChildren(
      renderPullRequest(pr, null, undefined),
      el("p", { class: "error" }, "The host did not pass the call's repository."),
    );
    announce("The host did not pass the call's repository.");
    root.removeAttribute("aria-busy");
    return;
  }
  root.replaceChildren(renderPullRequest(pr, null, requested.repository));
  announce("Reading the pull request…");
  const target: Target = { repository: requested.repository, number, head };
  const settled = async (name: string, args: Json) => {
    try {
      return structured(await call(name, args));
    } catch (e) {
      return e as Error;
    }
  };
  /** Advisory reviews, following pages (oldest first on the wire) up to a bound. */
  const reviews = async (): Promise<{ reviews: Json[]; total: number } | Error> => {
    const all: Json[] = [];
    let cursor: string | null = null;
    let total = 0;
    for (let page = 0; page < MAX_REVIEW_PAGES; page++) {
      const r = await settled("comforge_reviews", {
        repository: target.repository,
        pr: number,
        pageSize: 50,
        ...(cursor ? { cursor } : {}),
      });
      if (r instanceof Error) return r;
      all.push(...((((r.data ?? {}) as Json).reviews as Json[] | undefined) ?? []));
      const p = (r.page ?? {}) as Json;
      total = Number(p.total ?? all.length);
      cursor = typeof p.next === "string" ? p.next : null;
      if (!cursor) break;
    }
    return { reviews: all, total: Math.max(total, all.length) };
  };
  // The same head the opening result named; a newer head is refused, never mixed in.
  const [detail, review, artifacts] = await Promise.all([
    settled("comforge_pr", {
      repository: target.repository,
      number,
      include: ["checks", "files"],
      pageSize: 50,
      ...(head ? { expectedHeadSha: head } : {}),
    }),
    reviews(),
    settled("comforge_artifacts", { repository: target.repository, pr: number }),
  ]);
  // A later result replaced this dashboard while its reads were in flight.
  if (generation !== shown) return;
  const fetchedAt = new Date().toISOString();
  const d = detail instanceof Error ? undefined : ((detail.data ?? {}) as Json);
  // Each result is the comforge-mcp/v1 envelope: what the View shows is its `data`.
  const dataOf = (r: Json | Error) => (r instanceof Error ? r : ((r.data ?? {}) as Json));
  const focused = document.activeElement?.getAttribute("data-id") ?? null;
  root.replaceChildren(
    renderPullRequest((d?.pullRequest as Json | undefined) ?? pr, fetchedAt, target.repository),
    detail instanceof Error
      ? section("Pull request", el("p", { class: "error" }, detail.message))
      : renderChecks(d?.checks as Json | undefined),
    renderReviews(review, head),
    renderFiles(
      d?.files as Json[] | undefined,
      detail instanceof Error ? undefined : (detail.page as Json),
    ),
    renderArtifacts(target, dataOf(artifacts)),
  );
  root.removeAttribute("aria-busy");
  const failed = [detail, review, artifacts].filter((r) => r instanceof Error).length;
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  announce(
    failed > 0
      ? `Loaded, with ${failed} part${failed === 1 ? "" : "s"} that could not be read.`
      : `Loaded: ${count((review as { reviews?: unknown }).reviews)} advisory reviews, ${count(d?.files)} changed files, ${count((dataOf(artifacts) as Json).artifacts)} artifacts.`,
  );
  // A re-render keeps keyboard focus on the same artifact's control where it still exists.
  if (focused)
    for (const b of root.querySelectorAll("button"))
      if (b.getAttribute("data-id") === focused) b.focus();
}

app.ontoolinput = (params) => {
  const args = (params.arguments ?? {}) as Json;
  input = {
    ...(typeof args.repository === "string" ? { repository: args.repository } : {}),
    ...(typeof args.number === "number" ? { number: args.number } : {}),
  };
};
app.ontoolresult = (result) => {
  try {
    void show(structured(result as never), { ...input });
  } catch (error) {
    root.replaceChildren(el("p", { class: "error" }, (error as Error).message));
    announce((error as Error).message);
  }
};
app.onhostcontextchanged = (context) => {
  if (context.theme) applyDocumentTheme(context.theme);
};
root.replaceChildren(el("p", { class: "note" }, "Waiting for a comforge_pr result…"));
await app.connect(new PostMessageTransport(window.parent, window.parent));
const theme = app.getHostContext()?.theme;
if (theme) applyDocumentTheme(theme);
