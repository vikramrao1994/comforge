import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { Client as V2Client } from "@modelcontextprotocol/client";
import { StdioClientTransport as V2StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createWorld, type World } from "./harness.ts";

// The `comforge-mcp` executable over real stdio: the operator picks repositories and
// profiles at launch, the server resolves the repository identity from the trusted config.
//
// Runs in its own `bun test` process (`bun run test:stdio`; the main run ignores this file).
// After these real server processes exit, Bun on CI runners intermittently stops observing
// child exits for the rest of that process, so every later synchronous git call in other
// files waited out its timeout. Do not fold it back into the main run.

let world: World;
afterEach(() => world?.dispose());
const BIN = path.join(import.meta.dir, "..", "src", "bin.ts");

async function launch(args: string[], extraEnv: Record<string, string> = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN, ...args],
    env: { ...world.env, ...extraEnv },
    stderr: "pipe",
  });
  const client = new Client({ name: "stdio-test", version: "0" });
  await client.connect(transport);
  return client;
}

describe("comforge-mcp over stdio", () => {
  test("defaults to read-only and names the repository by its configured name", async () => {
    world = createWorld();
    const client = await launch(["--repository", world.primary]);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain("comforge_status");
    expect(tools).not.toContain("comforge_start");
    const r = await client.callTool({ name: "comforge_capabilities", arguments: {} });
    const body = JSON.parse((r.content as { text: string }[])[0]?.text ?? "{}");
    expect(body.data.repositories).toEqual(["widgets"]);
    expect(body.data.principal).toEqual({ id: "local", profiles: ["read-only"] });
    expect(body.data.execution.available).toBe(true);
    const status = await client.callTool({
      name: "comforge_status",
      arguments: { repository: "widgets" },
    });
    expect(
      JSON.parse((status.content as { text: string }[])[0]?.text ?? "{}").data.initiatives,
    ).toEqual([]);
    await client.close();
  });

  test("--toolset lists one task kind's tools within the launch profiles, with its own instructions", async () => {
    world = createWorld();
    const client = await launch(
      [
        "--repository",
        world.primary,
        "--profile",
        "executor",
        "--profile",
        "publisher",
        "--toolset",
        "execution",
        "--no-knowledge",
      ],
      { ACME_TOKEN: "test-credential-present" },
    );
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "comforge_capabilities",
      "comforge_context",
      "comforge_deliver",
      "comforge_issue",
      "comforge_recover",
      "comforge_revise",
      "comforge_start",
      "comforge_tdd",
      "comforge_verify",
    ]);
    expect(client.getInstructions()).toContain("Repositories: widgets.");
    await client.close();
    // The same set under the default read-only profile: no executing or writing tool appears.
    const readOnly = await launch([
      "--repository",
      world.primary,
      "--toolset",
      "execution",
      "--no-knowledge",
    ]);
    expect((await readOnly.listTools()).tools.map((t) => t.name).sort()).toEqual([
      "comforge_capabilities",
      "comforge_context",
    ]);
    // No credential resolves in this world, so the GitHub read is left out and said so.
    expect(readOnly.getInstructions()).toContain("GitHub reads are not available here");
    await readOnly.close();
    // --offline leaves it out even with a credential.
    const offline = await launch(
      ["--repository", world.primary, "--toolset", "execution", "--no-knowledge", "--offline"],
      { ACME_TOKEN: "test-credential-present" },
    );
    expect((await offline.listTools()).tools.map((t) => t.name)).not.toContain("comforge_issue");
    await offline.close();
  });

  test("profiles chosen at launch widen discovery; unknown options refuse to start", async () => {
    world = createWorld();
    const client = await launch(["--repository", world.primary, "--profile", "executor"]);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain("comforge_verify");
    expect(tools).not.toContain("comforge_deliver");
    await client.close();
    const bad = Bun.spawnSync([process.execPath, BIN, "--profile", "root"], {
      env: world.env,
      cwd: world.primary,
    });
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr.toString()).toContain("unknown profile");
    const badSet = Bun.spawnSync([process.execPath, BIN, "--toolset", "everything"], {
      env: world.env,
      cwd: world.primary,
    });
    expect(badSet.exitCode).toBe(2);
    expect(badSet.stderr.toString()).toContain("unknown toolset");
  });
});

