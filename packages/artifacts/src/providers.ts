import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ArtifactError, type GitHubHttp } from "./http.ts";
import { type ProviderId, type StorageRef, sha256Hex } from "./manifest.ts";
import type { Classification } from "./policy.ts";

/**
 * Where bytes live. A provider stores and returns opaque bytes; it never decides who may read them
 * (the repository's own permissions do, for every GitHub provider) and never interprets them.
 */
export interface StoreInput {
  /** Release assets only: who may read them (default `writers`). */
  audience?: ReleaseAudience;
  id: string;
  filename: string;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
  issue: number;
}

/**
 * The artifact a revocation is for. A provider deletes only storage that is provably this
 * artifact's own (its own name in its own place), never whatever a manifest happens to point at.
 */
export interface RevokeOwner {
  id: string;
  filename: string;
  sha256: string;
  target: { kind: "issue" | "pull-request"; number: number };
}

export interface Provider {
  readonly id: ProviderId;
  /** Stores bytes and returns where they are; storing the same bytes again returns the same place. */
  put?(input: StoreInput): Promise<StorageRef>;
  /** `commentId`: the comment that references the artifact (attachments read through it). */
  get(
    ref: StorageRef,
    maxBytes: number,
    context?: { commentId: number | null },
  ): Promise<Uint8Array>;
  /** Removes the stored bytes. `unsupported` when the provider has no documented delete. */
  revoke(ref: StorageRef, owner: RevokeOwner): Promise<"revoked" | "already-gone" | "unsupported">;
  /**
   * Where a person with access opens the stored file in a browser: a durable GitHub URL, never a
   * signed or expiring one, so a comment can carry it. Null when there is none (local storage).
   */
  link?(ref: StorageRef): Promise<string | null>;
}

/** A browser URL on this repository's GitHub pages, with nothing a Markdown link could break on. */
export function isSafeRepoLink(href: string, repo: { owner: string; name: string }): boolean {
  const prefix = `https://github.com/${repo.owner}/${repo.name}/`.toLowerCase();
  return (
    href.toLowerCase().startsWith(prefix) &&
    href.length <= 2048 &&
    /^[A-Za-z0-9._~:/?#@!$&'*+,;=%-]+$/.test(href) &&
    !/[()<>"'\s]/.test(href)
  );
}

/**
 * Which provider stores a file. Native GitHub storage first, where its documented interface
 * carries the format byte-exact; a draft-release asset for everything else.
 * - Raster images and videos: native attachments (the GitHub CLI's documented `--attach`), so a
 *   person sees them inline in the comment. They cannot be deleted through any documented API.
 * - Markdown and HTML documents on an issue: native issue artifacts (versioned, deletable).
 * - Anything else, or when a native path is unavailable: a draft-release asset.
 */
export function chooseProvider(
  c: Classification,
  filename: string,
  bytes: number,
  available: ReadonlySet<ProviderId>,
): ProviderId {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const attachable = ["png", "jpg", "jpeg", "gif", "webp", "mp4", "mov", "webm"].includes(ext);
  if (
    available.has("github-attachment") &&
    attachable &&
    (c.cls === "image" || c.cls === "video") &&
    !c.mismatch &&
    bytes <= ATTACHMENT_MAX_BYTES
  )
    return "github-attachment";
  const document = ["md", "markdown", "html", "htm"].includes(ext);
  if (
    available.has("github-issue-artifact") &&
    document &&
    c.utf8 &&
    bytes <= ISSUE_ARTIFACT_MAX_BYTES
  )
    return "github-issue-artifact";
  if (available.has("github-release-asset")) return "github-release-asset";
  if (available.has("local")) return "local";
  throw new ArtifactError("unsupported", `no configured provider can store ${filename}`);
}

/** GitHub's documented attachment limit for images (10 MB); videos above it are stored as assets. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Undocumented by GitHub; kept well below a comment-sized body until measured otherwise. */
export const ISSUE_ARTIFACT_MAX_BYTES = 256 * 1024;
const ISSUE_ARTIFACTS_API = "2026-03-10";

// --- local ------------------------------------------------------------------------------------

/** A content-addressed directory for local workflows and tests: no network, no account. */
export function createLocalProvider(root: string): Provider {
  const file = (key: string) => path.join(root, "objects", key.slice(0, 2), key);
  return {
    id: "local",
    async put(input) {
      const target = file(input.sha256);
      const exists = await stat(target).then(
        (s) => s.isFile() && s.size === input.bytes.byteLength,
        () => false,
      );
      if (!exists) {
        await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmp, input.bytes, { mode: 0o600, flag: "wx" });
        await rename(tmp, target);
      }
      return { provider: "local", key: input.sha256 };
    },
    async get(ref, maxBytes) {
      if (ref.provider !== "local")
        throw new ArtifactError("invalid-input", "not a local reference");
      const target = file(ref.key);
      const s = await stat(target).catch(() => null);
      if (!s) throw new ArtifactError("not-found", "the local object is gone");
      if (s.size > maxBytes)
        throw new ArtifactError("too-large", `${s.size} bytes exceeds ${maxBytes}`);
      return new Uint8Array(await readFile(target));
    },
    async revoke(ref, owner) {
      if (ref.provider !== "local")
        throw new ArtifactError("invalid-input", "not a local reference");
      if (ref.key !== owner.sha256)
        throw new ArtifactError("forbidden", "the local object is not this artifact's content");
      const target = file(ref.key);
      const had = await stat(target).then(
        () => true,
        () => false,
      );
      await rm(target, { force: true });
      return had ? "revoked" : "already-gone";
    },
  };
}

// --- GitHub ------------------------------------------------------------------------------------

interface Repo {
  owner: string;
  name: string;
}

const base = (r: Repo) => `/repos/${r.owner}/${r.name}`;

/** Release asset names GitHub keeps verbatim: ASCII letters, digits, dot, dash, underscore. */
/** An issue artifact's name: the artifact id, then the filename without characters GitHub refuses. */
export function issueArtifactName(id: string, filename: string): string {
  return `${id} ${filename.replace(/[()[\]{}]/g, "")}`.slice(0, 200);
}

export function assetName(id: string, filename: string): string {
  const safe = filename
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+/, "")
    .slice(0, 180);
  return `${id}__${safe || "file"}`;
}

