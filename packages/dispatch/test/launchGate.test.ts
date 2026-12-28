/**
 * Two dispatchers, one job, real processes (issue #232, R1). At each boundary of a launch the first one is
 * interrupted in every way that it can be, and the second does what an owner would have it do. Whatever the
 * order: never two clients at once, never a client of an attempt that lost its lease, nothing left running.
 * The client is a real program that writes down when it starts and ends; the clock and the order are fixed.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMemoryLedger, type Ledger } from "@comforge/ledger";
import type { AgentAdapter } from "../src/agents/adapter.ts";
import { claudeCode, codex, opencode } from "../src/agents/clients.ts";
import type { ProcessPort, StoredRecord } from "../src/index.ts";
import { processAlive, runSupervised, terminateGroup } from "../src/supervisor.ts";
import { config, DIGEST, newWorld, rig } from "./harness.ts";

const posix = process.platform !== "win32";

/** Where the first dispatcher is interrupted, in the order of a launch. */
const AT = [
  "launch-recorded",
  "gate-created",
  "process-recorded",
  "released",
  "client-running",
] as const;
/** What happens there. */
const WHAT = [
  "lease-lost-and-retried",
  "cancelled",
  "dispatcher-gone",
  "lease-lost",
  "record-refused",
] as const;
/** How the client behaves: what a race would need to show itself. */
const CLIENT = ["quick", "slow", "ignores-term", "fails", "reads-late"] as const;

/** Each supported way of starting a client, all over one stand-in program. */
const standIn = (real: AgentAdapter, prompt: "stdin" | "argument"): AgentAdapter => ({
  ...real,
  id: "claude-code",
  command: "claude",
  minVersion: "1.0.0",
  authArgs: null,
  capabilities: { ...real.capabilities, auth: "unverifiable", prompt },
  launch: (input) => real.launch(input),
  readOutcome: () => null,
});
const ADAPTERS: Record<string, AgentAdapter> = {
  "claude-code": standIn(claudeCode, "stdin"),
  codex: standIn(codex, "stdin"),
  opencode: standIn(opencode, "argument"),
};

const PROGRAM = `#!/bin/sh
[ "$1" = "--version" ] && { echo "9.9.9"; exit 0; }
log="$HOME/log"; me="$COMFORGE_DISPATCH_ATTEMPT"
how=$(cat "$HOME/how")
[ "$how" = ignores-term ] && trap '' TERM
# Whether another client of this job is alive now, asked of the system: a killed one writes no end.
for other in $(sed -n 's/^start [^ ]* //p' "$log" 2>/dev/null); do
  kill -0 "$other" 2>/dev/null && echo "beside $me $other" >> "$log"
done
echo "start $me $$" >> "$log"
case "$how" in
  slow|ignores-term) sleep 0.12 ;;
  reads-late) sleep 0.05; cat > /dev/null ;;
  fails) echo "end $me $$" >> "$log"; exit 3 ;;
esac
echo "end $me $$" >> "$log"
`;

interface Seen {
  beside: string[];
  started: string[];
  lateStarts: string[];
  left: number[];
  spawned: number;
}

