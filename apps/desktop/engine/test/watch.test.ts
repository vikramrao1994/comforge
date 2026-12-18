import { describe, expect, test } from "bun:test";
import path from "node:path";
import { call } from "../host.ts";
import type { RuntimeLine } from "../protocol.ts";
import { watch } from "../watch.ts";
import { fixture } from "./fixture.ts";

async function run(f: ReturnType<typeof fixture>, options: { attended: boolean; consent?: boolean }) {
  const lines: RuntimeLine[] = [];
  const code = await watch(
    {
      env: f.env,
      configFile: f.configFile,
      attended: options.attended,
      interactive: () => options.consent ?? options.attended,
      maxCycles: 1,
    },
    { write: (t) => lines.push(JSON.parse(t)), closed: new Promise(() => {}) },
  );
  const exited = lines.find((l) => l.event === "exited") as Extract<RuntimeLine, { event: "exited" }>;
  return { code, lines, exited };
}

describe("the runtime child", () => {
  test("a disabled dispatcher does not start, and says why", async () => {
    const f = fixture({ over: { enabled: false } });
    const r = await run(f, { attended: true });
    expect(r.lines[0]?.event).toBe("starting");
    expect(r.exited.ok).toBe(false);
    expect(r.exited.error?.detail.reason).toBe("disabled");
    expect(r.code).toBe(1);
  });

  test("without the person's consent the engine refuses an undeclared deployment", async () => {
    const f = fixture();
    const unattended = await run(f, { attended: false });
    expect(unattended.exited.error?.detail.reason).toBe("isolation-unsupported");
    // The flag alone is not consent: the engine asks its embedder whether a person is present.
    const flagOnly = await run(f, { attended: true, consent: false });
    expect(flagOnly.exited.error?.detail.reason).toBe("attended-not-interactive");
  });

  test("an attended run is the engine's own attended mode and writes its heartbeat", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    // Paused: the loop takes no work and reads no tracker, so this needs no network.
    await call("p", "pause", {}, options);
    const r = await run(f, { attended: true });
    expect(r.exited.ok).toBe(true);
    expect(r.exited.mode).toBe("attended");
    expect(r.exited.cycles).toBe(1);
    expect(r.code).toBe(0);
    const status = await call("s", "status", {}, options);
    expect(status.ok && (status.result.heartbeat as { at: string | null }).at).not.toBeNull();
  });

  test("the engine process drains when its owner's pipe closes", async () => {
    const f = fixture();
    await call("p", "pause", {}, { env: f.env, configFile: f.configFile });
    const child = Bun.spawn(["bun", path.join(import.meta.dir, "../main.ts"), "watch", "--attended"], {
      env: { ...f.env, COMFORGE_DESKTOP_CONFIG: f.configFile },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const reader = child.stdout.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(JSON.parse(first.split("\n")[0] as string).event).toBe("starting");
    child.stdin.end();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    const events = rest
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l).event);
    expect(events).toContain("draining");
    expect(events.at(-1)).toBe("exited");
    expect(await child.exited).toBe(0);
  }, 20000);
});
