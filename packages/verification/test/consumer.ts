/** The fictional consumer of examples/verification-consumer, and an engine for it that a test makes up. */
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createModelEngine,
  ENGINES_SCHEMA,
  type Limits,
  type ModelEngineOptions,
  type ModelPack,
  parseModels,
  type Registration,
  type Run,
  readSources,
  sourceDigest,
} from "../src/index.ts";
import { HEAD, limits, place } from "./fixtures.ts";

export const EXAMPLE = path.join(import.meta.dir, "../../../examples/verification-consumer");
export const MODELS_TEXT = readFileSync(path.join(EXAMPLE, "comforge.models.json"), "utf8");
const read = parseModels(MODELS_TEXT);
if (!read.ok) throw new Error(read.problem);
export const PACK = read.packs[0] as ModelPack;
export const DOWNLOAD = "acme-download/v1";

/** A copy of what the example has committed, to be changed by a test. */
export function checkout(): string {
  const dir = place();
  cpSync(path.join(EXAMPLE, "comforge.models.json"), path.join(dir, "comforge.models.json"));
  cpSync(path.join(EXAMPLE, "models"), path.join(dir, "models"), { recursive: true });
  return dir;
}
export const sourceOf = (dir: string, pack = PACK) =>
  sourceDigest(pack.engine.main, readSources(dir, pack.engine.source));

export const registration = (over: Partial<Registration> = {}): Registration => ({
  id: "acme-models",
  path: "/opt/acme-models",
  sha256: "0".repeat(64),
  source: sourceOf(EXAMPLE),
  compiler: "blood 0.0.25",
  namespaces: ["acme"],
  containment: "optional",
  ...over,
});
export function enginesFile(engines: readonly unknown[], dir = place()): string {
  const file = path.join(dir, "verification-engines.json");
  writeFileSync(file, JSON.stringify({ schema: ENGINES_SCHEMA, engines }), { mode: 0o600 });
  return file;
}

interface Asked {
  protocol: number;
  id: string;
  model: string;
  weaken: number;
  max_states: number;
}
/** What an honest engine says of a model of the example. */
export function honest(asked: Asked, pack = PACK): Record<string, unknown> {
  const model = pack.models.find((m) => m.id === asked.model);
  const guards = Object.keys(model?.guards ?? {});
  const breaks = asked.weaken === 0 ? "redundant" : model?.guards[guards[asked.weaken - 1] ?? ""];
  const broken = breaks !== "redundant";
  return {
    protocol: 1,
    engine: pack.engine.version,
    id: asked.id,
    model: asked.model,
    outcome: broken ? "counterexample" : "proved",
    reason: "",
    property: broken ? `invariant:x/custom:${breaks}` : "",
    guards,
    states: 10,
    transitions: 20,
    depth: 3,
    allowed: 4,
    refused: 5,
    witness: broken
      ? [
          { action: "", state: '{"sent":0}' },
          { action: "it goes wrong", state: '{"sent":2}' },
        ]
      : [],
  };
}
type Change = (asked: Asked) => Record<string, unknown> | string | Partial<Run>;
/** Asks about the example's download model, with answers that a test has changed. */
export const asking = (
  change: Change = () => ({}),
  over: Partial<ModelEngineOptions> & { limits?: Partial<Limits>; pack?: ModelPack } = {},
) => {
  const { limits: l, pack = PACK, ...options } = over;
  return createModelEngine({
    checkout: EXAMPLE,
    enginesFile: enginesFile([registration()]),
    run: async (text): Promise<Run> => {
      const asked = JSON.parse(text) as Asked;
      const said = change(asked);
      if (typeof said === "string") return { stopped: null, detail: "", stdout: said };
      if ("stopped" in said) return { stopped: null, detail: "", stdout: "", ...said };
      return {
        stopped: null,
        detail: "",
        stdout: JSON.stringify({ ...honest(asked, pack), ...said }),
      };
    },
    ...options,
  }).verify({ repository: "acme/widgets", head: HEAD, pack, model: DOWNLOAD }, limits(l));
};