async function schedule(
  adapter: AgentAdapter,
  at: (typeof AT)[number],
  what: (typeof WHAT)[number],
  how: (typeof CLIENT)[number],
): Promise<Seen> {
  const world = newWorld();
  const pids: number[] = [];
  let interrupted = false;
  let lost: string | null = null;
  let gone = false;
  const logged = () => {
    const file = path.join(world.root, "log");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };
  const inner = createMemoryLedger<StoredRecord>() as unknown as Ledger<StoredRecord>;
  const cfg = config({
    limits: { maxAttempts: 3 },
    agents: {
      default: "claude-code",
      allowed: ["claude-code"],
      clients: { "claude-code": { acceptUnverifiedAuth: true } },
    },
  });
  let second: ReturnType<typeof rig>;
  let id = "";

  /** The interruption outlives the run that it ends, so it is waited for at the end. */
  let going: Promise<void> = Promise.resolve();
  const interrupt = (): Promise<void> => {
    if (interrupted) return Promise.resolve();
    interrupted = true;
    going = happens();
    return going;
  };
  const happens = async () => {
    const job = await inner.get(id);
    const n = (job as unknown as { attempts?: { n: number }[] } | null)?.attempts?.at(-1)?.n;
    if (n === undefined) throw new Error("no attempt was recorded");
    const attempt = `${id}:a${n}`;
    // Released, a client may run on alone: it is recorded, and nothing starts while it lives. Before
    // that, whatever takes the launch away from the first dispatcher takes the client away too.
    if (at !== "released" && at !== "client-running") lost = attempt;
    if (what === "cancelled") {
      await second.dispatcher.cancel(id);
      return;
    }
    if (what === "dispatcher-gone") {
      // Killed: it writes nothing more, and the kernel closes its end of every pipe.
      gone = true;
      throw new Error("killed");
    }
    if (what === "record-refused") {
      refuse = true;
      return;
    }
    // The lease runs out while the first one sleeps.
    first.clock.now += 100 * 240_000;
    await second.dispatcher.reconcile();
    if (what === "lease-lost") return;
    // As an owner does it: end what still runs, and recover again once it has ended.
    let state: string | undefined = "uncertain";
    for (let i = 0; i < 400 && state === "uncertain"; i++) {
      const said = await second.dispatcher
        .recover(id, { execute: true, terminate: true, confirm: true })
        .catch(() => null);
      state = said?.state;
      if (state === "uncertain") await Bun.sleep(5);
    }
    if (state !== "blocked") return;
    // Only now is the first attempt over; whatever it starts from here on is late.
    lost = attempt;
    await second.dispatcher.retry(id, { execute: true }).catch(() => {});
    await second.dispatcher.runOnce({ execute: true });
  };
  let refuse = false;

  const port = (mine: boolean): ProcessPort => ({
    alive: processAlive,
    terminate: (pid) => void terminateGroup(pid, 50),
    async run(spec) {
      if (!spec.onSpawn) return runSupervised(spec);
      const { onSpawn } = spec;
      let after: Promise<void> | null = null;
      const r = await runSupervised({
        ...spec,
        graceMs: 50,
        onSpawn: async (p) => {
          pids.push(p.pid);
          if (mine && at === "gate-created") await interrupt();
          await onSpawn(p);
          if (mine && at === "released") await interrupt();
          if (mine && at === "client-running")
            after = (async () => {
              for (let i = 0; i < 100 && !logged().some((l) => l.startsWith("start")); i++)
                await Bun.sleep(3);
              await interrupt();
            })().catch(() => {});
        },
      });
      await after;
      if (gone && mine) throw new Error("killed");
      return r;
    },
  });
  const ledger = {
    ...inner,
    async replace(k: string, version: number, record: StoredRecord) {
      if (gone || refuse) throw new Error("the record cannot be written");
      const ok = await inner.replace(k, version, record);
      const job = record as { state?: string; attempts?: { process?: unknown }[] };
      const recorded = Boolean(job.attempts?.at(-1)?.process);
      if (
        ok &&
        job.state === "running" &&
        at === (recorded ? "process-recorded" : "launch-recorded")
      )
        await interrupt();
      return ok;
    },
  } as Ledger<StoredRecord>;

  const first = rig({
    world,
    ledger,
    config: cfg,
    agents: [adapter],
    processes: port(true),
    holder: "first",
  });
  second = rig({
    world,
    ledger: inner,
    config: cfg,
    agents: [adapter],
    processes: port(false),
    holder: "second",
    clock: first.clock,
  });
  mkdirSync(path.join(world.root, "bin"), { recursive: true });
  writeFileSync(path.join(world.root, "bin", "claude"), PROGRAM);
  chmodSync(path.join(world.root, "bin", "claude"), 0o755);
  writeFileSync(path.join(world.root, "how"), how);

  await second.dispatcher.scan({ record: true });
  id = (await second.store.list())[0]?.operationId as string;
  await second.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
  await first.dispatcher.runOnce({ execute: true }).catch(() => {});
  await going.catch(() => {});
  expect(interrupted).toBe(true);
  for (let i = 0; i < 300 && pids.some((pid) => processAlive({ pid, startToken: null })); i++)
    await Bun.sleep(5);

  const started = logged().flatMap((l) =>
    l.startsWith("start ") ? [l.split(" ")[1] as string] : [],
  );
  const beside = logged().filter((l) => l.startsWith("beside "));
  return {
    beside,
    started,
    // An attempt that was over before its client was released may not have started one.
    lateStarts:
      lost !== null && started.length > 0 && at !== "client-running"
        ? started.filter((a) => a === lost)
        : [],
    left: pids.filter((pid) => processAlive({ pid, startToken: null })),
    spawned: pids.length,
  };
}

describe.skipIf(!posix)("two dispatchers over one launch, with real processes", () => {
  for (const [name, adapter] of Object.entries(ADAPTERS))
    test(`${name}: ${AT.length * WHAT.length * CLIENT.length} orders, and never two clients or a late one`, async () => {
      const all = AT.flatMap((at) =>
        WHAT.flatMap((what) => CLIENT.map((how) => ({ at, what, how }))),
      );
      expect(all.length).toBeGreaterThanOrEqual(100);
      const bad: unknown[] = [];
      let clients = 0;
      let retried = 0;
      const next = all.values();
      await Promise.all(
        Array.from({ length: 12 }, async () => {
          for (const s of next) {
            const seen = await schedule(adapter, s.at, s.what, s.how);
            clients += seen.started.length;
            if (seen.started.some((a) => a.endsWith(":a2"))) retried++;
            if (
              seen.beside.length > 0 ||
              seen.lateStarts.length > 0 ||
              seen.left.length > 0 ||
              new Set(seen.started).size < seen.started.length
            )
              bad.push({ ...s, ...seen });
          }
        }),
      );
      expect(bad).toEqual([]);
      // The orders are not empty ones: clients did start, also those of a second attempt.
      expect(clients).toBeGreaterThan(40);
      // Every order that is retried got its second client, at each of the four boundaries.
      expect(retried).toBe(AT.length * CLIENT.length);
      console.log(
        `${name}: ${all.length} orders, ${clients} clients, ${retried} with a second attempt`,
      );
    }, 240_000);
});
