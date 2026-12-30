/**
 * Models that a repository brings itself (`comforge.models.json`): what each one claims, within which
 * bounds, and what must go wrong when one of its guards is left out.
 *
 * The file is part of the candidate that is judged, so it is a description and never an authority. It
 * names the sources of an engine, not an engine: which program runs is the owner's to say (`settings.ts`).
 * Nothing in it is run, and nothing of it can make an answer into more than it is.
 */
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";
import type { Registration } from "./settings.ts";
import { firstIssue, Name, Line as Plain } from "./wire.ts";

export const MODELS_FILE = "comforge.models.json";
export const MODELS_SCHEMA = "comforge-models/v1";
export const MODEL_LIMITS = { fileBytes: 262_144, sources: 200, sourceBytes: 1_048_576 } as const;
/** Names that belong to the models of Comforge itself. */
export const RESERVED_NAMESPACES = ["comforge", "dispatcher", "graph", "policy"] as const;
/** What a guard is expected to be when another one makes its loss harmless. */
export const REDUNDANT = "redundant";

const Line = Plain.min(1).max(300);
/** A folder of the repository, written plainly: no way out of it, no link in disguise. */
const Folder = z
  .string()
  .max(200)
  .regex(
    /^(?!\.{1,2}(?:\/|$))[\w.-]+(?:\/(?!\.{1,2}(?:\/|$))[\w.-]+)*$/,
    "a folder in the repository",
  );
const record = <T extends z.ZodType>(key: z.ZodString, value: T, max: number) =>
  z
    .record(key, value)
    .refine(
      (r) => Object.keys(r).length >= 1 && Object.keys(r).length <= max,
      `1 to ${max} entries`,
    );

export const ModelSchema = z
  .object({
    /** `<namespace>-<name>/v<number>`. A model that asks something else gets another number. */
    id: z
      .string()
      .max(80)
      .regex(/^[a-z][a-z0-9-]*\/v[1-9]\d{0,3}$/),
    /** What a proof of it says. */
    says: Line,
    /** The bounds that the model has in its source. They are told, not sent: the engine has no others. */
    bounds: record(z.string().regex(/^[A-Za-z][\w-]{0,59}$/), z.number().int().min(0).max(1e9), 32),
    /** What is taken for granted, and what the model leaves out. */
    assumptions: z.array(Line).min(1).max(32),
    invariants: z.array(Name).min(1).max(64),
    /** Each guard, with the invariant that must break without it, or `redundant`. */
    guards: record(Name, Name, 64),
  })
  .strict();
export type ModelDescriptor = z.infer<typeof ModelSchema>;

export const PackSchema = z
  .object({
    namespace: Name,
    engine: z
      .object({
        id: Name,
        /** What the program calls its own version in every answer. */
        version: z.string().regex(/^[\w.+-]{1,64}$/),
        /** The folder that it is built from: all of its files but those whose name begins with a dot. */
        source: Folder,
        /** For an engine in Blood: the module with its `main`. */
        main: z
          .string()
          .max(120)
          .regex(/^[a-z]\w*(?:\.[a-z]\w*)+$/)
          .optional(),
      })
      .strict(),
    models: z.array(ModelSchema).min(1).max(64),
  })
  .strict();
export type ModelPack = z.infer<typeof PackSchema>;

const FileSchema = z
  .object({ schema: z.literal(MODELS_SCHEMA), packs: z.array(PackSchema).min(1).max(16) })
  .strict();

/** The look of a credential. A description has no use for one, and a report would repeat it. */
const CREDENTIAL =
  /-----BEGIN |\bgh[a-z]_\w{20}|\bgithub_pat_|\bnpm_\w{20}|\bsk-[\w-]{20}|\bAKIA[0-9A-Z]{12}|\bxox[a-z]-/;

export type ModelsRead =
  | { readonly ok: true; readonly packs: readonly ModelPack[] }
  | { readonly ok: false; readonly problem: string };

const twice = (names: readonly string[]) => names.find((n, i) => names.indexOf(n) !== i);

const reserved = (namespace: string) =>
  RESERVED_NAMESPACES.some((r) => namespace === r || namespace.startsWith(`${r}-`));

/** What is wrong with a model of a namespace, although it has the right form; null when nothing is. */
export function modelProblem(namespace: string, m: ModelDescriptor): string | null {
  if (reserved(namespace))
    return `the namespace ${namespace} is reserved for the models of Comforge`;
  if (!m.id.startsWith(`${namespace}-`))
    return `the model ${m.id} is outside its namespace ${namespace}`;
  const invariant = twice(m.invariants);
  if (invariant) return `${m.id} has the invariant ${invariant} twice`;
  if (m.invariants.includes(REDUNDANT)) return `${m.id} calls an invariant ${REDUNDANT}`;
  for (const [guard, breaks] of Object.entries(m.guards))
    if (breaks !== REDUNDANT && !m.invariants.includes(breaks))
      return `${m.id}: the guard ${guard} names ${breaks}, which is no invariant of it`;
  if (Object.values(m.guards).every((b) => b === REDUNDANT))
    return `${m.id} has no guard whose loss would be noticed, so nothing shows that it can fail`;
  return null;
}

