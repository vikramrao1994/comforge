/**
 * Small random graphs for the comparison: every kind of edge, relation and resolution, exceptions,
 * files in no domain, nested domains, files that import themselves, repeated edges and missing
 * analyzers. A seed names the whole series; nothing here knows the right answer.
 */
import { createHash } from "node:crypto";
import type { GraphFacts, PolicyFacts } from "./graph.ts";

export interface GeneratedCase {
  readonly id: string;
  readonly graph: GraphFacts & { readonly schema: string };
  readonly policy: PolicyFacts & { readonly schema: string };
}

function stream(seed: string): (n: number) => number {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

export function generateCase(seed: number, index: number): GeneratedCase {
  const id = `${seed}/${index}`;
  const pick = stream(`comforge-verification/case/${id}`);
  const of = <T>(all: readonly T[]): T => all[pick(all.length)] as T;
  const chance = (percent: number) => pick(100) < percent;
  const roots = ["src/a", "src/b", "src/b/inner", "src/c", "lib"].slice(0, 2 + pick(4));
  const domains = roots.map((root, i) => ({
    id: `d${i}`,
    root,
    description: `Domain ${i}.`,
    mayImport: roots.flatMap((_, j) => (j !== i && chance(45) ? [`d${j}`] : [])),
  }));
  const files = Array.from({ length: 3 + pick(12) }, (_, i) => ({
    path: `${of([...roots, ...roots, "tools", "src/bb"])}/f${i}.ts`,
    analyzer: "typescript",
    language: "typescript",
    parsed: true,
    sha256: "0".repeat(64),
  }));
  const kinds = ["runtime", "runtime", "runtime", "type", "dynamic", "build", "test", "unknown"];
  const relations = ["import", "import", "import", "reexport", "require", "dynamic-import"];
  const edges = Array.from({ length: pick(3 * files.length) }, (_, i) => {
    const resolution = chance(88) ? "resolved" : of(["external", "unresolved", "unsupported"]);
    const to = of(files).path;
    return {
      from: of(files).path,
      ...(resolution === "resolved" && { to }),
      specifier: resolution === "resolved" ? `~/${to}` : `pkg-${i}`,
      kind: of(kinds),
      relation: of(relations),
      resolution,
      line: 1 + pick(40),
      analyzer: "typescript",
    };
  });
  const both = pick(10);
  const missing = chance(15);
  return {
    id,
    graph: {
      schema: "comforge-dependency-graph/v1",
      ...({ provenance: { producer: "comforge-verification" } } as object),
      analyzers: [
        {
          id: "typescript",
          language: "typescript",
          status: chance(94) ? "complete" : "unavailable",
        } as { id: string; status: string },
      ],
      files,
      edges,
      diagnostics: [],
    },
    policy: {
      schema: "comforge-architecture-policy/v1",
      ...({
        graphImport: {
          trustedProducers: [
            { producer: "comforge-verification", reason: "generated for a comparison" },
          ],
        },
      } as object),
      analyzers: { typescript: { extensions: [".ts"] } },
      coverage: {
        require: ["typescript", ...(missing ? ["go"] : [])],
        parseFailures: "incomplete",
        unresolved: chance(80) ? "warn" : "incomplete",
        unsupported: "warn",
        acknowledged: [],
      },
      domains,
      rules: [
        ...(both !== 0
          ? [
              {
                id: "domains",
                type: "domain-dependencies",
                severity: "error",
                ignoreKinds: chance(80) ? ["type"] : ["type", "test"],
                exceptions: chance(30)
                  ? [{ fromDomain: of(domains).id, toFile: of(files).path, reason: "generated" }]
                  : [],
              },
            ]
          : []),
        ...(both !== 1
          ? [
              {
                id: "cycles",
                type: "cycles",
                severity: "error",
                kinds: chance(70) ? ["runtime"] : ["runtime", "dynamic"],
                relations: ["import", "reexport", "require"],
                scope: chance(70) ? "domains" : "sources",
              },
            ]
          : []),
      ],
    },
  };
}
