import { describe, expect, test } from "bun:test";
import { runArchitecture } from "../src/architecture.ts";
import type { DependencyGraph } from "../src/graph.ts";
import { ArchitecturePolicySchema } from "../src/policy.ts";
import { diffPolicy } from "../src/policyDiff.ts";
import type { Repository } from "../src/repository.ts";

/** What a policy change is called, against what it does to a check of the same imports. */
interface D {
  id: string;
  root: string;
  mayImport?: string[];
}
const SHA = "0".repeat(64);
const RULES: object[] = [{ id: "domains", type: "domain-dependencies", severity: "error" }];
const policy = (domains: D[], rules = RULES) => ({
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"] } },
  coverage: { require: ["typescript"] },
  graphImport: { trustedProducers: [{ producer: "test", reason: "made by this test" }] },
  domains: domains.map((d) => ({ description: `${d.id}.`, ...d })),
  rules,
});
const cls = (before: D[], after: D[], rules = RULES) =>
  diffPolicy(
    "architecture",
    "comforge.architecture.json",
    JSON.stringify(policy(before, rules)),
    JSON.stringify(policy(after, rules)),
  );

function graphOf(edges: [string, string][], listed: string[]): DependencyGraph {
  return {
    schema: "comforge-dependency-graph/v1",
    provenance: { producer: "test" },
    analyzers: [{ id: "typescript", language: "typescript", status: "complete" }],
    files: listed.map((path) => ({
      path,
      analyzer: "typescript",
      language: "typescript",
      parsed: true,
      sha256: SHA,
    })),
    edges: edges.map(([from, to]) => ({
      from,
      to,
      specifier: to,
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
      line: 1,
      analyzer: "typescript",
    })),
    diagnostics: [],
  };
}
async function errors(
  domains: D[],
  edges: [string, string][],
  listed?: string[],
): Promise<string[]> {
  const files = listed ?? [...new Set(edges.flat())];
  const known = new Set([...files, ...edges.flat()]);
  const none = () => undefined;
  const repo = {
    root: "/",
    realRoot: "/",
    walk: (prefixes: readonly string[]) =>
      files.filter((f) => prefixes.some((p) => p === "" || f.startsWith(`${p}/`))),
    exists: (p: string) => known.has(p),
    isDirectory: () => false,
    list: () => [],
    readText: none,
    readBytes: none,
    size: (p: string) => (known.has(p) ? 1 : undefined),
    sha256: (p: string) => (known.has(p) ? SHA : undefined),
    tracked: () => files,
    staged: () => [],
    deleted: () => [],
    gitAvailable: () => true,
    isShallow: () => false,
    resolveCommit: none,
    ancestorsOf: none,
    objectInfo: none,
    blobDigests: none,
  } satisfies Repository;
  const loaded = {
    policy: ArchitecturePolicySchema.parse(policy(domains)),
    identity: { path: "p", digest: SHA },
  };
  const r = await runArchitecture({ repo, loaded, mode: "validate", graph: graphOf(edges, files) });
  return r.findings.filter((f) => f.severity === "error").map((f) => `${f.path} ${f.message}`);
}

const a: D = { id: "a", root: "src/a" };
const b: D = { id: "b", root: "src/b" };

