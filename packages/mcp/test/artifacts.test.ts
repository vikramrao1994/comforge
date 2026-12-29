import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createFakeGitHub as createArtifactGitHub } from "../../artifacts/test/fakeGitHub.ts";
import type { Principal } from "../src/contracts.ts";
import type { RemoteGovernanceHost, RemoteHost } from "../src/host.ts";
import { baseConfig, connect, TEST_ERA } from "./harness.ts";

// Artifact exchange over MCP, checkout-free: governed attach, metadata-only listing, and content
// as native image blocks, bounded text or host-issued links — never base64 in model-visible text.

const REVISION = "e".repeat(40);
const NOW = 1_900_000_000_000;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7, 7, 7]);

function world(
  capabilities: string[] = ["issues:comment", "artifacts:write"],
  verification?: Record<string, unknown>,
) {
  const gh = createArtifactGitHub();
  const repo = gh.repo("acme/widgets", "bot");
  gh.issue(repo, 3, "alice", "Please build it.");
  const config = baseConfig({
    ...(verification && { verification }),
    repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
    security: {
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
      capabilities,
    },
  });
  const configText = `${JSON.stringify(config)}\n`;
  const requests: Parameters<RemoteGovernanceHost["authorize"]>[0][] = [];
  const links: { filename: string; bytes: number; sha256: string }[] = [];
  let allow = true;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === "api.github.com" && url.pathname === "/user")
      return Response.json({ login: "bot" });
    // The trusted configuration, read back at its revision (confirmTrustedConfig).
    if (url.pathname === "/repos/acme/widgets/contents/comforge.config.json") {
      const body = Buffer.from(configText);
      return Response.json({
        type: "file",
        path: "comforge.config.json",
        size: body.byteLength,
        encoding: "base64",
        content: body.toString("base64"),
        sha: "1".repeat(40),
      });
    }
    return gh.fetchImpl(input, init);
  }) as typeof fetch;
  const host = (withLinks: boolean): RemoteHost => ({
    trustedConfig: () => ({ revision: REVISION, text: configText, observedAt: NOW - 1000 }),
    credentials: () => repo.token,
    fetchImpl,
    now: () => NOW,
    governance: () => ({
      credentials: () => repo.token,
      operations: {
        get: async () => null,
        create: async () => true,
        replace: async () => true,
      } as never,
      authorize: (request) => {
        requests.push(request);
        return allow
          ? { allow: true, authority: "test-host" }
          : { allow: false, reason: "scope missing" };
      },
    }),
    ...(withLinks
      ? {
          artifactDownload: async (f: { filename: string; bytes: Uint8Array }) => {
            links.push({
              filename: f.filename,
              bytes: f.bytes.byteLength,
              sha256: createHash("sha256").update(f.bytes).digest("hex"),
            });
            return {
              url: `https://host.example/dl/${links.length}`,
              expiresAt: new Date(NOW + 600_000).toISOString(),
            };
          },
        }
      : {}),
  });
  async function open(
    profiles: Principal["profiles"],
    withLinks = false,
    era: "legacy" | "modern" = TEST_ERA,
  ) {
    const s = await connect(
      {
        repositories: [],
        remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
        remote: host(withLinks),
        host: {
          runtime: () => {
            throw new Error("no runtime without a checkout");
          },
        },
        principal: { id: "owner", profiles, repositories: "*" } as Principal,
        transport: "http",
      },
      era,
    );
    const client = s.client;
    const raw = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args });
    // biome-ignore lint/suspicious/noExplicitAny: tests read results by path
    const call = async (name: string, args: Record<string, unknown>): Promise<any> =>
      JSON.parse(((await raw(name, args)).content as { text: string }[])[0]?.text ?? "null");
    return { raw, call, close: s.close };
  }
  return {
    gh,
    repo,
    requests,
    links,
    open,
    deny: () => {
      allow = false;
    },
  };
}

const files = [
  { filename: "mockup.png", contentBase64: Buffer.from(png).toString("base64") },
  { filename: "bench.json", text: '{"p95":120}\n' },
  { filename: "dump.bin", contentBase64: Buffer.from([1, 2, 3, 0, 255]).toString("base64") },
];

