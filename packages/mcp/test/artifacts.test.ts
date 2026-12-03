import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createFakeGitHub as createArtifactGitHub } from "../../artifacts/test/fakeGitHub.ts";
import type { Principal } from "../src/contracts.ts";
import type { RemoteGovernanceHost, RemoteHost } from "../src/host.ts";
import { createComforgeMcpServer } from "../src/server.ts";
import { baseConfig } from "./harness.ts";

// Artifact exchange over MCP, checkout-free: governed attach, metadata-only listing, and content
// as native image blocks, bounded text or host-issued links — never base64 in model-visible text.

const REVISION = "e".repeat(40);
const NOW = 1_900_000_000_000;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7, 7, 7]);

function world(capabilities: string[] = ["issues:comment", "artifacts:write"]) {
  const gh = createArtifactGitHub();
  const repo = gh.repo("acme/widgets", "bot");
  gh.issue(repo, 3, "alice", "Please build it.");
  const config = baseConfig({
    repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
    security: {
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
      capabilities,
    },
  });
  const configText = `${JSON.stringify(config)}\n`;
  const requests: Parameters<RemoteGovernanceHost["authorize"]>[0][] = [];
  const links: { filename: string; bytes: number }[] = [];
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
            links.push({ filename: f.filename, bytes: f.bytes.byteLength });
            return {
              url: `https://host.example/dl/${links.length}`,
              expiresAt: new Date(NOW + 600_000).toISOString(),
            };
          },
        }
      : {}),
  });
  async function open(profiles: Principal["profiles"], withLinks = false) {
    const server = createComforgeMcpServer({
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
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(b);
    const raw = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args });
    // biome-ignore lint/suspicious/noExplicitAny: tests read results by path
    const call = async (name: string, args: Record<string, unknown>): Promise<any> =>
      JSON.parse(((await raw(name, args)).content as { text: string }[])[0]?.text ?? "null");
    return { raw, call, close: () => client.close() };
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
    expect(w.links).toEqual([{ filename: "dump.bin", bytes: 5 }]);
  });

  test("a read-only principal cannot discover or call attach, and only thread URLs are fetched", async () => {
    const w = world();
    const s = await w.open(["read-only"]);
    const r = await s.raw("comforge_artifacts_attach", {
      repository: "widgets",
      issue: 3,
      files,
      purpose: "input",
      execute: false,
    });
    expect(r.isError).toBe(true);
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
    expect(w.links).toEqual([{ filename: "mockup.png", bytes: png.byteLength }]);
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
