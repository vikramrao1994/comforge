/** Runs the existing TypeScript engine over a generated graph: a repository that is only a list. */
import { runArchitecture } from "../../packages/validation/src/architecture.ts";
import type { Report } from "../../packages/validation/src/contracts.ts";
import type { Repository } from "../../packages/validation/src/repository.ts";
import { CONTENT, type GraphCase } from "./graphs.ts";

export function runTypeScript(c: Pick<GraphCase, "graph" | "policy">): Promise<Report> {
  const files = c.graph.files.map((f) => f.path);
  const known = new Set(files);
  const none = () => undefined;
  const repo = {
    root: "/",
    realRoot: "/",
    walk: (prefixes: readonly string[]) =>
      files.filter((f) => prefixes.some((p) => p === "" || f === p || f.startsWith(`${p}/`))),
    exists: (p: string) => known.has(p),
    isDirectory: (p: string) => !known.has(p),
    list: () => [],
    readText: none,
    readBytes: none,
    size: (p: string) => (known.has(p) ? 1 : undefined),
    sha256: (p: string) => (known.has(p) ? CONTENT : undefined),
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
  return runArchitecture({ repo, loaded: c.policy, mode: "validate", graph: c.graph });
}