/** Who may read a release-asset artifact on GitHub. */
export type ReleaseAudience = "writers" | "readers";

/**
 * Arbitrary binaries as release assets, in one of two Comforge releases:
 * - `writers` (default): a **draft** release. GitHub shows drafts and their assets only to people
 *   and tokens with push access (`contents: write`); a read-only collaborator or read-only token is
 *   refused (measured: 403 on the asset). Narrowest; creates no tag and fires no event.
 * - `readers`: a **published prerelease** (`make_latest: false`). Readable by anyone who can read
 *   the repository, with `contents: read`. Creating it once creates its tag and fires GitHub's
 *   `release` events for repositories that listen to them.
 * Assets in both are deletable, so revocation deletes the bytes.
 */
export function createReleaseAssetProvider(
  http: GitHubHttp,
  repo: Repo,
  tags: { writers?: string; readers?: string } = {},
): Provider {
  const tagOf = (a: ReleaseAudience) =>
    a === "writers"
      ? (tags.writers ?? "comforge-artifacts")
      : (tags.readers ?? "comforge-artifacts-readers");
  const releaseIds: Partial<Record<ReleaseAudience, number>> = {};
  async function find(audience: ReleaseAudience): Promise<number[]> {
    const ids: number[] = [];
    const tag = tagOf(audience);
    for (let page = 1; ; page++) {
      // A partial listing is never acted on: a revocation or publication could be past it.
      if (page > 10)
        throw new ArtifactError(
          "uncertain",
          "the listing is longer than 10 pages; refusing to act on part of it",
        );
      const list = (await http.json("GET", `${base(repo)}/releases?per_page=100&page=${page}`)) as {
        id: number;
        tag_name: string;
        draft: boolean;
      }[];
      for (const r of list)
        if (r.tag_name === tag && r.draft === (audience === "writers")) ids.push(r.id);
      if (list.length < 100) break;
    }
    return ids.sort((a, b) => a - b);
  }
  async function release(audience: ReleaseAudience, create: boolean): Promise<number | null> {
    const known = releaseIds[audience];
    if (known) return known;
    const existing = (await find(audience))[0];
    if (existing) {
      releaseIds[audience] = existing;
      return existing;
    }
    if (!create) return null;
    const tag = tagOf(audience);
    let created: { id: number } | null = null;
    try {
      created = (await http.json(
        "POST",
        `${base(repo)}/releases`,
        audience === "writers"
          ? {
              tag_name: tag,
              name: "Comforge artifacts",
              body: "Artifact store for Comforge artifact exchange. A draft release: visible only to people with push access. Do not publish it.",
              draft: true,
            }
          : {
              tag_name: tag,
              name: "Comforge artifacts (repository readers)",
              body: "Artifact store for Comforge artifact exchange, readable by anyone who can read this repository. A prerelease that is never marked latest.",
              draft: false,
              prerelease: true,
              make_latest: "false",
            },
      )) as { id: number };
    } catch (e) {
      // A published release claims its tag: a concurrent publisher that lost gets 422 and uses
      // the winner's release.
      if (!(audience === "readers" && e instanceof ArtifactError && e.code === "conflict")) throw e;
    }
    // Two publishers can each create the draft (a draft creates no tag, so GitHub allows both):
    // every publisher converges on the oldest one and removes its own redundant draft.
    const canonical = (await find(audience))[0] ?? created?.id;
    if (!canonical)
      throw new ArtifactError(
        "uncertain",
        "the Comforge release could not be found after creating it",
      );
    if (created && canonical !== created.id)
      await http.json("DELETE", `${base(repo)}/releases/${created.id}`).catch(() => undefined);
    releaseIds[audience] = canonical;
    return canonical;
  }
  interface Asset {
    id: number;
    name: string;
    size: number;
    state: string;
    digest?: string | null;
  }
  async function assets(rel: number): Promise<Asset[]> {
    const out: Asset[] = [];
    for (let page = 1; ; page++) {
      // A partial listing is never acted on: a revocation or publication could be past it.
      if (page > 50)
        throw new ArtifactError(
          "uncertain",
          "the listing is longer than 50 pages; refusing to act on part of it",
        );
      const list = (await http.json(
        "GET",
        `${base(repo)}/releases/${rel}/assets?per_page=100&page=${page}`,
      )) as Asset[];
      out.push(...list);
      if (list.length < 100) break;
    }
    return out;
  }
  return {
    id: "github-release-asset",
    async link(ref) {
      if (ref.provider !== "github-release-asset") return null;
      // GitHub's own browser URL for the asset (a draft's carries its `untagged-…` path): it opens
      // for people who can read that release, and is never signed or expiring.
      const a = (await http.json("GET", `${base(repo)}/releases/assets/${ref.assetId}`)) as {
        browser_download_url?: unknown;
      };
      const href = typeof a.browser_download_url === "string" ? a.browser_download_url : "";
      return isSafeRepoLink(href, repo) ? href : null;
    },
    async put(input) {
      const audience = input.audience ?? "writers";
      const rel = (await release(audience, true)) as number;
      const ref = (assetId: number) => ({
        provider: "github-release-asset" as const,
        releaseId: rel,
        assetId,
        name,
        audience,
      });
      const name = assetName(input.id, input.filename);
      const existing = (await assets(rel)).find((a) => a.name === name);
      if (existing) {
        const same =
          existing.state === "uploaded" &&
          existing.size === input.bytes.byteLength &&
          existing.digest === `sha256:${input.sha256}`;
        if (same) return ref(existing.id);
        // Without a digest from GitHub the bytes decide, so a good asset is never replaced (and
        // an earlier reference to it never broken) for want of metadata.
        if (
          existing.state === "uploaded" &&
          !existing.digest &&
          existing.size === input.bytes.byteLength
        ) {
          const held = await http.download(
            `https://api.github.com${base(repo)}/releases/assets/${existing.id}`,
            input.bytes.byteLength,
          );
          if (held.sha256 === input.sha256) return ref(existing.id);
        }
        // A partial upload (GitHub's "starter" state) or foreign bytes under our name: replaced.
        await http.json("DELETE", `${base(repo)}/releases/assets/${existing.id}`);
      }
      let a: Asset;
      try {
        a = (await http.upload(
          `${base(repo)}/releases/${rel}/assets?name=${encodeURIComponent(name)}`,
          input.bytes,
          "application/octet-stream",
        )) as Asset;
      } catch (e) {
        // A concurrent publisher of the same artifact won the name: reuse its asset if it holds
        // these exact bytes, otherwise the conflict stands.
        if (!(e instanceof ArtifactError && e.code === "conflict")) throw e;
        const won = (await assets(rel)).find((x) => x.name === name);
        if (
          won?.state === "uploaded" &&
          won.size === input.bytes.byteLength &&
          won.digest === `sha256:${input.sha256}`
        )
          return ref(won.id);
        throw e;
      }
      if (a.size !== input.bytes.byteLength || (a.digest && a.digest !== `sha256:${input.sha256}`))
        throw new ArtifactError("integrity", "GitHub stored different bytes than were sent", {
          assetId: a.id,
        });
      return ref(a.id);
    },
    async get(ref, maxBytes) {
      if (ref.provider !== "github-release-asset")
        throw new ArtifactError("invalid-input", "not a release asset");
      try {
        return (
          await http.download(
            `https://api.github.com${base(repo)}/releases/assets/${ref.assetId}`,
            maxBytes,
          )
        ).bytes;
      } catch (e) {
        // A draft's assets exist only for push access: say so instead of a bare "not found".
        if (
          ref.audience === "writers" &&
          e instanceof ArtifactError &&
          (e.code === "not-found" || e.code === "forbidden")
        )
          throw new ArtifactError(
            "forbidden",
            "this artifact is stored for writers (a draft release): reading it needs push access; ask the publisher to publish it for repository readers",
            { audience: "writers" },
          );
        throw e;
      }
    },
    async revoke(ref, owner) {
      if (ref.provider !== "github-release-asset")
        throw new ArtifactError("invalid-input", "not a release asset");
      // Only this artifact's own asset in a Comforge release: a manifest naming any other asset
      // (a real release binary) is refused before anything is deleted.
      const expected = assetName(owner.id, owner.filename);
      if (ref.name !== expected || ref.releaseId !== (await release(ref.audience, false)))
        throw new ArtifactError(
          "forbidden",
          "the storage reference is not this artifact's own asset",
        );
      const held = (await assets(ref.releaseId)).find((a) => a.id === ref.assetId);
      if (!held) return "already-gone";
      if (held.name !== expected)
        throw new ArtifactError("forbidden", "the asset under that id is another file");
      try {
        await http.json("DELETE", `${base(repo)}/releases/assets/${ref.assetId}`);
        return "revoked";
      } catch (e) {
        if (e instanceof ArtifactError && e.code === "not-found") return "already-gone";
        throw e;
      }
    },
  };
}

