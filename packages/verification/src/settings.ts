/**
 * Which engine runs. The owner says so in a file of their own, outside every repository: neither a
 * policy, a candidate, an MCP client nor an environment variable can name an executable.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { userInfo } from "node:os";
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

/** The home that the system has for this user: `HOME` is a variable, and a variable chooses no program. */
export const settingsPath = (home: string = userInfo().homedir): string =>
  path.join(home, ".config", "comforge", "verification.json");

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