describe("artifact exchange over MCP", () => {
  test("attach is planned, authorized by the host as publish-artifacts, published once and replayed", async () => {
    const w = world();
    const s = await w.open(["publisher"]);
    const args = { repository: "widgets", issue: 3, files, purpose: "input" };
    const plan = await s.call("comforge_artifacts_attach", { ...args, execute: false });
    console.log("DBG", JSON.stringify(plan).slice(0, 600));
    expect(plan.ok).toBe(true);
    expect(plan.data.executed).toBe(false);
    expect(w.requests).toHaveLength(0);
    const first = await s.call("comforge_artifacts_attach", { ...args, execute: true });
    expect(first.data.action).toBe("created");
    expect(w.requests).toEqual([
      expect.objectContaining({
        command: "publish-artifacts",
        repository: "acme/widgets",
        principal: "owner",
      }),
    ]);
    const ctx = w.requests[0]?.context as { files: { filename: string; sha256: string }[] };
    expect(ctx.files.map((f) => f.filename)).toEqual(["mockup.png", "bench.json", "dump.bin"]);
    expect(ctx.files[0]?.sha256).toBe(createHash("sha256").update(png).digest("hex"));
    // Everything the publication sets is in front of the host, not only the files.
    expect(Object.keys(w.requests[0]?.context ?? {}).sort()).toEqual(
      [
        "audience",
        "commit",
        "deletable",
        "expiresAt",
        "files",
        "note",
        "operation",
        "purpose",
        "supersedes",
        "target",
      ].sort(),
    );
    const again = await s.call("comforge_artifacts_attach", { ...args, execute: true });
    expect(again.data.action).toBe("replayed");
    expect(w.repo.issues.get(3)?.comments).toHaveLength(1);
    await s.close();
  });

  test("a refused authorization stores nothing; a missing capability is refused before the host is asked", async () => {
    const w = world();
    w.deny();
    const s = await w.open(["publisher"]);
    const r = await s.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      execute: true,
    });
    expect(r.code).toBe("unauthorized");
    expect(w.repo.releases).toHaveLength(0);
    expect(w.repo.issues.get(3)?.comments).toHaveLength(0);
    const nocap = world(["issues:comment"]);
    const t = await nocap.open(["publisher"]);
    const n = await t.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      execute: true,
    });
    expect(n.code).toBe("policy-denied");
    expect(nocap.requests).toHaveLength(0);
  });

  test("images arrive as image content, text as bounded untrusted text, never base64 in the text", async () => {
    const w = world();
    const pub = await w.open(["publisher"]);
    const r = await pub.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      execute: true,
    });
    const ids = Object.fromEntries(
      (r.data.manifests as { filename: string; id: string }[]).map((m) => [m.filename, m.id]),
    );
    const s = await w.open(["read-only"]);
    const listed = await s.call("comforge_artifacts", { repository: "widgets", issue: 3 });
    expect(listed.data.artifacts).toHaveLength(3);
    expect(JSON.stringify(listed)).not.toContain(Buffer.from(png).toString("base64"));

    const image = await s.raw("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["mockup.png"],
    });
    const blocks = image.content as {
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }[];
    expect(blocks.map((b) => b.type)).toEqual(["text", "image"]);
    expect(blocks[1]).toMatchObject({
      mimeType: "image/png",
      data: Buffer.from(png).toString("base64"),
    });
    expect(blocks[0]?.text).not.toContain(Buffer.from(png).toString("base64"));
    expect(JSON.stringify(image.structuredContent)).not.toContain(
      Buffer.from(png).toString("base64"),
    );
    expect(JSON.parse(blocks[0]?.text as string).data.manifest.verified).toBe(true);

    const json = await s.call("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["bench.json"],
    });
    expect(json.data.delivery).toBe("text");
    expect(json.data.text).toEqual({ text: '{"p95":120}\n', truncated: false, trust: "untrusted" });

    const bin = await s.call("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["dump.bin"],
    });
    expect(bin.data.delivery).toBe("none");
    expect(bin.data.retrieve).toContain("comforge artifacts pull --issue 3");
  });

  test("a verification report is read as a claim for one commit; a forged one is not read at all", async () => {
    const report = readFileSync(
      path.join(import.meta.dir, "../../verification/test/sample-report.json"),
      "utf8",
    );
    const forged = report.replace('"complete": true', '"complete": false');
    expect(forged).not.toBe(report);
    const on = { ...baseConfig({}).verification, engine: { enabled: true } };
    const w = world(undefined, on);
    const pub = await w.open(["publisher"]);
    const r = await pub.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files: [
        { filename: "verification.json", text: report },
        { filename: "forged.json", text: forged },
        { filename: "bench.json", text: '{"p95":120}\n' },
      ],
      purpose: "evidence",
      execute: true,
    });
    const s = await w.open(["read-only"]);
    const read = async (name: string, more = {}) => {
      const { id } = (r.data.manifests as { filename: string; id: string }[]).find(
        (m) => m.filename === name,
      ) as { id: string };
      const c = await s.call("comforge_artifact_content", {
        repository: "widgets",
        issue: 3,
        id,
        ...more,
      });
      return c.data.verification;
    };
    const { head } = JSON.parse(report).results[0].report;
    const good = await read("verification.json", { expectHead: head });
    expect(good).toMatchObject({ state: "read", standing: "claimed-by-the-file", current: true });
    expect(good.questions[0]).toMatchObject({ scope: "graph", claims: "proved" });
    expect((await read("verification.json", { expectHead: "b".repeat(40) })).current).toBe(false);
    expect((await read("verification.json")).current).toBeNull();
    expect(await read("forged.json")).toEqual({
      state: "unreadable",
      why: "an answer contradicts its own evidence",
    });
    expect(await read("bench.json")).toBeUndefined();
    // Off is off: what somebody attached is text then, and nothing more is said of it.
    const { verificationEvidence } = await import("@comforge/cli");
    const loader = {
      resolve: () => {
        throw new Error("loaded");
      },
      load: async () => ({}),
    };
    expect(await verificationEvidence(report, { enabled: false, loader })).toEqual({
      state: "unavailable",
      why: "verification.engine is not enabled for this repository",
    });
  });

  test("a report about a repository's own models is read as a claim too, and nothing is started", async () => {
    const report = readFileSync(
      path.join(import.meta.dir, "../../verification/test/sample-model-report.json"),
      "utf8",
    );
    const w = world(undefined, { ...baseConfig({}).verification, engine: { enabled: true } });
    const pub = await w.open(["publisher"]);
    const r = await pub.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files: [
        { filename: "models.json", text: report },
        { filename: "forged.json", text: report.replace('"refused": 23', '"refused": 0') },
      ],
      purpose: "evidence",
      execute: true,
    });
    const s = await w.open(["read-only"]);
    const read = async (name: string) => {
      const id = (r.data.manifests as { filename: string; id: string }[]).find(
        (m) => m.filename === name,
      )?.id;
      const { head } = JSON.parse(report);
      const args = { repository: "widgets", issue: 3, id, expectHead: head };
      return (await s.call("comforge_artifact_content", args)).data.verification;
    };
    expect(await read("models.json")).toMatchObject({
      state: "read",
      standing: "claimed-by-the-file",
      current: true,
      questions: [
        {
          model: "acme-download/v1",
          claims: "proved",
          consumer: { namespace: "acme", guards: { caught: 3, redundant: 1, open: [] } },
        },
        { model: "acme-quota/v1" },
      ],
    });
    expect(await read("forged.json")).toMatchObject({ state: "unreadable" });
  });

  test("a host that issues download links gets a resource_link for a binary", async () => {
    const w = world();
    const pub = await w.open(["publisher"]);
    const r = await pub.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      execute: true,
    });
    const id = (r.data.manifests as { filename: string; id: string }[]).find(
      (m) => m.filename === "dump.bin",
    )?.id;
    const s = await w.open(["read-only"], true);
    const res = await s.raw("comforge_artifact_content", { repository: "widgets", issue: 3, id });
    const blocks = res.content as { type: string; uri?: string; name?: string }[];
    expect(blocks.map((b) => b.type)).toEqual(["text", "resource_link"]);
    expect(blocks[1]).toMatchObject({ uri: "https://host.example/dl/1", name: "dump.bin" });
    expect(w.links).toEqual([
      { filename: "dump.bin", bytes: 5, sha256: sha(Buffer.from([1, 2, 3, 0, 255])) },
    ]);
  });

  test("a read-only principal cannot discover or call attach, and only thread URLs are fetched", async () => {
    const w = world();
    const s = await w.open(["read-only"]);
    // An unlisted tool is a protocol error (-32602, SDK v2), never executed.
    await expect(
      s.raw("comforge_artifacts_attach", {
        repository: "widgets",
        issue: 3,
        files,
        purpose: "input",
        execute: false,
      }),
    ).rejects.toThrow("comforge_artifacts_attach not found");
    expect(w.requests).toHaveLength(0);
    const u = await s.call("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      url: "https://github.com/user-attachments/assets/00000000-0000-4000-8000-0000000000aa",
    });
    expect(u.code).toBe("not-found");
  });
});