interface IssueArtifact {
  number: number;
  name: string;
  body: string;
}
interface Version {
  version: number;
  body: string;
}

/**
 * Markdown and HTML documents as GitHub issue artifacts (public preview, REST
 * `/issues/{n}/artifacts`). Bodies round-trip byte-exact (CRLF, trailing space and emoji tested);
 * every edit is a version, and each version is addressable, so a manifest names the exact version.
 */
export function createIssueArtifactProvider(http: GitHubHttp, repo: Repo): Provider {
  const dec = new TextDecoder("utf-8", { fatal: true });
  async function list(issue: number): Promise<IssueArtifact[]> {
    const out: IssueArtifact[] = [];
    for (let page = 1; ; page++) {
      // A partial listing is never acted on: a revocation or publication could be past it.
      if (page > 20)
        throw new ArtifactError(
          "uncertain",
          "the listing is longer than 20 pages; refusing to act on part of it",
        );
      const l = (await http.json(
        "GET",
        `${base(repo)}/issues/${issue}/artifacts?per_page=100&page=${page}`,
        undefined,
        ISSUE_ARTIFACTS_API,
      )) as IssueArtifact[];
      out.push(...l);
      if (l.length < 100) break;
    }
    return out;
  }
  async function one(
    issue: number,
    n: number,
  ): Promise<{ artifact: IssueArtifact; versions: Version[] }> {
    const r = (await http.json(
      "GET",
      `${base(repo)}/issues/${issue}/artifacts/${n}`,
      undefined,
      ISSUE_ARTIFACTS_API,
    )) as { artifact: IssueArtifact; versions: Version[] } | IssueArtifact;
    return "artifact" in r ? r : { artifact: r, versions: [] };
  }
  return {
    id: "github-issue-artifact",
    async link(ref) {
      if (ref.provider !== "github-issue-artifact") return null;
      return `https://github.com/${repo.owner}/${repo.name}/issues/${ref.issue}/artifacts/${ref.artifactNumber}`;
    },
    async put(input) {
      const body = dec.decode(input.bytes);
      const type = /\.html?$/i.test(input.filename) ? "embedded_html" : "generic";
      const name = issueArtifactName(input.id, input.filename);
      const same = (await list(input.issue)).find((a) => a.name === name);
      // One GitHub artifact per Comforge artifact, named by its id: two documents with the same
      // filename never share a history, and revoking one never deletes the other.
      if (same && sha256Hex(same.body) !== input.sha256)
        throw new ArtifactError("conflict", `an issue artifact named ${name} holds other content`);
      if (same) {
        const v = await one(input.issue, same.number);
        return {
          provider: "github-issue-artifact",
          issue: input.issue,
          artifactNumber: same.number,
          version: v.versions[0]?.version ?? null,
        };
      }
      const written = (await http.json(
        "POST",
        `${base(repo)}/issues/${input.issue}/artifacts`,
        { type, name, body },
        ISSUE_ARTIFACTS_API,
      )) as IssueArtifact;
      const v = await one(input.issue, written.number);
      const mine = v.versions.find((x) => sha256Hex(x.body) === input.sha256);
      return {
        provider: "github-issue-artifact",
        issue: input.issue,
        artifactNumber: written.number,
        version: mine?.version ?? null,
      };
    },
    async get(ref, maxBytes) {
      if (ref.provider !== "github-issue-artifact")
        throw new ArtifactError("invalid-input", "not an issue artifact");
      const r = await one(ref.issue, ref.artifactNumber);
      const body =
        ref.version === null
          ? r.artifact.body
          : r.versions.find((v) => v.version === ref.version)?.body;
      if (body === undefined)
        throw new ArtifactError(
          "not-found",
          `version ${ref.version} is not in the artifact's history`,
        );
      const bytes = new TextEncoder().encode(body);
      if (bytes.byteLength > maxBytes)
        throw new ArtifactError("too-large", `${bytes.byteLength} bytes exceeds ${maxBytes}`);
      return bytes;
    },
    async revoke(ref, owner) {
      if (ref.provider !== "github-issue-artifact")
        throw new ArtifactError("invalid-input", "not an issue artifact");
      if (owner.target.kind !== "issue" || ref.issue !== owner.target.number)
        throw new ArtifactError("forbidden", "the issue artifact is not on this issue");
      const held = await one(ref.issue, ref.artifactNumber).catch((e) => {
        if (e instanceof ArtifactError && e.code === "not-found") return null;
        throw e;
      });
      if (!held) return "already-gone";
      if (held.artifact.name !== issueArtifactName(owner.id, owner.filename))
        throw new ArtifactError(
          "forbidden",
          "the issue artifact under that number is another document",
        );
      try {
        // Deletes the artifact with its whole version history: GitHub has no per-version delete.
        await http.json(
          "DELETE",
          `${base(repo)}/issues/${ref.issue}/artifacts/${ref.artifactNumber}`,
          undefined,
          ISSUE_ARTIFACTS_API,
        );
        return "revoked";
      } catch (e) {
        if (e instanceof ArtifactError && e.code === "not-found") return "already-gone";
        throw e;
      }
    },
  };
}

