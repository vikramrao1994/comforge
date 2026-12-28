import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Bounds,
  ENGINE,
  type GraphInput,
  INPUT_SCHEMA,
  type Limits,
  LimitsSchema,
  type ModelId,
  type VerificationInput,
} from "../src/index.ts";

export const HEAD = "a".repeat(40);
export const BOUNDS: Bounds = { candidates: 3, jobs: 1, workers: 2, attempts: 3, concurrent: 2 };
export const limits = (over: Partial<Limits> = {}): Limits => LimitsSchema.parse(over);

export const input = (
  model: ModelId = "policy-relaxation/v1",
  over: Partial<VerificationInput> = {},
): VerificationInput => ({
  schema: INPUT_SCHEMA,
  repository: "acme/widgets",
  head: HEAD,
  model,
  bounds: BOUNDS,
  weaken: 0,
  ...over,
});

/** Two domains; `b` may import `a`. */
export const graph = (over: Partial<GraphInput> = {}): GraphInput => ({
  domains: [
    { id: "a", root: "src/a", may_import: [] },
    { id: "b", root: "src/b", may_import: ["a"] },
  ],
  files: ["src/a/x.ts", "src/b/y.ts"],
  edges: [1, 0, 0, 0],
  domain_rule: true,
  ignore_kinds: [1],
  exceptions: [],
  cycle_rule: true,
  cycle_kinds: [0],
  cycle_relations: [0, 1, 2],
  cycle_owned_only: true,
  required: ["typescript"],
  configured: ["typescript"],
  analyzers: [{ id: "typescript", status: "complete" }],
  gaps: [],
  ...over,
});

/** A well-formed answer, to be spoiled by a test. */
export const reply = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  protocol: 1,
  engine: ENGINE.version,
  model: "policy-relaxation/v1",
  outcome: "proved",
  reason: "",
  property: "",
  guards: [],
  states: 10,
  transitions: 20,
  depth: 3,
  relevant: 2,
  witness: [],
  graph: null,
  ...over,
});

export const digest = (text: string | Uint8Array): string =>
  createHash("sha256").update(text).digest("hex");

export const place = (): string => mkdtempSync(path.join(tmpdir(), "verification-test-"));

/** The owner's file for an executable that this test wrote. */
export function settingsFor(engine: string, sha256: string, dir = place()): string {
  const file = path.join(dir, "verification.json");
  writeFileSync(
    file,
    JSON.stringify({ schema: "comforge-verification-engine/v1", path: engine, sha256 }),
    { mode: 0o600 },
  );
  return file;
}

/** An engine that is a shell script: what a broken or hostile one might do. */
export function scripted(body: string): { file: string; sha256: string; settings: string } {
  const dir = place();
  const file = path.join(dir, "engine");
  const text = `#!/bin/sh\n${body}\n`;
  writeFileSync(file, text, { mode: 0o755 });
  return { file, sha256: digest(text), settings: settingsFor(file, digest(text), dir) };
}
