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
/** Reads the owner's file. `checkout`: the repository being judged, which may hold neither it nor the engine. */
export declare function readSettings(file: string, checkout: string | null): SettingsRead;