/**
 * Native attachments, read side. Upload happens when the GitHub CLI creates the comment
 * (`--attach`), because GitHub documents no upload API of its own; this package never calls the
 * CLI's upload endpoint directly.
 *
 * Reading: a user token reads the attachment URL directly. GitHub App installation tokens are
 * refused there whatever their permissions (measured: 404 with contents read or write), so the
 * fallback reads the comment that references it as `application/vnd.github.full+json` and follows
 * the short-lived signed image URL GitHub renders into `body_html`. That needs only read access to
 * the comment; nothing is broadened. Videos are not rendered that way, so an App-token reader gets
 * a clear refusal for them.
 *
 * No documented API deletes an attachment: `revoke` reports `unsupported`, and the bytes stay
 * reachable to people with repository read access who hold the URL.
 */
export function createAttachmentProvider(http: GitHubHttp, repo?: Repo): Provider {
  return {
    id: "github-attachment",
    async link(ref) {
      return ref.provider === "github-attachment" ? ref.url : null;
    },
    async get(ref, maxBytes, context) {
      if (ref.provider !== "github-attachment" || !ref.url)
        throw new ArtifactError("not-found", "the attachment URL is not resolved");
      try {
        return (await http.download(ref.url, maxBytes, "*/*")).bytes;
      } catch (e) {
        if (!(e instanceof ArtifactError && e.code === "not-found") || !repo || !context?.commentId)
          throw e;
      }
      const uuid = ref.url.split("/").pop() as string;
      const c = (await http.json(
        "GET",
        `${base(repo)}/issues/comments/${context.commentId}`,
        undefined,
        undefined,
        "application/vnd.github.full+json",
      )) as { body_html?: string };
      const signed = [
        ...(c.body_html ?? "").matchAll(
          /src="(https:\/\/private-user-images\.githubusercontent\.com\/[^"]+)"/g,
        ),
      ]
        .map((m) => (m[1] as string).replace(/&amp;/g, "&"))
        .find((u) => new URL(u).pathname.includes(uuid));
      if (!signed)
        throw new ArtifactError(
          "forbidden",
          "this credential cannot read the attachment directly and GitHub rendered no signed copy (videos are not rendered)",
        );
      return (await http.download(signed, maxBytes, "*/*")).bytes;
    },
    async revoke() {
      return "unsupported";
    },
  };
}
