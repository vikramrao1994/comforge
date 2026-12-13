/**
 * The review dashboard: a read-only MCP Apps View for one pull request, opened from a
 * `comforge_pr` result. Everything it shows comes from comforge's own read tools, called through
 * the host's tool bridge (`app.callServerTool`), so the same principal, profile and repository
 * checks apply as to any call; the View holds no token, fetches no URL and changes nothing.
 *
 * Rendering is DOM construction with textContent only: no HTML string from data is ever parsed.
 * Images are shown only for raster types the server delivered as image content, by data URL.
 * What it states: check runs are not merge readiness, an advisory review is not an approval, and
 * a verified artifact hash says the bytes are the published ones, not who wrote them or whether
 * they are correct.
 */
import { App, applyDocumentTheme, PostMessageTransport } from "@modelcontextprotocol/ext-apps";

type Json = Record<string, unknown>;
const RASTER = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_LIST = 50;

const root = document.getElementById("app") as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null) node.append(typeof c === "string" ? c : c);
  return node;
}
const text = (v: unknown) =>
  typeof v === "string" ? v : v === undefined || v === null ? "" : String(v);
const badge = (label: string, state: string) =>
  el("span", { class: `badge s-${state.replace(/[^a-z-]/g, "")}` }, label);
const untrustedText = (v: unknown) => {
  const value = v && typeof v === "object" ? (v as Json).text : v;
  return el("span", { class: "untrusted" }, text(value));
};
const short = (sha: unknown) => el("code", { title: text(sha) }, text(sha).slice(0, 12));

