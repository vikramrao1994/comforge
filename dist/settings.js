/**
 * Which engine runs. The owner says so in a file of their own, outside every repository: neither a
 * policy, a candidate, an MCP client nor an environment variable can name an executable.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { firstIssue, Name } from "./wire.js";
export const SETTINGS_SCHEMA = "comforge-verification-engine/v1";
export const SettingsSchema = z
    .object({
    schema: z.literal(SETTINGS_SCHEMA),
    path: z.string().min(1).max(4096).refine(path.isAbsolute, "must be an absolute path"),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
    .strict();
/**
 * The home that the system has for this user: `HOME` is a variable, and a variable chooses no program. The
 * account's own entry is read, because `os.userInfo()` gives back `HOME` in one of the runtimes (Bun).
 */
export function accountHome() {
    const uid = process.getuid?.();
    if (uid === undefined)
        return null;
    const ask = (program, args) => spawnSync(program, args, { encoding: "utf8", env: {}, timeout: 5000 }).stdout ?? "";
    const lines = () => {
        if (process.platform === "darwin")
            return ask("/usr/bin/id", ["-P", String(uid)]);
        try {
            return readFileSync("/etc/passwd", "utf8");
        }
        catch {
            return "";
        }
    };
    // name:password:uid:…:home:shell, with more fields between on macOS.
    const homeIn = (text) => text
        .split("\n")
        .map((l) => l.trim().split(":"))
        .find((f) => f.length >= 7 && f[2] === String(uid))
        ?.at(-2);
    const home = homeIn(lines()) ?? homeIn(ask("/usr/bin/getent", ["passwd", String(uid)]));
    return home && path.isAbsolute(home) ? home : null;
}
/** Null when the system does not say where this user's home is: then there is no engine. */
export const settingsPath = (home = accountHome()) => home === null ? null : path.join(home, ".config", "comforge", "verification.json");
const within = (child, parent) => {
    const rel = path.relative(parent, child);
    return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
/**
 * A file that only the owner can have written. `checkout`: the repository being judged, which may hold
 * neither it nor a program that it names.
 */
function owned(file, checkout, schema, programs) {
    const refused = (detail) => ({ state: "refused", detail });
    let stat;
    try {
        stat = lstatSync(file);
    }
    catch {
        return { state: "none" };
    }
    if (!stat.isFile())
        return refused("the settings are not a regular file");
    const me = process.getuid?.();
    if (me !== undefined && stat.uid !== me)
        return refused("the settings belong to another user");
    if ((stat.mode & 0o022) !== 0)
        return refused("the settings are writable by others");
    if (stat.size > 65_536)
        return refused("the settings are too large");
    let value;
    try {
        value = schema.parse(JSON.parse(readFileSync(file, "utf8")));
    }
    catch (error) {
        return refused(`the settings do not follow ${schema.name}: ${firstIssue(error)}`);
    }
    if (checkout !== null) {
        const root = real(checkout);
        if ([file, ...programs(value)].some((p) => within(real(p), root)))
            return refused("the settings and the engine must be outside the repository that is judged");
    }
    return { state: "read", value };
}
/** Reads the owner's file for the built-in models. */
export function readSettings(file, checkout) {
    const read = owned(file, checkout, { name: SETTINGS_SCHEMA, parse: (v) => SettingsSchema.parse(v) }, (s) => [s.path]);
    return read.state === "read" ? { state: "read", settings: read.value } : read;
}
export const ENGINES_SCHEMA = "comforge-verification-engines/v1";
const Digest = z.string().regex(/^[0-9a-f]{64}$/);
/**
 * One program that the owner lets answer for models of a repository. It is found by its name and by the
 * digest of the sources it was built from, so two branches can each have theirs, and neither gets the other's.
 */
export const RegistrationSchema = z
    .object({
    id: Name,
    path: z.string().min(1).max(4096).refine(path.isAbsolute, "must be an absolute path"),
    sha256: Digest,
    /** `sourceDigest` of what it was built from. */
    source: Digest,
    /** What built it, in the owner's words. A report repeats them. */
    compiler: z.string().regex(/^[\x20-\x7e]{1,120}$/),
    /** The namespaces whose models it may answer for. */
    namespaces: z.array(Name).min(1).max(16),
    /** Left out: any description of those namespaces. Otherwise only packs with one of these digests. */
    packs: z.array(Digest).min(1).max(64).optional(),
    /**
     * `required`: where the system cannot contain it, it is not started. `optional`: contained where that
     * works. `none`: never contained, for a program that needs more than the C library to start.
     */
    containment: z.enum(["required", "optional", "none"]).default("required"),
})
    .strict();
export const EnginesSchema = z
    .object({ schema: z.literal(ENGINES_SCHEMA), engines: z.array(RegistrationSchema).max(64) })
    .strict()
    .refine(({ engines }) => new Set(engines.map((e) => `${e.id} ${e.source}`)).size === engines.length, "one engine is there twice for the same sources");
export const enginesPath = (home = accountHome()) => home === null ? null : path.join(home, ".config", "comforge", "verification-engines.json");
/** Reads the owner's file for the engines of consumer models. */
export function readEngines(file, checkout) {
    const read = owned(file, checkout, { name: ENGINES_SCHEMA, parse: (v) => EnginesSchema.parse(v) }, (s) => s.engines.map((e) => e.path));
    return read.state === "read" ? { state: "read", engines: read.value.engines } : read;
}
/** The path with every link in it followed; of one that does not exist, the part that does. */
function real(p) {
    try {
        return realpathSync(p);
    }
    catch {
        const parent = path.dirname(p);
        return parent === p ? p : path.join(real(parent), path.basename(p));
    }
}