// Remote clients differ in which content they pass to the model (a ChatGPT connector, measured
// 2026-12-03, kept the structured result and dropped the image block). The caller can ask for the
// same verified bytes another way, and every result names a durable browser link as a fallback.
describe("delivery choices and the browser fallback", () => {
  async function published(w: ReturnType<typeof world>) {
    const pub = await w.open(["publisher"]);
    const r = await pub.call("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      deletable: true,
      execute: true,
    });
    return Object.fromEntries(
      (r.data.manifests as { filename: string; id: string }[]).map((m) => [m.filename, m.id]),
    );
  }

  test("resource delivery returns the verified bytes as an embedded resource, never in the JSON", async () => {
    const w = world();
    const ids = await published(w);
    const s = await w.open(["read-only"]);
    const res = await s.raw("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["mockup.png"],
      delivery: "resource",
    });
    const blocks = res.content as {
      type: string;
      text?: string;
      resource?: { uri: string; mimeType: string; blob: string };
    }[];
    expect(blocks.map((b) => b.type)).toEqual(["text", "resource"]);
    expect(blocks[1]?.resource).toEqual({
      uri: `comforge-artifact://acme/widgets/${ids["mockup.png"]}`,
      mimeType: "image/png",
      blob: Buffer.from(png).toString("base64"),
    });
    expect(blocks[0]?.text).not.toContain(Buffer.from(png).toString("base64"));
    expect(JSON.parse(blocks[0]?.text as string).data.delivery).toBe("resource");
  });

  test("link delivery hands an image over as a host download link", async () => {
    const w = world();
    const ids = await published(w);
    const s = await w.open(["read-only"], true);
    const res = await s.raw("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["mockup.png"],
      delivery: "link",
    });
    expect((res.content as { type: string }[]).map((b) => b.type)).toEqual([
      "text",
      "resource_link",
    ]);
    expect(w.links).toEqual([
      { filename: "mockup.png", bytes: png.byteLength, sha256: sha(Buffer.from(png)) },
    ]);
  });

  test("every result names the durable browser link of the stored file", async () => {
    const w = world();
    const ids = await published(w);
    const s = await w.open(["read-only"]);
    const r = await s.call("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["dump.bin"],
    });
    expect(r.data.web).toMatch(
      /^https:\/\/github\.com\/acme\/widgets\/releases\/download\/untagged-\d+\/art_[0-9a-f]{24}__dump\.bin$/,
    );
  });

  test("an unknown delivery is refused by the input contract", async () => {
    const w = world();
    const ids = await published(w);
    const s = await w.open(["read-only"]);
    const r = await s.raw("comforge_artifact_content", {
      repository: "widgets",
      issue: 3,
      id: ids["mockup.png"],
      delivery: "inline-html",
    });
    expect(r.isError).toBe(true);
  });
});