/** The structured result of a tool call, or the refusal it carried. */
function structured(r: { structuredContent?: unknown; isError?: boolean; content?: unknown }) {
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
let input: { repository?: string; number?: number } = {};

async function call(name: string, args: Json) {
  return app.callServerTool({ name, arguments: args });
}

function section(title: string, ...body: (Node | null)[]) {
  return el("section", { "aria-label": title }, el("h2", {}, title), ...body);
}

function renderPullRequest(data: Json, fetchedAt: string) {
  const pr = (data.pullRequest ?? {}) as Json;
  const head = (pr.head ?? {}) as Json;
  const base = (pr.base ?? {}) as Json;
  return el(
    "header",
    {},
    el("h1", {}, `Pull request #${text(pr.number)}`),
    el("p", {}, untrustedText(pr.title)),
    el(
      "p",
      { class: "meta row" },
      badge(pr.merged ? "merged" : pr.draft ? "draft" : text(pr.state), "neutral"),
      el("span", {}, "head ", short(head.sha)),
      el("span", {}, `base ${text(base.ref ?? base)}`),
    ),
    el("p", { class: "note" }, `Live from comforge_pr, read ${fetchedAt}.`),
  );
}

function renderChecks(checks: Json | undefined) {
  if (!checks) return section("Checks", el("p", { class: "note" }, "Not read."));
  const counts = (checks.counts ?? {}) as Json;
  const state = text(checks.state) || "unknown";
  const pending = (checks.pending as string[] | undefined) ?? [];
  const failing = (checks.failing as string[] | undefined) ?? [];
  return section(
    "Checks",
    el(
      "p",
      { class: "row" },
      badge(state, state),
      el(
        "span",
        { class: "meta" },
        `${text(checks.total)} runs: ${text(counts.passed)} passed, ${text(counts.skipped)} skipped, ${text(counts.neutral)} neutral, ${failing.length} failing, ${pending.length} pending`,
      ),
    ),
    failing.length > 0 ? el("p", { class: "meta" }, `Failing: ${failing.join(", ")}`) : null,
    pending.length > 0 ? el("p", { class: "meta" }, `Pending: ${pending.join(", ")}`) : null,
    el(
      "p",
      { class: "note" },
      "Check runs are evidence, not merge readiness: the repository's branch rules decide that.",
    ),
  );
}

function renderReviews(data: Json | Error) {
  if (data instanceof Error)
    return section("Advisory reviews", el("p", { class: "error" }, data.message));
  const reviews = ((data.reviews as Json[] | undefined) ?? []).slice(0, MAX_LIST);
  const list = el("ul", {});
  for (const r of reviews) {
    const integrity = text(r.integrity) || "unknown";
    list.append(
      el(
        "li",
        { class: "row" },
        el("span", { class: "grow" }, text(r.author), " · ", text(r.verdict) || "no verdict"),
        badge(
          integrity === "verified" ? "integrity verified" : `integrity ${integrity}`,
          integrity,
        ),
        badge(r.stale ? "stale head" : "current head", r.stale ? "stale" : "current"),
        el("span", { class: "meta" }, "reviewed ", short(r.reviewedHeadSha)),
        el("span", { class: "meta" }, text(r.provenance)),
      ),
    );
  }
  return section(
    "Advisory reviews",
    reviews.length === 0 ? el("p", { class: "note" }, "None.") : list,
    el(
      "p",
      { class: "note" },
      "Advisory reviews are marked comments bound to a head: never an approval. Integrity says the review is the one published, not that it is right.",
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
        el("code", { class: "grow" }, text(f.path)),
        el("span", { class: "meta" }, text(f.status)),
        el("span", { class: "meta" }, `+${text(f.additions)} −${text(f.deletions)}`),
      ),
    );
  const total = Number(page?.total ?? files.length);
  return section(
    "Changed files",
    list,
    total > files.length ? el("p", { class: "note" }, `${files.length} of ${total} shown.`) : null,
  );
}

async function preview(target: HTMLElement, artifact: Json) {
  target.replaceChildren(el("p", { class: "note" }, "Reading…"));
  try {
    const r = await call("comforge_artifact_content", {
      repository: input.repository,
      pr: input.number,
      id: artifact.id,
    });
    const data = (structured(r).data ?? {}) as Json;
    const manifest = (data.manifest ?? {}) as Json;
    if (manifest.verified !== true || text(manifest.sha256) !== text(artifact.sha256)) {
      target.replaceChildren(
        el(
          "p",
          { class: "error" },
          "Not shown: the bytes read do not match the published manifest.",
        ),
      );
      return;
    }
    const image = (r.content as { type: string; data?: string; mimeType?: string }[]).find(
      (c) => c.type === "image",
    );
    if (data.delivery === "image" && image?.data && RASTER.has(text(image.mimeType))) {
      target.replaceChildren(
        el("img", {
          src: `data:${image.mimeType};base64,${image.data}`,
          alt: `${text(artifact.filename)} (verified sha256 ${text(artifact.sha256).slice(0, 12)})`,
        }),
      );
      return;
    }
    const body = data.text as Json | undefined;
    if (data.delivery === "text" && body) {
      target.replaceChildren(
        el(
          "pre",
          { tabindex: "0", "aria-label": `${text(artifact.filename)} contents` },
          text(body.text),
        ),
        ...(body.truncated ? [el("p", { class: "note" }, "Truncated.")] : []),
      );
      return;
    }
    target.replaceChildren(
      el(
        "p",
        { class: "note" },
        `Not previewed here (${text(data.delivery) || "no inline form"}). ${text(data.retrieve) || "Retrieve it with comforge artifacts pull."}`,
      ),
    );
  } catch (error) {
    target.replaceChildren(el("p", { class: "error" }, (error as Error).message));
  }
}

function renderArtifacts(data: Json | Error) {
  if (data instanceof Error) return section("Artifacts", el("p", { class: "error" }, data.message));
  const artifacts = ((data.artifacts as Json[] | undefined) ?? []).slice(0, MAX_LIST);
  const target = el("div", { class: "preview", "aria-live": "polite" });
  const list = el("ul", {});
  const buttons: HTMLButtonElement[] = [];
  for (const a of artifacts) {
    const button = el(
      "button",
      { type: "button", "aria-pressed": "false" },
      "Preview",
    ) as HTMLButtonElement;
    button.addEventListener("click", () => {
      for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
      void preview(target, a);
    });
    buttons.push(button);
    const state = a.revoked
      ? "revoked"
      : a.expired
        ? "expired"
        : a.superseded
          ? "superseded"
          : "current";
    list.append(
      el(
        "li",
        { class: "row" },
        el("span", { class: "grow" }, text(a.filename)),
        el("span", { class: "meta" }, `${text(a.mime)}, ${text(a.bytes)} bytes`),
        el("span", { class: "meta" }, "sha256 ", short(a.sha256)),
        badge(
          a.trusted ? "trusted publisher" : "untrusted publisher",
          a.trusted ? "verified" : "unknown",
        ),
        badge(state, state === "current" ? "current" : "stale"),
        button,
      ),
    );
  }
  return section(
    "Artifacts",
    artifacts.length === 0 ? el("p", { class: "note" }, "None.") : list,
    target,
    el(
      "p",
      { class: "note" },
      "A verified hash means these are the published bytes, not who made them or that they are correct.",
    ),
  );
}

async function show(prResult: Json) {
  const fetchedAt = new Date().toISOString();
  const first = (prResult.data ?? {}) as Json;
  const pr = (first.pullRequest ?? {}) as Json;
  const head = text(((pr.head ?? {}) as Json).sha);
  input.number ??= Number(pr.number);
  root.replaceChildren(renderPullRequest(first, fetchedAt), el("p", { class: "note" }, "Reading…"));
  if (!input.repository) {
    root.append(el("p", { class: "error" }, "The host did not pass the call's repository."));
    return;
  }
  const settled = async (name: string, args: Json) => {
    try {
      return structured(await call(name, args));
    } catch (e) {
      return e as Error;
    }
  };
  // The same head the opening result named; a newer head is refused, never mixed in.
  const [detail, reviews, artifacts] = await Promise.all([
    settled("comforge_pr", {
      repository: input.repository,
      number: input.number,
      include: ["checks", "files"],
      ...(head ? { expectedHeadSha: head } : {}),
    }),
    settled("comforge_reviews", { repository: input.repository, pr: input.number }),
    settled("comforge_artifacts", { repository: input.repository, pr: input.number }),
  ]);
  const d = detail instanceof Error ? undefined : ((detail.data ?? {}) as Json);
  // Each result is the comforge-mcp/v1 envelope: what the View shows is its `data`.
  const dataOf = (r: Json | Error) => (r instanceof Error ? r : ((r.data ?? {}) as Json));
  root.replaceChildren(
    renderPullRequest(d ?? first, fetchedAt),
    detail instanceof Error
      ? section("Pull request", el("p", { class: "error" }, detail.message))
      : renderChecks(d?.checks as Json | undefined),
    renderReviews(dataOf(reviews)),
    renderFiles(
      d?.files as Json[] | undefined,
      detail instanceof Error ? undefined : (detail.page as Json),
    ),
    renderArtifacts(dataOf(artifacts)),
  );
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
    void show(structured(result as never));
  } catch (error) {
    root.replaceChildren(el("p", { class: "error" }, (error as Error).message));
  }
};
app.onhostcontextchanged = (context) => {
  if (context.theme) applyDocumentTheme(context.theme);
};
root.replaceChildren(el("p", { class: "note" }, "Waiting for a comforge_pr result…"));
await app.connect(new PostMessageTransport(window.parent, window.parent));
const theme = app.getHostContext()?.theme;
if (theme) applyDocumentTheme(theme);
