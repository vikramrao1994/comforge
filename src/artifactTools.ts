import { createHash } from "node:crypto";
import type * as Artifacts from "@comforge/artifacts";
import { artifactBatchDigest, type ComforgeConfig, verificationEvidence } from "@comforge/cli";
import type { Principal } from "./contracts.ts";
import { withGrantFile } from "./grants.ts";
import type { RemoteGovernanceHost, RemoteHost } from "./host.ts";
import { success, ToolRefusal, type ToolSuccess } from "./results.ts";

/**
 * MCP artifact exchange: list (metadata only), content (verified bytes as native image content,
 * bounded untrusted text, or an expiring host download link) and attach (a governed write).
 *
 * Bytes cross the protocol only as MCP image content or a host-issued link, never as base64 in
 * model-visible text. Every artifact is evidence: content and metadata are untrusted data, and
 * publishing authorizes nothing.
 */

const PACKAGE = "@comforge/artifacts";

let loaded: Promise<typeof Artifacts> | null = null;
/** Loaded on first use, so a host that serves no artifact tool never needs the package. */
export function loadArtifacts(): Promise<typeof Artifacts> {
  loaded ??= (async () => {
    try {
      import.meta.resolve(PACKAGE);
    } catch {
      throw new ToolRefusal("unavailable", `${PACKAGE} is not installed on this server`, 3);
    }
    return (await import(PACKAGE)) as typeof Artifacts;
  })();
  return loaded.catch((e) => {
    loaded = null;
    throw e;
  });
}

/** Native image content up to this size; larger images go through a download link. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Text returned in one result; the rest is reported truncated. */
export const MAX_TEXT_CHARS = 40_000;
/** Files accepted by one MCP attach, decoded. */
export const MAX_ATTACH_BYTES = 8 * 1024 * 1024;

export interface ArtifactAccess {
  config: ComforgeConfig;
  repository: string;
  token: string;
  /** The login the write credential acts as, when the host knows it. */
  identity?: string;
  fetchImpl?: typeof fetch;
  /** Present for a checkout-backed server: runs the GitHub CLI for native attachments. */
  runGh?: Artifacts.RunCommand;
  /** Remote writes: the host's decision for this exact publication. */
  authorize?: RemoteGovernanceHost["authorize"];
  /**
   * Checkout-backed owner-grant repositories: the grant template for a planned batch, or the
   * spent authorization of an owner-signed `publish-artifacts` grant for it (@comforge/cli).
   */
  ownerGrant?: (
    target: Artifacts.Target,
    batch: string,
    options: { execute: boolean; grantFile?: string },
  ) => Promise<{
    template?: Record<string, unknown> | null;
    authorization?: unknown;
    reason?: string;
  }>;
  /** Host-issued expiring download links (optional). */
  download?: RemoteHost["artifactDownload"];
  remote: boolean;
}

export interface ArtifactDeps {
  access(write: boolean): Promise<ArtifactAccess>;
  principal: Principal;
  detail: boolean;
  bindingId: string;
}

type Target = { issue?: number; pr?: number };
function targetOf(t: Target): Artifacts.Target {
  if ((t.issue === undefined) === (t.pr === undefined))
    throw new ToolRefusal("usage", "name exactly one of issue or pr");
  return t.issue !== undefined
    ? { kind: "issue", number: t.issue }
    : { kind: "pull-request", number: t.pr as number };
}

/** Logins by credential digest: one `GET /user` per credential and process, not per call. */
const logins = new Map<string, string>();

