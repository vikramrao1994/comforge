import { createHash, randomUUID } from "node:crypto";

/**
 * A fetch-level fake of the GitHub endpoints the exchange uses, for credential-free tests. It
 * models visibility per token (one token per repository), draft-release assets with digests and
 * the "starter" state of an interrupted upload, issue artifacts with versions, attachment
 * redirects to signed download hosts, and comment authorship.
 */

interface Comment {
  id: number;
  user: { login: string };
  body: string;
  created_at: string;
}
interface Asset {
  id: number;
  name: string;
  size: number;
  state: "uploaded" | "starter";
  digest: string;
  bytes: Uint8Array;
}
interface Art {
  number: number;
  name: string;
  type: string;
  versions: { version: number; body: string }[];
}

export interface FakeRepo {
  slug: string;
  token: string;
  login: string;
  issues: Map<number, { author: string; body: string; comments: Comment[]; artifacts: Art[] }>;
  releases: { id: number; tag: string; draft: boolean; assets: Asset[] }[];
  readonly release: { id: number; tag: string; draft: boolean; assets: Asset[] } | null;
  /** A second token with read-only access (a `contents: read` installation token). */
  readToken: string;
}

export function createFakeGitHub() {
  const repos = new Map<string, FakeRepo>();
  const attachments = new Map<string, { repo: string; bytes: Uint8Array }>();
  let nextId = 1000;
  const log: string[] = [];
  /** Hooks a test sets to inject faults. */
  const faults: {
    uploadStarterOnce?: boolean;
    corruptDownload?: string;
    redirectTo?: string;
    commentFailsAfterWrite?: boolean;
    /** Asset listings without the `digest` field, as GitHub returned before it recorded digests. */
    noDigest?: boolean;
    /** Every token is a GitHub App installation token: attachment URLs refuse them. */
    appTokens?: boolean;
    /** The `browser_download_url` an asset's metadata reports (a hostile or foreign one). */
    assetBrowserUrl?: string;
  } = {};

  function repo(slug: string, login: string): FakeRepo {
    const r: FakeRepo = {
      slug,
      token: `tok-${slug}`,
      login,
      issues: new Map(),
      releases: [],
      readToken: `read-${slug}`,
      get release() {
        return this.releases[0] ?? null;
      },
    };
    repos.set(slug, r);
    return r;
  }
  function issue(r: FakeRepo, n: number, author = "alice", body = "") {
    r.issues.set(n, { author, body, comments: [], artifacts: [] });
  }
  const json = (status: number, v: unknown, headers: Record<string, string> = {}) =>
    new Response(v === null ? null : JSON.stringify(v), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  const auth = (req: Request) =>
    [...repos.values()].find(
      (r) =>
        req.headers.get("authorization") === `Bearer ${r.token}` ||
        req.headers.get("authorization") === `Bearer ${r.readToken}`,
    ) ?? null;

  const fetchImpl = (async (input: URL | string | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    log.push(`${req.method} ${url.host}${url.pathname}`);
    if (req.redirect !== "manual") throw new Error("the fake expects manual redirects");
    // Signed download hosts: no token needed, and none accepted.
    if (
      url.host === "release-assets.githubusercontent.com" ||
      url.host === "private-user-images.githubusercontent.com"
    ) {
      if (req.headers.get("authorization"))
        return json(400, { message: "a token leaked to a download host" });
      // Release asset ids, or `<n>/<uuid>.<ext>` for rendered attachment images.
      const key =
        url.pathname
          .slice(1)
          .split("/")
          .pop()
          ?.replace(/\.[a-z]+$/, "") ?? "";
      if (url.host === "private-user-images.githubusercontent.com" && !url.searchParams.has("jwt"))
        return json(403, {});
      const a = [...repos.values()]
        .flatMap((r) => r.releases.flatMap((y) => y.assets))
        .find((x) => String(x.id) === key);
      const bytes = a?.bytes ?? attachments.get(key)?.bytes;
      if (!bytes) return json(404, {});
      const out =
        faults.corruptDownload === key
          ? new Uint8Array([...bytes.slice(0, -1), (bytes.at(-1) ?? 0) ^ 1])
          : bytes;
      return new Response(out, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      });
    }
    const who = auth(req);
    if (url.host === "github.com") {
      const m = /^\/user-attachments\/assets\/([0-9a-f-]{36})$/.exec(url.pathname);
      const a = m ? attachments.get(m[1] as string) : undefined;
      // Installation tokens are refused on attachment URLs whatever their permissions (measured).
      if (!a || !who || who.slug !== a.repo || faults.appTokens) return json(404, {});
      return new Response(null, {
        status: 302,
        headers: {
          location:
            faults.redirectTo ??
            `https://private-user-images.githubusercontent.com/1/${m?.[1]}.png?jwt=sig`,
        },
      });
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)$/.exec(url.pathname);
    const r = m ? repos.get(m[1] as string) : undefined;
    if (!r || !who || who.slug !== r.slug) return json(404, { message: "Not Found" });
    const p = m?.[2] as string;
    const rel = (id: number) => r.releases.find((y) => y.id === id);
    const allAssets = () => r.releases.flatMap((y) => y.assets);
    let x = /^\/releases\/(\d+)\/assets$/.exec(p);
    if (url.host === "uploads.github.com" && x) {
      const name = url.searchParams.get("name") as string;
      const target = rel(Number(x[1]));
      if (!target) return json(404, {});
      if (target.assets.some((a) => a.name === name))
        return json(422, { errors: [{ code: "already_exists" }] });
      const bytes = new Uint8Array(await req.arrayBuffer());
      const a: Asset = {
        id: nextId++,
        name,
        size: bytes.byteLength,
        state: "uploaded",
        bytes,
        digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      };
      target.assets.push(a);
      if (faults.uploadStarterOnce) {
        faults.uploadStarterOnce = false;
        a.state = "starter";
        return json(502, {});
      }
      return json(201, { id: a.id, name, size: a.size, state: a.state, digest: a.digest });
    }
    if (url.host !== "api.github.com") return json(404, {});
    x = /^\/issues\/(\d+)$/.exec(p);
    if (x && req.method === "GET") {
      const i = r.issues.get(Number(x[1]));
      return i ? json(200, { user: { login: i.author }, body: i.body }) : json(404, {});
    }
    x = /^\/issues\/comments\/(\d+)$/.exec(p);
    if (x && req.method === "GET") {
      const c = [...r.issues.values()]
        .flatMap((i) => i.comments)
        .find((y) => y.id === Number(x?.[1]));
      if (!c) return json(404, {});
      // `full+json` renders attachment images as short-lived signed URLs (GitHub's body_html).
      const html = (req.headers.get("accept") ?? "").includes("full+json")
        ? [...c.body.matchAll(/https:\/\/github\.com\/user-attachments\/assets\/([0-9a-f-]{36})/g)]
            .map(
              (m) =>
                `<img src="https://private-user-images.githubusercontent.com/1/${m[1]}.png?jwt=sig&amp;x=1">`,
            )
            .join("")
        : undefined;
      return json(200, { ...c, ...(html !== undefined ? { body_html: html } : {}) });
    }
    x = /^\/issues\/(\d+)\/comments$/.exec(p);
    if (x) {
      const i = r.issues.get(Number(x[1]));
      if (!i) return json(404, {});
      if (req.method === "GET") {
        const page = Number(url.searchParams.get("page") ?? 1);
        const per = Number(url.searchParams.get("per_page") ?? 30);
        return json(200, i.comments.slice((page - 1) * per, page * per));
      }
      const body = ((await req.json()) as { body: string }).body;
      const c = {
        id: nextId++,
        user: { login: r.login },
        body,
        created_at: new Date().toISOString(),
      };
      i.comments.push(c);
      if (faults.commentFailsAfterWrite) {
        faults.commentFailsAfterWrite = false;
        return json(502, {});
      }
      return json(201, c);
    }
    const readOnly = req.headers.get("authorization") === `Bearer ${r.readToken}`;
    if (readOnly && req.method !== "GET")
      return json(403, { message: "Resource not accessible by integration" });
    if (p === "/releases" && req.method === "GET")
      return json(
        200,
        // Drafts are listed only for push access.
        r.releases
          .filter((y) => !(readOnly && y.draft))
          .map((y) => ({ id: y.id, tag_name: y.tag, draft: y.draft })),
      );
    if (p === "/releases" && req.method === "POST") {
      const b = (await req.json()) as { tag_name: string; draft: boolean; prerelease?: boolean };
      // Like GitHub, drafts with the same tag can coexist (a draft creates no tag); a published
      // release claims its tag.
      if (!b.draft && r.releases.some((y) => !y.draft && y.tag === b.tag_name))
        return json(422, { errors: [{ code: "already_exists", field: "tag_name" }] });
      const created = { id: nextId++, tag: b.tag_name, draft: b.draft, assets: [] as Asset[] };
      r.releases.push(created);
      return json(201, { id: created.id });
    }
    x = /^\/releases\/(\d+)$/.exec(p);
    if (x && req.method === "DELETE") {
      const target = rel(Number(x[1]));
      if (!target) return json(404, {});
      r.releases.splice(r.releases.indexOf(target), 1);
      return json(204, null);
    }
    x = /^\/releases\/(\d+)\/assets$/.exec(p);
    if (x) {
      const target = rel(Number(x[1]));
      if (!target) return json(404, {});
      const page = Number(url.searchParams.get("page") ?? 1);
      return json(
        200,
        page === 1
          ? target.assets.map(({ bytes: _b, digest, ...a }) =>
              faults.noDigest ? a : { ...a, digest },
            )
          : [],
      );
    }
    x = /^\/releases\/assets\/(\d+)$/.exec(p);
    if (x) {
      const a = allAssets().find((y) => y.id === Number(x?.[1]));
      if (!a) return json(404, {});
      // A draft's assets are refused to read-only tokens (measured: 403).
      if (readOnly && r.releases.find((y) => y.assets.includes(a))?.draft) return json(403, {});
      if (req.method === "DELETE") {
        for (const y of r.releases)
          if (y.assets.includes(a)) y.assets.splice(y.assets.indexOf(a), 1);
        return json(204, null);
      }
      // Metadata unless the bytes are asked for, as GitHub answers (a draft's URL is `untagged-…`).
      if (!(req.headers.get("accept") ?? "").includes("octet-stream")) {
        const owner = r.releases.find((y) => y.assets.includes(a));
        const tag = owner?.draft ? `untagged-${owner.id}` : owner?.tag;
        return json(200, {
          id: a.id,
          name: a.name,
          size: a.size,
          browser_download_url:
            faults.assetBrowserUrl ??
            `https://github.com/${r.slug}/releases/download/${tag}/${encodeURIComponent(a.name)}`,
        });
      }
      return new Response(null, {
        status: 302,
        headers: {
          location: faults.redirectTo ?? `https://release-assets.githubusercontent.com/${a.id}`,
        },
      });
    }
    x = /^\/issues\/(\d+)\/artifacts(?:\/(\d+))?$/.exec(p);
    if (x) {
      if (req.headers.get("x-github-api-version") !== "2026-03-10")
        return json(400, { message: "bad version" });
      const i = r.issues.get(Number(x[1]));
      if (!i) return json(404, {});
      const view = (a: Art) => ({
        number: a.number,
        name: a.name,
        type: a.type,
        body: a.versions.at(-1)?.body,
      });
      if (!x[2]) {
        if (req.method === "GET")
          return json(
            200,
            Number(url.searchParams.get("page") ?? 1) === 1 ? i.artifacts.map(view) : [],
          );
        const b = (await req.json()) as { type: string; name: string; body: string };
        const a: Art = {
          number: i.artifacts.length + 1,
          name: b.name,
          type: b.type,
          versions: [{ version: 1, body: b.body }],
        };
        i.artifacts.push(a);
        return json(201, view(a));
      }
      const a = i.artifacts.find((y) => y.number === Number(x?.[2]));
      if (!a) return json(404, {});
      if (req.method === "DELETE") {
        i.artifacts.splice(i.artifacts.indexOf(a), 1);
        return json(204, null);
      }
      if (req.method === "PATCH") {
        a.versions.push({
          version: a.versions.length + 1,
          body: ((await req.json()) as { body: string }).body,
        });
        return json(200, view(a));
      }
      return json(200, {
        artifact: view(a),
        versions: [...a.versions].reverse(),
        total_count: a.versions.length,
        has_next_page: false,
      });
    }
    return json(404, {});
  }) as typeof fetch;

  /** What `gh issue comment --attach` does: upload each file, rewrite `./name` links, post. */
  async function ghComment(
    r: FakeRepo,
    n: number,
    body: string,
    files: { as: string; bytes: Uint8Array }[],
  ) {
    let out = body;
    for (const f of files) {
      const uuid = randomUUID();
      attachments.set(uuid, { repo: r.slug, bytes: f.bytes });
      out = out.split(`(./${f.as})`).join(`(https://github.com/user-attachments/assets/${uuid})`);
    }
    const i = r.issues.get(n);
    if (!i) throw new Error("no issue");
    const c = {
      id: nextId++,
      user: { login: r.login },
      body: out,
      created_at: new Date().toISOString(),
    };
    i.comments.push(c);
    return c.id;
  }

  return { repo, issue, fetchImpl, ghComment, faults, log, attachments, repos };
}
