/**
 * Which engine runs. The owner says so in a file of their own, outside every repository: neither a
 * policy, a candidate, an MCP client nor an environment variable can name an executable.
 */
import { z } from "zod";
export declare const SETTINGS_SCHEMA = "comforge-verification-engine/v1";
export declare const SettingsSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-verification-engine/v1">;
    path: z.ZodString;
    sha256: z.ZodString;
}, z.core.$strict>;
export type Settings = z.infer<typeof SettingsSchema>;
/**
 * The home that the system has for this user: `HOME` is a variable, and a variable chooses no program. The
 * account's own entry is read, because `os.userInfo()` gives back `HOME` in one of the runtimes (Bun).
 */
export declare function accountHome(): string | null;
/** Null when the system does not say where this user's home is: then there is no engine. */
export declare const settingsPath: (home?: string | null) => string | null;
export type SettingsRead = {
    readonly state: "none";
} | {
    readonly state: "refused";
    readonly detail: string;
} | {
    readonly state: "read";
    readonly settings: Settings;
};
/** Reads the owner's file for the built-in models. */
export declare function readSettings(file: string, checkout: string | null): SettingsRead;
export declare const ENGINES_SCHEMA = "comforge-verification-engines/v1";
/**
 * One program that the owner lets answer for models of a repository. It is found by its name and by the
 * digest of the sources it was built from, so two branches can each have theirs, and neither gets the other's.
 */
export declare const RegistrationSchema: z.ZodObject<{
    id: z.ZodString;
    path: z.ZodString;
    sha256: z.ZodString;
    source: z.ZodString;
    compiler: z.ZodString;
    namespaces: z.ZodArray<z.ZodString>;
    packs: z.ZodOptional<z.ZodArray<z.ZodString>>;
    containment: z.ZodDefault<z.ZodEnum<{
        none: "none";
        optional: "optional";
        required: "required";
    }>>;
}, z.core.$strict>;
export type Registration = z.infer<typeof RegistrationSchema>;
export declare const EnginesSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-verification-engines/v1">;
    engines: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        path: z.ZodString;
        sha256: z.ZodString;
        source: z.ZodString;
        compiler: z.ZodString;
        namespaces: z.ZodArray<z.ZodString>;
        packs: z.ZodOptional<z.ZodArray<z.ZodString>>;
        containment: z.ZodDefault<z.ZodEnum<{
            none: "none";
            optional: "optional";
            required: "required";
        }>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const enginesPath: (home?: string | null) => string | null;
export type EnginesRead = {
    readonly state: "none";
} | {
    readonly state: "refused";
    readonly detail: string;
} | {
    readonly state: "read";
    readonly engines: readonly Registration[];
};
/** Reads the owner's file for the engines of consumer models. */
export declare function readEngines(file: string, checkout: string | null): EnginesRead;