/** A stored (uncompressed) zip: enough structure for the archive inspector, nothing inflated. */
function storedZip(entries: { name: string; data: string }[]): Uint8Array {
  const crc = (b: Uint8Array) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = enc.encode(e.data);
    const sum = crc(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint32(14, sum, true);
    l.setUint32(18, data.length, true);
    l.setUint32(22, data.length, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint32(16, sum, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const size = centrals.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22);
  const d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, entries.length, true);
  d.setUint16(10, entries.length, true);
  d.setUint32(12, size, true);
  d.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const x of [...locals, ...centrals, end]) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

const sha = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest("hex");

describe("artifact bytes arrive exactly, in both protocol eras", () => {
  const markdown = "# Review notes\n\n<script>alert(1)</script> [x](javascript:alert(1))\n";
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  );
  const xlsx = storedZip([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "xl/workbook.xml", data: "<workbook/>" },
  ]);
  const archive = storedZip([
    { name: "notes.txt", data: "ok" },
    { name: "../escape.txt", data: "no" },
  ]);
  const fixtures = [
    { filename: "mockup.png", contentBase64: Buffer.from(png).toString("base64") },
    { filename: "notes.md", text: markdown },
    { filename: "spec.pdf", contentBase64: pdf.toString("base64") },
    { filename: "sheet.xlsx", contentBase64: Buffer.from(xlsx).toString("base64") },
    { filename: "bundle.zip", contentBase64: Buffer.from(archive).toString("base64") },
  ];
  const original: Record<string, string> = {
    "mockup.png": sha(Buffer.from(png)),
    "notes.md": sha(Buffer.from(markdown)),
    "spec.pdf": sha(pdf),
    "sheet.xlsx": sha(xlsx),
    "bundle.zip": sha(archive),
  };

  for (const era of ["legacy", "modern"] as const)
    test(`${era}: image, embedded resource, text and link deliveries carry the original bytes`, async () => {
      const w = world();
      const pub = await w.open(["publisher"], false, era);
      const r = await pub.call("comforge_artifacts_attach", {
        repository: "widgets",
        issue: 3,
        files: fixtures,
        purpose: "input",
        execute: true,
      });
      expect(r.ok).toBe(true);
      const ids = Object.fromEntries(
        (r.data.manifests as { filename: string; id: string }[]).map((m) => [m.filename, m.id]),
      );
      const s = await w.open(["read-only"], true, era);
      // biome-ignore lint/suspicious/noExplicitAny: blocks are read by path
      const blocks = async (filename: string, delivery?: string): Promise<any[]> =>
        (
          await s.raw("comforge_artifact_content", {
            repository: "widgets",
            issue: 3,
            id: ids[filename],
            ...(delivery ? { delivery } : {}),
          })
        ).content as never;

      const image = await blocks("mockup.png");
      expect(image[1]).toMatchObject({ type: "image", mimeType: "image/png" });
      expect(sha(Buffer.from(image[1].data, "base64"))).toBe(original["mockup.png"] as string);

      for (const name of ["mockup.png", "spec.pdf"]) {
        const res = await blocks(name, "resource");
        expect(res[1].type).toBe("resource");
        expect(res[1].resource.uri).toStartWith("comforge-artifact://acme/widgets/");
        expect(sha(Buffer.from(res[1].resource.blob, "base64"))).toBe(original[name] as string);
      }
      expect((await blocks("spec.pdf", "resource"))[1].resource.mimeType).toBe("application/pdf");

      // Markdown is bounded, untrusted text: returned as is, never rendered or executed here.
      const md = JSON.parse((await blocks("notes.md"))[0].text);
      expect(md.data.delivery).toBe("text");
      expect(md.data.text).toEqual({ text: markdown, truncated: false, trust: "untrusted" });

      // A PDF, a spreadsheet and an archive the client cannot take as an image go as links to
      // the host's download, which received exactly the stored bytes.
      for (const [name, mime] of [
        ["spec.pdf", "application/pdf"],
        ["sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
        ["bundle.zip", "application/zip"],
      ] as const) {
        const link = await blocks(name);
        expect(link[1]).toMatchObject({ type: "resource_link", name, mimeType: mime });
        const body = JSON.parse(link[0].text);
        expect(body.data.delivery).toBe("link");
        expect(w.links.at(-1)).toMatchObject({ filename: name, sha256: original[name] });
      }

      // The archive's directory is inspected, never extracted: a traversal entry is named.
      const zip = JSON.parse((await blocks("bundle.zip"))[0].text);
      expect(JSON.stringify(zip.data.archive)).toContain("path-traversal");
      expect(JSON.stringify(zip.data.archive)).toContain("../escape.txt");
      await pub.close();
      await s.close();
    });
});