/** What is wrong between the packs of a file. */
function conflict(packs: readonly ModelPack[]): string | null {
  const spaces = packs.map((p) => p.namespace);
  const again = twice(spaces);
  if (again) return `the namespace ${again} is there twice`;
  for (const a of spaces)
    for (const b of spaces)
      if (b.startsWith(`${a}-`)) return `the namespaces ${a} and ${b} cannot be told apart`;
  const engines = new Map<string, string>();
  for (const p of packs) {
    const as = canonicalJson(p.engine);
    if ((engines.get(p.engine.id) ?? as) !== as)
      return `the engine ${p.engine.id} is described in two ways`;
    engines.set(p.engine.id, as);
    for (const m of p.models) {
      const problem = modelProblem(p.namespace, m);
      if (problem) return problem;
    }
  }
  const model = twice(packs.flatMap((p) => p.models.map((m) => m.id)));
  return model ? `the model ${model} is there twice` : null;
}

export function parseModels(text: string): ModelsRead {
  const no = (problem: string): ModelsRead => ({ ok: false, problem });
  if (Buffer.byteLength(text) > MODEL_LIMITS.fileBytes)
    return no(`${MODELS_FILE} is over ${MODEL_LIMITS.fileBytes} bytes`);
  if (CREDENTIAL.test(text)) return no(`${MODELS_FILE} holds what looks like a credential`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return no(`${MODELS_FILE} is not JSON`);
  }
  const read = FileSchema.safeParse(raw);
  if (!read.success) return no(`${MODELS_FILE}: ${firstIssue(read.error)}`);
  const wrong = conflict(read.data.packs);
  return wrong ? no(`${MODELS_FILE}: ${wrong}`) : { ok: true, packs: read.data.packs };
}

/**
 * The description at the root of a checkout, with the bytes that were read, so that a caller can compare
 * those with a commit. Null when there is none. A link is not followed.
 */
export function readModels(
  root: string,
): { readonly bytes: Uint8Array; readonly read: ModelsRead } | null {
  const file = path.join(root, MODELS_FILE);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  const no = (problem: string) => ({
    bytes: new Uint8Array(),
    read: { ok: false, problem } as const,
  });
  if (!stat.isFile()) return no(`${MODELS_FILE} is not a plain file`);
  if (stat.size > MODEL_LIMITS.fileBytes)
    return no(`${MODELS_FILE} is over ${MODEL_LIMITS.fileBytes} bytes`);
  const bytes = readFileSync(file);
  return { bytes, read: parseModels(bytes.toString("utf8")) };
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
/** Identifies a model with everything that is claimed of it. */
export const modelDigest = (model: ModelDescriptor): string => sha256(canonicalJson(model));
/** Identifies a pack with its engine and all of its models. An owner may allow only this one. */
export const packDigest = (pack: ModelPack): string => sha256(canonicalJson(pack));

export interface SourceFile {
  /** Within the engine's folder. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Whether a file of the engine's folder is one of its sources: names that begin with a dot are not. */
export const isSource = (name: string): boolean => name.split("/").every((p) => !p.startsWith("."));

/**
 * What an engine is built from: every file in its folder but those whose name begins with a dot. Throws for
 * a link or anything else that is not a plain file, because its digest would not say what was built.
 */
export function readSources(root: string, folder: string): SourceFile[] {
  Folder.parse(folder);
  const base = path.join(realpathSync(root), folder);
  if (realpathSync(base) !== base) throw new Error(`${folder} is behind a link`);
  const out: SourceFile[] = [];
  const take = (at: string) => {
    for (const child of readdirSync(path.join(base, at)).sort()) {
      const name = at === "" ? child : `${at}/${child}`;
      if (!isSource(name)) continue;
      const stat = lstatSync(path.join(base, name));
      if (stat.isDirectory()) take(name);
      else if (!stat.isFile()) throw new Error(`${folder}/${name} is not a plain file`);
      else if (stat.size > MODEL_LIMITS.sourceBytes)
        throw new Error(`${folder}/${name} is too large`);
      else if (out.length >= MODEL_LIMITS.sources) throw new Error(`${folder} has too many files`);
      else out.push({ path: name, bytes: readFileSync(path.join(base, name)) });
    }
  };
  take("");
  if (out.length === 0) throw new Error(`${folder} is empty`);
  return out;
}

/** One digest of everything an engine is built from, and of the module that is its program. */
export const sourceDigest = (main: string | undefined, files: readonly SourceFile[]): string =>
  sha256(canonicalJson({ main: main ?? null, files: files.map((f) => [f.path, sha256(f.bytes)]) }));

export type EngineChoice =
  | { readonly ok: true; readonly engine: Registration }
  | {
      readonly ok: false;
      readonly reason: "engine-missing" | "engine-stale" | "not-permitted";
      readonly detail: string;
    };

/** The owner's engine for a pack, built from exactly these sources. There is never another one instead. */
export function chooseEngine(
  engines: readonly Registration[],
  pack: ModelPack,
  source: string,
): EngineChoice {
  const no = (reason: "engine-missing" | "engine-stale" | "not-permitted", detail: string) =>
    ({ ok: false, reason, detail }) as const;
  const named = engines.filter((e) => e.id === pack.engine.id);
  if (named.length === 0)
    return no("engine-missing", `the owner has registered no engine ${pack.engine.id}`);
  const engine = named.find((e) => e.source === source);
  if (!engine)
    return no(
      "engine-stale",
      `no registered engine ${pack.engine.id} was built from the sources of this commit (${source})`,
    );
  if (!engine.namespaces.includes(pack.namespace))
    return no(
      "not-permitted",
      `the owner does not let ${engine.id} answer for the namespace ${pack.namespace}`,
    );
  if (engine.packs && !engine.packs.includes(packDigest(pack)))
    return no("not-permitted", `the owner has not allowed this description (${packDigest(pack)})`);
  return { ok: true, engine };
}
