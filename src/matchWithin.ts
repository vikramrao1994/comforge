/**
 * Patterns that came with a repository, tried under a limit in time. Which regular expression is slow cannot
 * be told from its form, and a running one cannot be stopped from beside it in the same thread: Node stops
 * one in a context of its own, and elsewhere a short-lived process of this same runtime is ended.
 */
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const EACH_MS = 100;
const ALL_MS = 1500;
export interface Matches {
  matched: ReadonlySet<string>;
  stopped: string[];
}
const known = new Map<string, Matches>();

export function matchWithin(patterns: readonly string[], text: string): Matches {
  const key = JSON.stringify([patterns, text]);
  const before = known.get(key);
  if (before) return before;
  const made = process.versions.bun ? inProcess(patterns, text) : inContext(patterns, text);
  // One command asks for a few texts; a server for many.
  if (known.size > 200) known.clear();
  known.set(key, made);
  return made;
}

function inContext(patterns: readonly string[], text: string): Matches {
  const matched = new Set<string>();
  const stopped: string[] = [];
  const until = Date.now() + ALL_MS;
  for (const p of patterns) {
    if (Date.now() > until) {
      stopped.push(p);
      continue;
    }
    try {
      const hit = vm.runInNewContext(
        "new RegExp(p, 'u').test(t)",
        { p, t: text },
        { timeout: EACH_MS },
      );
      if (hit === true) matched.add(p);
    } catch {
      stopped.push(p);
    }
  }
  return { matched, stopped };
}

const CHILD = `const { p, t } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
p.forEach((x) => require("node:fs").writeSync(1, new RegExp(x, "u").test(t) ? "1" : "0"));`;
function inProcess(patterns: readonly string[], text: string): Matches {
  const r = spawnSync(process.execPath, ["-e", CHILD], {
    input: JSON.stringify({ p: patterns, t: text }),
    encoding: "utf8",
    timeout: ALL_MS,
    killSignal: "SIGKILL",
    env: {},
  });
  // One digit for each answer, in order; what was not answered in time is said to be stopped.
  const said = r.stdout ?? "";
  return {
    matched: new Set(patterns.filter((_, i) => said[i] === "1")),
    stopped: patterns.filter((_, i) => said[i] === undefined),
  };
}