describe("a domain added inside another", () => {
  test("that may import more than the one it is cut out of is no tightening: the import that failed passes", async () => {
    const hole: D = { id: "hole", root: "src/a/x", mayImport: ["a", "b"] };
    const edge: [string, string][] = [["src/a/x/f.ts", "src/b/y.ts"]];
    expect([
      (await errors([a, b], edge)).length,
      (await errors([a, b, hole], edge)).length,
    ]).toEqual([1, 0]);
    const d = cls([a, b], [a, b, hole]);
    expect(d.classification).toBe("mixed");
    expect(d.changes.filter((c) => c.effect === "relaxed")).toMatchObject([
      {
        pointer: "/domains/hole",
        code: "domain-lifts-ban",
        detail: expect.stringContaining("src/b"),
      },
    ]);
  });
  test("two domains with one root or one id: which counts is a matter of order, so it is unknown", () => {
    const hole: D = { id: "hole", root: "src/a", mayImport: ["b"] };
    expect(cls([a, b], [hole, a, b]).classification).toBe("unknown");
    expect(cls([a, hole, b], [hole, a, b]).classification).toBe("unknown");
    const twin: D = { id: "a", root: "src/a/x", mayImport: ["b"] };
    expect(cls([a, b], [twin, a, b]).classification).toBe("unknown");
    expect(cls([a, hole, b], [a, hole, b]).classification).toBe("unchanged");
  });
  test("a name that something already used starts to mean something", async () => {
    const door: D = { id: "door", root: "src/b/public" };
    const names: D = { ...a, mayImport: ["door"] };
    const edges: [string, string][] = [["src/a/f.ts", "src/b/public/y.ts"]];
    expect(await errors([names, b], edges)).toHaveLength(1);
    expect(await errors([names, b, door], edges)).toEqual([]);
    expect(cls([names, b], [names, b, door]).classification).toBe("mixed");
    const exceptions = [{ fromDomain: "hole", toFile: "src/b/y.ts", reason: "reviewed earlier" }];
    const rules = [{ id: "domains", type: "domain-dependencies", severity: "error", exceptions }];
    expect(cls([a, b], [a, b, { id: "hole", root: "src/a/x" }], rules).classification).toBe(
      "mixed",
    );
  });
  test("over files without a domain it matters only where a rule watches them", () => {
    const z: D = { id: "z", root: "src/z", mayImport: ["b"] };
    const watching = (glob: string) => [
      ...RULES,
      { id: "unowned", type: "unmodeled-dependency", severity: "error", watch: [glob] },
    ];
    expect(cls([a, b], [a, b, z], watching("src/**")).classification).toBe("mixed");
    expect(cls([a, b], [a, b, z], watching("src/z/deep/**")).classification).toBe("mixed");
    expect(cls([a, b], [a, b, z], watching("tools/**")).classification).toBe("tightened");
    expect(cls([a, b], [a, b, { id: "z", root: "src/z" }], watching("src/**")).classification).toBe(
      "tightened",
    );
  });
  test("that may import no more, or that nothing owned before, is a tightening", () => {
    const wide: D = { ...a, mayImport: ["b"] };
    expect(
      cls([wide, b], [wide, b, { id: "in", root: "src/a/x", mayImport: ["b"] }]).classification,
    ).toBe("tightened");
    expect(
      cls([a, b], [a, b, { id: "in", root: "src/a/x", mayImport: ["a"] }]).classification,
    ).toBe("tightened");
    expect(
      cls([a, b], [a, b, { id: "c", root: "src/c", mayImport: ["a", "b"] }]).classification,
    ).toBe("tightened");
  });
  test("a way out through a second new domain is found", () => {
    // `door` holds files that `a` may not import; `hole` in `a` may import `door`.
    const door: D = { id: "door", root: "src/b/public" };
    const hole: D = { id: "hole", root: "src/a/x", mayImport: ["door"] };
    expect(cls([a, b], [a, b, door, hole]).classification).toBe("mixed");
  });

  test("over a watched folder: an import that the watching rule failed and no other rule fails", () => {
    const watch = (more = {}) => ({
      id: "unowned",
      type: "unmodeled-dependency",
      severity: "error",
      watch: ["src/**"],
      ...more,
    });
    const domains = (more = {}) => ({
      id: "domains",
      type: "domain-dependencies",
      severity: "error",
      ...more,
    });
    const over = (...rules: object[]) => cls([b], [a, b], rules).classification;
    expect(over(watch())).toBe("mixed");
    expect(over(watch(), domains({ severity: "warning" }))).toBe("mixed");
    expect(over(watch({ ignoreKinds: [] }), domains())).toBe("mixed");
    // Nothing that failed before passes now.
    expect(over(watch(), domains())).toBe("tightened");
    const z: D = { id: "z", root: "src/z", mayImport: ["b"] };
    expect(cls([b], [b, z], [watch({ severity: "warning" }), domains()]).classification).toBe(
      "tightened",
    );
    const cycles = [{ id: "cycles", type: "cycles", severity: "error" }];
    expect(
      cls([a, b], [a, b, { id: "in", root: "src/a/x", mayImport: ["b"] }], cycles).classification,
    ).toBe("tightened");
    const exceptions = [{ fromDomain: "z", toFile: "src/b/y.ts", reason: "reviewed earlier" }];
    const plain: D = { id: "z", root: "src/z" };
    expect(cls([b], [b, plain], [domains({ exceptions })]).classification).toBe("tightened");
    expect(cls([b], [b, plain], [watch(), domains({ exceptions })]).classification).toBe("mixed");
    // The rule that excepts it may be new as well.
    const text = (d: D[], rules: object[]) => JSON.stringify(policy(d, rules));
    const both = diffPolicy(
      "architecture",
      "p",
      text([b], [watch()]),
      text([b, plain], [watch(), domains({ exceptions })]),
    );
    expect(both.classification).toBe("mixed");
  });

  test("the owned roots of a literal rule: what a change of them does depends on the literals", () => {
    const rule = (owners: string[]) => [
      {
        id: "literals",
        type: "literal-ownership",
        severity: "error",
        from: ["src/**"],
        owners: owners.map((x) => ({
          owner: `src/${x}/layout.ts`,
          label: x,
          roots: [x],
          reason: "one definition of a layout",
        })),
      },
    ];
    const change = (x: string[], y: string[]) => {
      try {
        const text = (r: string[]) => JSON.stringify(policy([a, b], rule(r)));
        return diffPolicy("architecture", "p", text(x), text(y)).classification;
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect([change(["x", "y"], ["x"]), change(["x"], ["x", "y"])]).toEqual(["unknown", "unknown"]);
  });

  test("whatever is added: a change that lets a failing import pass is never called stricter or equal", async () => {
    let seed = 11;
    const pick = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) % n;
    };
    const ROOTS = ["src/a", "src/a/x", "src/a/x/y", "src/b", "src/b/z", "src/c", "lib"];
    let let_through = 0;
    for (let n = 0; n < 1500; n++) {
      const roots = ROOTS.filter(() => pick(10) < 6);
      const all = roots.map((root, i) => ({
        id: `d${i}`,
        root,
        mayImport: roots.flatMap((_, j) => (j !== i && pick(10) < 4 ? [`d${j}`] : [])),
      }));
      const before = all.filter(() => pick(10) < 7);
      const names = new Set(before.map((d) => d.id));
      // What stays is unchanged. In half of the cases the base names domains that it does not have yet.
      const dangling = pick(2) === 0;
      const base = before.map((d) => ({
        ...d,
        mayImport: d.mayImport.filter((m) => dangling || names.has(m)),
      }));
      const head = [...base, ...all.filter((d) => !names.has(d.id))];
      const files = ROOTS.map((r) => `${r}/f.ts`);
      const edges = files.flatMap((f) =>
        files.filter((t) => t !== f).map((t) => [f, t] as [string, string]),
      );
      const key = (list: string[]) =>
        new Set(list.map((m) => /^(\S+) imports "([^"]+)"/.exec(m)?.slice(1).join(">")));
      const [was, now] = [key(await errors(base, edges)), key(await errors(head, edges))];
      if ([...was].every((k) => now.has(k))) continue;
      let_through++;
      expect([
        JSON.stringify(head),
        ["tightened", "equivalent"].includes(cls(base, head).classification),
      ]).toEqual([JSON.stringify(head), false]);
    }
    expect(let_through).toBeGreaterThan(50);
  });
});

describe("an imported file that no analyzer lists", () => {
  test("belongs to the domain of its folder", async () => {
    const edges: [string, string][] = [
      ["src/a/x.ts", "src/b/data.json"],
      ["src/a/x.ts", "src/b/h.js"],
      ["src/a/x.ts", "src/a/own.json"],
      ["src/a/x.ts", "README.md"],
    ];
    const found = await errors([a, b], edges, ["src/a/x.ts"]);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('imports "src/b/data.json"');
    expect(await errors([{ ...a, mayImport: ["b"] }, b], edges, ["src/a/x.ts"])).toEqual([]);
  });
});
