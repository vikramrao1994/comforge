/**
 * Which engine runs. The owner says so in a file of their own, outside every repository: neither a
 * policy, a candidate, an MCP client nor an environment variable can name an executable.
 */

import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export const SETTINGS_SCHEMA = "comforge-verification-engine/v1";
export const SettingsSchema = z
  .object({
    schema: z.literal(SETTINGS_SCHEMA),
    path: z.string().min(1).max(4096).refine(path.isAbsolute, "must be an absolute path"),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type Settings = z.infer<typeof SettingsSchema>;

/**
 * The home that the system has for this user: `HOME` is a variable, and a variable chooses no program. The
 * account's own entry is read, because `os.userInfo()` gives back `HOME` in one of the runtimes (Bun).
 */
export function accountHome(): string | null {
  const uid = process.getuid?.();
  if (uid === undefined) return null;
  const ask = (program: string, args: string[]) =>
    spawnSync(program, args, { encoding: "utf8", env: {}, timeout: 5000 }).stdout ?? "";
  const lines = () => {
    if (process.platform === "darwin") return ask("/usr/bin/id", ["-P", String(uid)]);
    try {
      return readFileSync("/etc/passwd", "utf8");
    } catch {
      return "";
    }
  };
  // name:password:uid:…:home:shell, with more fields between on macOS.
  const homeIn = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim().split(":"))
      .find((f) => f.length >= 7 && f[2] === String(uid))
      ?.at(-2);
  const home = homeIn(lines()) ?? homeIn(ask("/usr/bin/getent", ["passwd", String(uid)]));
  return home && path.isAbsolute(home) ? home : null;
}

/** Null when the system does not say where this user's home is: then there is no engine. */
export const settingsPath = (home: string | null = accountHome()): string | null =>
  home === null ? null : path.join(home, ".config", "comforge", "verification.json");

export type SettingsRead =
  | { readonly state: "none" }
  | { readonly state: "refused"; readonly detail: string }
  | { readonly state: "read"; readonly settings: Settings };

const within = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** Reads the owner's file. `checkout`: the repository being judged, which may hold neither it nor the engine. */
export function readSettings(file: string, checkout: string | null): SettingsRead {
  const refused = (detail: string): SettingsRead => ({ state: "refused", detail });
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch {
    return { state: "none" };
  }
  if (!stat.isFile()) return refused("the settings are not a regular file");
  const me = process.getuid?.();
  if (me !== undefined && stat.uid !== me) return refused("the settings belong to another user");
  if ((stat.mode & 0o022) !== 0) return refused("the settings are writable by others");
  if (stat.size > 65_536) return refused("the settings are too large");
  let parsed: Settings;
  try {
    parsed = SettingsSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return refused(`the settings do not follow ${SETTINGS_SCHEMA}`);
  }
  if (checkout !== null) {
    const root = real(checkout);
    if (within(real(file), root) || within(real(parsed.path), root))
      return refused("the settings and the engine must be outside the repository that is judged");
  }
  return { state: "read", settings: parsed };
}

/** The path with every link in it followed; of one that does not exist, the part that does. */
function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(real(parent), path.basename(p));
  }
}
