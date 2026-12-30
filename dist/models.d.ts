import { z } from "zod";
import type { Registration } from "./settings.ts";
export declare const MODELS_FILE = "comforge.models.json";
export declare const MODELS_SCHEMA = "comforge-models/v1";
export declare const MODEL_LIMITS: {
    readonly fileBytes: 262144;
    readonly sources: 200;
    readonly sourceBytes: 1048576;
};
/** Names that belong to the models of Comforge itself. */
export declare const RESERVED_NAMESPACES: readonly ["comforge", "dispatcher", "graph", "policy"];
/** What a guard is expected to be when another one makes its loss harmless. */
export declare const REDUNDANT = "redundant";
export declare const ModelSchema: z.ZodObject<{
    id: z.ZodString;
    says: z.ZodString;
    bounds: z.ZodRecord<z.ZodString, z.ZodNumber>;
    assumptions: z.ZodArray<z.ZodString>;
    invariants: z.ZodArray<z.ZodString>;
    guards: z.ZodRecord<z.ZodString, z.ZodString>;
}, z.core.$strict>;
export type ModelDescriptor = z.infer<typeof ModelSchema>;
export declare const PackSchema: z.ZodObject<{
    namespace: z.ZodString;
    engine: z.ZodObject<{
        id: z.ZodString;
        version: z.ZodString;
        source: z.ZodString;
        main: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    models: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        says: z.ZodString;
        bounds: z.ZodRecord<z.ZodString, z.ZodNumber>;
        assumptions: z.ZodArray<z.ZodString>;
        invariants: z.ZodArray<z.ZodString>;
        guards: z.ZodRecord<z.ZodString, z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ModelPack = z.infer<typeof PackSchema>;
export type ModelsRead = {
    readonly ok: true;
    readonly packs: readonly ModelPack[];
} | {
    readonly ok: false;
    readonly problem: string;
};
/** What is wrong with a model of a namespace, although it has the right form; null when nothing is. */
export declare function modelProblem(namespace: string, m: ModelDescriptor): string | null;
export declare function parseModels(text: string): ModelsRead;
/**
 * The description at the root of a checkout, with the bytes that were read, so that a caller can compare
 * those with a commit. Null when there is none. A link is not followed.
 */
export declare function readModels(root: string): {
    readonly bytes: Uint8Array;
    readonly read: ModelsRead;
} | null;
/** Identifies a model with everything that is claimed of it. */
export declare const modelDigest: (model: ModelDescriptor) => string;
/** Identifies a pack with its engine and all of its models. An owner may allow only this one. */
export declare const packDigest: (pack: ModelPack) => string;
export interface SourceFile {
    /** Within the engine's folder. */
    readonly path: string;
    readonly bytes: Uint8Array;
}
/** Whether a file of the engine's folder is one of its sources: names that begin with a dot are not. */
export declare const isSource: (name: string) => boolean;
/**
 * What an engine is built from: every file in its folder but those whose name begins with a dot. Throws for
 * a link or anything else that is not a plain file, because its digest would not say what was built.
 */
export declare function readSources(root: string, folder: string): SourceFile[];
/** One digest of everything an engine is built from, and of the module that is its program. */
export declare const sourceDigest: (main: string | undefined, files: readonly SourceFile[]) => string;
export type EngineChoice = {
    readonly ok: true;
    readonly engine: Registration;
} | {
    readonly ok: false;
    readonly reason: "engine-missing" | "engine-stale" | "not-permitted";
    readonly detail: string;
};
/** The owner's engine for a pack, built from exactly these sources. There is never another one instead. */
export declare function chooseEngine(engines: readonly Registration[], pack: ModelPack, source: string): EngineChoice;