describe("comforge-mcp over stdio, both protocol eras (0.16.0)", () => {
  // The v1 client above is the 2025-era (`initialize`) path; these are the v2 SDK's clients.
  for (const mode of [{ pin: "2026-07-28" } as const, "auto" as const, "legacy" as const])
    test(`a v2 client negotiating ${JSON.stringify(mode)} gets the same tools and results`, async () => {
      world = createWorld();
      const client = new V2Client(
        { name: "stdio-v2", version: "0" },
        { versionNegotiation: { mode } },
      );
      await client.connect(
        new V2StdioClientTransport({
          command: process.execPath,
          args: [BIN, "--repository", world.primary],
          env: { ...world.env },
          stderr: "pipe",
        }),
      );
      expect(client.getProtocolEra()).toBe(mode === "legacy" ? "legacy" : "modern");
      const tools = (await client.listTools()).tools.map((t) => t.name);
      expect(tools).toContain("comforge_status");
      expect(tools).not.toContain("comforge_start");
      const caps = await client.callTool({ name: "comforge_capabilities", arguments: {} });
      expect(caps.structuredContent).toMatchObject({
        ok: true,
        data: { repositories: ["widgets"], principal: { id: "local", profiles: ["read-only"] } },
      });
      await client.close();
    });
});

describe("comforge-mcp --tasks (0.16.0)", () => {
  test("a 2026-07-28 client that declares Tasks runs comforge_verify as a task on the executable", async () => {
    world = createWorld();
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { z } = await import("zod");
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-stdio-tasks-"));
    const client = new V2Client(
      { name: "stdio-tasks", version: "0" },
      {
        versionNegotiation: { mode: { pin: "2026-07-28" } },
        extensions: [
          {
            id: "io.modelcontextprotocol/tasks",
            setup(ctx) {
              ctx.capability({});
              ctx.acceptResultType("tools/call", "task");
            },
          },
        ],
      },
    );
    await client.connect(
      new V2StdioClientTransport({
        command: process.execPath,
        args: [BIN, "--repository", world.primary, "--profile", "executor", "--tasks", dir],
        env: { ...world.env },
        stderr: "pipe",
      }),
    );
    expect(Object.keys(client.getServerCapabilities()?.extensions ?? {})).toContain(
      "io.modelcontextprotocol/tasks",
    );
    // biome-ignore lint/suspicious/noExplicitAny: wire results are read by path
    const request = (method: string, params: Record<string, unknown>): Promise<any> =>
      client.request({ method, params } as never, z.looseObject({}) as never);
    // Started in process (GitHub is the in-process fake); the executable shares its state.
    const { connect, principal } = await import("./harness.ts");
    const local = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["executor"]),
      transport: "stdio",
    });
    const started = await local.call("comforge_start", {
      repository: "widgets",
      initiative: "DEMO-401",
      issue: world.specIssue("DEMO-401"),
    });
    await local.close();
    const checkout = started.body.data.checkout as string;
    world.commitFile(checkout, "a.txt", "a\n", "feat: a\n\nTicket: DEMO-401");
    const task = await request("tools/call", {
      name: "comforge_verify",
      arguments: { repository: "widgets", initiative: "DEMO-401" },
    });
    expect(task.resultType).toBe("task");
    let done = task;
    for (let i = 0; i < 300 && done.status === "working"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      done = await request("tasks/get", { taskId: task.taskId });
    }
    expect(done.status).toBe("completed");
    expect(done.result.structuredContent.data.status).toBe("PASS");
    await client.close();
  }, 60_000);
});