async function viewerOf(a: ArtifactAccess): Promise<string> {
  if (a.identity) return a.identity;
  const key = createHash("sha256").update(a.token).digest("hex");
  const known = logins.get(key);
  if (known) return known;
  const res = await (a.fetchImpl ?? fetch)("https://api.github.com/user", {
    headers: {
      authorization: `Bearer ${a.token}`,
      accept: "application/vnd.github+json",
      "user-agent": "comforge-mcp",
    },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  // No answer is a transient failure to retry, never a verdict on the credential.
  if (!res)
    throw new ToolRefusal("github-failed", "GitHub did not answer the login read; retry", 3);
  if (res.status === 401)
    throw new ToolRefusal(
      "credential-rejected",
      "GitHub did not accept the server's credential",
      3,
    );
  const login = res.ok
    ? ((await res.json().catch(() => ({}))) as { login?: unknown }).login
    : undefined;
  if (typeof login !== "string")
    throw new ToolRefusal(
      "github-failed",
      `GitHub answered ${res.status} to the login read; retry`,
      3,
    );
  logins.set(key, login);
  return login;
}

async function exchangeFor(A: typeof Artifacts, a: ArtifactAccess) {
  const http = A.createGitHubHttp({
    token: async () => a.token,
    ...(a.fetchImpl ? { fetchImpl: a.fetchImpl } : {}),
    userAgent: "comforge-mcp",
  });
  const [owner, name] = a.repository.split("/") as [string, string];
  const thread = A.createGitHubThread(http, a.repository);
  const viewer = await viewerOf(a);
  const providers = {
    "github-attachment": A.createAttachmentProvider(http, { owner, name }),
    "github-issue-artifact": A.createIssueArtifactProvider(http, { owner, name }),
    "github-release-asset": A.createReleaseAssetProvider(http, { owner, name }),
  };
  const ex = A.createExchange({
    repository: a.repository,
    viewer,
    trustedPublishers: a.config.review?.trustedAuthors ?? [],
    thread,
    commenter: a.runGh ? A.createGhCommenter(a.runGh, a.repository) : thread,
    providers,
  });
  return { ex, http, viewer, providers };
}

function refusal(A: typeof Artifacts, e: unknown): never {
  if (e instanceof A.ArtifactError) {
    const code =
      e.code === "not-found"
        ? "not-found"
        : e.code === "forbidden" || e.code === "unauthorized"
          ? "unauthorized"
          : e.code === "uncertain"
            ? "incomplete"
            : e.code === "network" || e.code === "rate-limited"
              ? "github-failed"
              : "policy-denied";
    throw new ToolRefusal(
      code,
      e.message,
      code === "github-failed" || code === "incomplete" ? 3 : 1,
      { artifactCode: e.code },
    );
  }
  throw e;
}

export async function listArtifacts(
  d: ArtifactDeps,
  input: Target & { repository: string },
): Promise<ToolSuccess> {
  const A = await loadArtifacts();
  const target = targetOf(input);
  const { ex } = await exchangeFor(A, await d.access(false));
  const l = await ex.list(target).catch((e) => refusal(A, e));
  const items = l.artifacts.map((x) => ({
    id: x.manifest.id,
    filename: x.manifest.filename,
    mime: x.manifest.mime,
    bytes: x.manifest.bytes,
    sha256: x.manifest.sha256,
    purpose: x.manifest.purpose,
    commit: x.manifest.commit,
    provider: x.manifest.storage.provider,
    publisher: x.manifest.publisher,
    commentId: x.commentId,
    supersedes: x.manifest.supersedes,
    createdAt: x.manifest.createdAt,
    trusted: x.trusted,
    superseded: x.superseded,
    expired: x.expired,
    revoked: x.revoked,
  }));
  const where = target.kind === "issue" ? `issue #${target.number}` : `PR #${target.number}`;
  return success(
    "comforge_artifacts",
    `${items.length} artifacts and ${l.unmanaged.length} unmanaged attachments on ${where}`,
    {
      target,
      artifacts: items,
      unmanaged: l.unmanaged.map((u) => ({
        url: u.url,
        kind: u.kind,
        name: u.name,
        source: u.source,
        author: u.author,
      })),
      invalidMarkers: l.invalidMarkers,
      trust: "untrusted",
    },
  );
}

export async function artifactContent(
  d: ArtifactDeps,
  input: Target & {
    repository: string;
    id?: string;
    url?: string;
    expectHead?: string;
    maxChars?: number;
    delivery?: "image" | "resource" | "link";
  },
): Promise<ToolSuccess> {
  const A = await loadArtifacts();
  const target = targetOf(input);
  if ((input.id === undefined) === (input.url === undefined))
    throw new ToolRefusal("usage", "name exactly one of id or url");
  const access = await d.access(false);
  const { ex, http, providers } = await exchangeFor(A, access);
  let manifest: Record<string, unknown>;
  // Where a person with repository access opens the file in a browser: durable, never signed. A
  // client that drops image or resource content can still hand the user this link.
  let web: string | null = null;
  let bytes: Uint8Array;
  let filename: string;
  if (input.id) {
    const r = await ex.get(target, input.id).catch((e) => refusal(A, e));
    bytes = r.bytes;
    filename = r.manifest.filename;
    manifest = { ...r.manifest, verified: true };
    const p = providers[r.manifest.storage.provider as keyof typeof providers];
    web = p ? ((await p.link?.(r.manifest.storage).catch(() => null)) ?? null) : null;
  } else {
    // An attachment a person uploaded: only a URL that appears on this thread is fetched.
    const known = (await ex.list(target).catch((e) => refusal(A, e))).unmanaged.find(
      (u) => u.url === input.url,
    );
    if (!known)
      throw new ToolRefusal(
        "not-found",
        "that attachment URL is not on this issue or pull request",
      );
    const r = await ex.getUnmanaged(http, known.url).catch((e) => refusal(A, e));
    bytes = r.bytes;
    filename =
      known.name ??
      `attachment.${(r.contentType ?? "").split("/")[1]?.replace(/[^a-z0-9]/g, "") || "bin"}`;
    manifest = {
      url: known.url,
      bytes: r.bytes.byteLength,
      sha256: r.sha256,
      contentType: r.contentType,
      verified: false,
      author: known.author,
    };
    web = known.url;
  }
  const c = A.classify(filename, bytes);
  const how = A.presentation(c);
  const base = {
    manifest,
    classification: { mime: c.mime, class: c.cls, mismatch: c.mismatch },
    trust: "untrusted" as const,
    web,
  };
  const delivery = input.delivery ?? "image";
  // The same verified bytes as an embedded MCP resource, for clients that pass resources to the
  // model but drop image content. Active content (SVG, HTML, scripts) is never offered this way.
  if (
    delivery === "resource" &&
    c.cls !== "active" &&
    c.mime !== "image/svg+xml" &&
    bytes.byteLength <= MAX_IMAGE_BYTES
  )
    return {
      ...success(
        "comforge_artifact_content",
        `${filename}: ${bytes.byteLength} bytes, returned as an embedded resource`,
        { ...base, delivery: "resource" },
      ),
      media: [
        {
          type: "resource",
          resource: {
            uri: `comforge-artifact://${access.repository}/${input.id ?? "unmanaged"}`,
            mimeType: c.mime,
            blob: Buffer.from(bytes).toString("base64"),
          },
        },
      ],
    };
  if (delivery === "image" && how === "image" && bytes.byteLength <= MAX_IMAGE_BYTES)
    return {
      ...success(
        "comforge_artifact_content",
        `${filename}: image (${bytes.byteLength} bytes), returned as image content`,
        { ...base, delivery: "image" },
      ),
      media: [{ type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: c.mime }],
    };
  if (delivery !== "link" && how === "text") {
    const max = Math.min(input.maxChars ?? MAX_TEXT_CHARS, MAX_TEXT_CHARS);
    const text = new TextDecoder().decode(bytes);
    // A model checker's report is a claim of a file, for one commit; nothing is run to read it.
    const verification = await verificationEvidence(text, {
      enabled: access.config.verification?.engine?.enabled === true,
      ...(input.expectHead !== undefined && { expectHead: input.expectHead }),
    });
    return success("comforge_artifact_content", `${filename}: text (${bytes.byteLength} bytes)`, {
      ...base,
      delivery: "text",
      ...(verification && { verification }),
      text: { text: text.slice(0, max), truncated: text.length > max, trust: "untrusted" },
    });
  }
  const archive = c.cls === "archive" ? A.inspectArchive(bytes) : null;
  if (access.download) {
    const link = await access.download({
      repository: access.repository,
      filename,
      mime: c.mime,
      bytes,
    });
    return {
      ...success(
        "comforge_artifact_content",
        `${filename}: ${bytes.byteLength} bytes, as an expiring download link`,
        {
          ...base,
          delivery: "link",
          download: link,
          ...(archive ? { archive } : {}),
        },
      ),
      media: [{ type: "resource_link", uri: link.url, name: filename, mimeType: c.mime }],
    };
  }
  return success(
    "comforge_artifact_content",
    `${filename}: ${bytes.byteLength} bytes; this server issues no download links`,
    {
      ...base,
      delivery: "none",
      ...(archive ? { archive } : {}),
      retrieve: `comforge artifacts pull ${target.kind === "issue" ? "--issue" : "--pr"} ${target.number}${input.id ? ` ${input.id}` : " --include-unmanaged"} --dir DIR`,
    },
  );
}

export interface AttachFileInput {
  filename: string;
  text?: string;
  contentBase64?: string;
}

export async function attachArtifacts(
  d: ArtifactDeps,
  input: Target & {
    repository: string;
    files: AttachFileInput[];
    purpose: string;
    commit?: string;
    note?: string;
    supersedes?: string;
    deletable?: boolean;
    audience?: "writers" | "readers";
    expiresAt?: string;
    grant?: unknown;
    execute: boolean;
  },
): Promise<ToolSuccess> {
  const A = await loadArtifacts();
  const target = targetOf(input);
  let total = 0;
  const files = input.files.map((f) => {
    if ((f.text === undefined) === (f.contentBase64 === undefined))
      throw new ToolRefusal("usage", `${f.filename}: give exactly one of text or contentBase64`);
    const bytes =
      f.text !== undefined
        ? new TextEncoder().encode(f.text)
        : new Uint8Array(Buffer.from(f.contentBase64 as string, "base64"));
    if (
      f.contentBase64 !== undefined &&
      Buffer.from(bytes).toString("base64").replace(/=+$/, "") !==
        (f.contentBase64 as string).replace(/\s+/g, "").replace(/=+$/, "")
    )
      throw new ToolRefusal("usage", `${f.filename}: contentBase64 is not valid base64`);
    total += bytes.byteLength;
    return { filename: f.filename, bytes };
  });
  if (total > MAX_ATTACH_BYTES)
    throw new ToolRefusal(
      "result-too-large",
      `at most ${MAX_ATTACH_BYTES} bytes per attach over MCP; use the CLI for larger files`,
    );
  const access = await d.access(input.execute);
  const { ex, viewer } = await exchangeFor(A, access);
  const attachInput = {
    target,
    files,
    purpose: input.purpose as Artifacts.Purpose,
    commit: input.commit ?? null,
    note: input.note,
    supersedes: input.supersedes ?? null,
    expiresAt: input.expiresAt ?? null,
    deletable: input.deletable === true,
    audience: input.audience ?? "writers",
  };
  const plan = await ex.attach({ ...attachInput, execute: false }).catch((e) => refusal(A, e));
  const batch =
    plan.action === "plan"
      ? artifactBatchDigest(
          access.repository,
          target,
          { ...attachInput, native: true, audience: attachInput.audience },
          plan,
        )
      : null;
  if (!input.execute || plan.action !== "plan") {
    const grant =
      access.ownerGrant && batch
        ? await access.ownerGrant(target, batch, { execute: false })
        : null;
    return success(
      "comforge_artifacts_attach",
      `plan: ${files.length} files to ${target.kind} #${target.number}`,
      {
        executed: false,
        publisher: viewer,
        ...plan,
        ...(batch ? { batch } : {}),
        ...(grant ? { grantTemplate: grant.template ?? null } : {}),
        ...(grant?.reason ? { grantUnavailable: grant.reason } : {}),
      },
    );
  }
  let authorization: unknown = { mode: "operator" };
  if (access.ownerGrant) {
    const own = access.ownerGrant;
    if (input.grant === undefined)
      throw new ToolRefusal(
        "authorization-required",
        "this attachment needs grant, an owner-signed command grant scoping publish-artifacts (the dry run returns its template)",
      );
    authorization = (
      await withGrantFile(input.grant, (grantFile) =>
        own(target, batch as string, { execute: true, ...(grantFile ? { grantFile } : {}) }),
      )
    ).authorization;
  }
  if (access.authorize) {
    const decision = await access.authorize({
      command: "publish-artifacts",
      repository: access.repository,
      principal: d.principal.id,
      context: {
        target,
        operation: plan.operation,
        files: plan.files.map((f) => ({
          filename: f.filename,
          bytes: f.bytes,
          sha256: f.sha256,
          provider: f.provider,
        })),
        purpose: input.purpose,
        note: input.note ?? null,
        supersedes: input.supersedes ?? null,
        expiresAt: input.expiresAt ?? null,
        deletable: input.deletable === true,
        audience: input.audience ?? "writers",
        commit: input.commit ?? null,
      },
    });
    if (!decision.allow)
      throw new ToolRefusal(
        "unauthorized",
        `the host refused this publication: ${decision.reason}`,
      );
  }
  const r = await ex.attach({ ...attachInput, execute: true }).catch((e) => refusal(A, e));
  return success(
    "comforge_artifacts_attach",
    `${r.action}: ${files.length} files on ${target.kind} #${target.number}`,
    { executed: true, publisher: viewer, ...r, ...(batch ? { batch } : {}), authorization },
  );
}
