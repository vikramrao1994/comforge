/**
 * The desktop application as the site states it: every version, file, checksum, signing state and
 * limitation comes from a committed release record (`releases/desktop/<version>.json`, written by
 * the release itself: apps/desktop/scripts/release.ts), and every picture from the capture
 * manifest (`data/desktop-captures.json`, scripts/capture-desktop.ts). Nothing about a release is
 * typed into a page. A record or a capture that does not hold together fails the build.
 *
 * Pure: the caller reads the files. Used by scripts/sync.ts, which also writes the update feed
 * installed applications ask (`/desktop/updates/preview.json`) from the newest record that has one.
 */
import { z } from "zod";

const SHA256 = /^[0-9a-f]{64}$/;
const asset = z.object({
  name: z.string().min(1),
  sha256: z.string().regex(SHA256),
  bytes: z.number().int().positive(),
});
const candidate = z.object({
  schema: z.literal("comforge-desktop-candidate/v1"),
  version: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  target: z.string(),
  signing: z.enum(["signed", "adhoc", "unsigned"]),
  engine: z.object({
    runtime: z.string(),
    packages: z.record(z.string(), z.string()),
    integrity: z.string(),
  }),
  assets: z.array(asset).min(1),
  update: asset.extend({ signature: z.string().min(1) }).optional(),
});
const feedSchema = z.object({
  version: z.string(),
  notes: z.string(),
  pub_date: z.string(),
  platforms: z.record(
    z.string(),
    z.object({ signature: z.string().min(1), url: z.string().startsWith("https://github.com/") }),
  ),
});
export const releaseRecordSchema = z.object({
  schema: z.literal("comforge-desktop-release/v1"),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  tag: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  channel: z.enum(["stable", "preview"]),
  published: z.string().min(10),
  summary: z.string().min(1),
  changes: z.array(z.string()).min(1),
  platforms: z.array(
    z.object({
      target: z.string(),
      os: z.string(),
      support: z.enum(["supported", "preview"]),
      signing: z.enum(["signed", "adhoc", "unsigned"]),
      label: z.string(),
    }),
  ),
  candidates: z.array(candidate).min(1),
  // What the release's own check of the installed image saw; the site reads only that it exists.
  installChecks: z.array(
    z
      .object({
        target: z.string(),
        signing: z.string(),
        selfCheck: z.object({ ok: z.boolean(), verification: z.string() }),
      })
      .passthrough(),
  ),
  feed: feedSchema.nullable(),
  defects: z.array(z.object({ target: z.string(), summary: z.string().min(1) })).optional(),
});
export type ReleaseRecord = z.infer<typeof releaseRecordSchema>;

export const capturesSchema = z.object({
  schema: z.literal("comforge-desktop-captures/v1"),
  release: z.object({
    version: z.string(),
    tag: z.string(),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
  }),
  source: z.literal("fixture"),
  statement: z.string().min(40),
  renderer: z.string().min(10),
  captures: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z-]+$/),
        theme: z.enum(["light", "dark"]),
        file: z.string().regex(/^desktop\/captures\/\d+\.\d+\.\d+\/[a-z-]+-(light|dark)\.webp$/),
        sha256: z.string().regex(SHA256),
        bytes: z.number().int().positive(),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        scenario: z.string(),
        alt: z.string().min(30),
        shows: z.string().min(30),
      }),
    )
    .min(2),
});
export type CaptureManifest = z.infer<typeof capturesSchema>;

/** One capture file may weigh this much, and all of them together this much (bytes). */
/**
 * The application's name at a release: "Comforge Studio" from 0.1.5 (#201, R14), "Comforge
 * Dispatcher Desktop" before it. A caption names the window it shows, not today's name.
 */
export function productName(version: string): string {
  const [major = 0, minor = 0, patch = 0] = version.split(/[.-]/).map(Number);
  const studio = major > 0 || minor > 1 || (minor === 1 && patch >= 5);
  return studio ? "Comforge Studio" : "Comforge Dispatcher Desktop";
}

export const CAPTURE_BUDGET = { file: 160_000, total: 2_000_000 };

const compare = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  return (x[0] ?? 0) - (y[0] ?? 0) || (x[1] ?? 0) - (y[1] ?? 0) || (x[2] ?? 0) - (y[2] ?? 0);
};

const KIND: [RegExp, string][] = [
  [/\.dmg$/, "Disk image"],
  [/\.deb$/, "Debian package"],
  [/\.AppImage$/, "AppImage"],
];

export interface DesktopFile {
  name: string;
  kind: string;
  sha256: string;
  bytes: number;
  url: string;
}
export interface DesktopPlatform {
  target: string;
  os: string;
  support: "supported" | "preview";
  signing: "signed" | "adhoc" | "unsigned";
  /** The platform's support and signing, in the release notes' own words. */
  label: string;
  /** A published file that turned out to be defective: it is shown, and not offered. */
  defect: string | null;
  /** Whether the application on this platform updates itself from this version on. */
  updates: boolean;
  /** Whether the release checked the installed image of this build before publishing it. */
  imageChecked: boolean;
  files: DesktopFile[];
}
export interface DesktopRelease {
  version: string;
  tag: string;
  commit: string;
  channel: "stable" | "preview";
  published: string;
  summary: string;
  changes: string[];
  url: string;
  engine: { runtime: string; packages: { name: string; version: string }[] };
  platforms: DesktopPlatform[];
}
export interface DesktopCapture {
  id: string;
  alt: string;
  shows: string;
  width: number;
  height: number;
  light: string;
  dark: string;
}
export interface DesktopData {
  /** Newest first. */
  releases: DesktopRelease[];
  /** The newest release; a platform's download is offered only when it has no defect. */
  latest: DesktopRelease;
  /** The newest version an installed application can update to, if any. */
  updatesTo: string | null;
  captures: {
    release: { version: string; tag: string; commit: string };
    statement: string;
    renderer: string;
    items: Record<string, DesktopCapture>;
  };
}

/**
 * What installed applications are told when no release record carries a feed yet: a version
 * nothing is older than, and no platform. The updater reads it as "nothing newer" (rehearsed in
 * apps/desktop/scripts/update-rehearsal.ts), so a missing feed is never an error on someone's
 * screen.
 */
export const BASELINE_FEED = {
  version: "0.0.0",
  notes: "",
  pub_date: "2026-01-01T00:00:00Z",
  platforms: {},
};

export function buildDesktop(input: {
  /** `releases/desktop/*.json`, by file name. */
  records: Record<string, string>;
  /** `data/desktop-captures.json`. */
  manifest: string;
  /** SHA-256 and size of a file under `public/`, or null when it is missing. */
  file: (relative: string) => { sha256: string; bytes: number } | null;
  repository: string;
}): { data: DesktopData | null; feed: unknown; problems: string[] } {
  const problems: string[] = [];
  const records: ReleaseRecord[] = [];
  for (const [name, text] of Object.entries(input.records)) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      problems.push(`releases/desktop/${name}: not JSON`);
      continue;
    }
    const parsed = releaseRecordSchema.safeParse(value);
    if (!parsed.success) {
      problems.push(
        `releases/desktop/${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
      continue;
    }
    const r = parsed.data;
    const where = `releases/desktop/${name}`;
    if (name !== `${r.version}.json`)
      problems.push(`${where}: the file is not named after its version (${r.version})`);
    if (r.tag !== `desktop/v${r.version}`)
      problems.push(`${where}: the tag is not desktop/v${r.version}`);
    for (const c of r.candidates) {
      if (c.version !== r.version || c.commit !== r.commit)
        problems.push(`${where}: the ${c.target} candidate is not this version of this commit`);
      if (!r.platforms.some((p) => p.target === c.target && p.signing === c.signing))
        problems.push(`${where}: ${c.target} has no platform entry with its signing state`);
      // A file's name says how it is signed: never a build presented as more than it is.
      const suffix =
        c.signing === "adhoc"
          ? "-adhoc-preview"
          : c.signing === "unsigned" &&
              r.platforms.find((p) => p.target === c.target)?.support === "supported"
            ? "-unsigned-preview"
            : null;
      if (suffix)
        for (const a of c.assets)
          if (!a.name.includes(suffix))
            problems.push(`${where}: ${a.name} does not say it is ${c.signing}`);
    }
    for (const d of r.defects ?? [])
      if (!r.candidates.some((c) => c.target === d.target))
        problems.push(`${where}: a defect names ${d.target}, which the release does not hold`);
    if (r.feed) {
      if (r.feed.version !== r.version)
        problems.push(`${where}: the feed is for ${r.feed.version}`);
      for (const [platform, entry] of Object.entries(r.feed.platforms)) {
        // The exact version's own file in this repository's release, and a recorded signature.
        const owner = r.candidates.find(
          (c) =>
            c.update &&
            entry.url === `${input.repository}/releases/download/${r.tag}/${c.update.name}`,
        );
        if (!owner)
          problems.push(
            `${where}: the feed's ${platform} address is not this release's own update archive`,
          );
        else if (owner.update?.signature !== entry.signature)
          problems.push(`${where}: the feed's ${platform} signature is not the recorded one`);
        if ((r.defects ?? []).some((d) => d.target === owner?.target))
          problems.push(`${where}: the feed offers ${platform}, which is recorded as defective`);
      }
    }
    records.push(r);
  }
  records.sort((a, b) => compare(b.version, a.version));
  if (records.length === 0) problems.push("releases/desktop: no release record");

  let manifest: CaptureManifest | null = null;
  try {
    const parsed = capturesSchema.safeParse(JSON.parse(input.manifest));
    if (parsed.success) manifest = parsed.data;
    else
      problems.push(
        `data/desktop-captures.json: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
  } catch {
    problems.push("data/desktop-captures.json: not JSON");
  }
  const items: Record<string, DesktopCapture> = {};
  if (manifest) {
    // A capture is of a released version: its commit is a release record's commit.
    const bound = records.find((r) => r.version === manifest?.release.version);
    if (!bound || bound.commit !== manifest.release.commit || bound.tag !== manifest.release.tag)
      problems.push(
        `data/desktop-captures.json: version ${manifest.release.version} at ${manifest.release.commit.slice(0, 12)} is not a recorded release`,
      );
    let total = 0;
    for (const c of manifest.captures) {
      const found = input.file(c.file);
      if (!found) problems.push(`${c.file}: listed in the capture manifest and missing`);
      else if (found.sha256 !== c.sha256 || found.bytes !== c.bytes)
        problems.push(
          `${c.file}: not the bytes the capture manifest records (run scripts/capture-desktop.ts, or restore the file)`,
        );
      if (!c.file.startsWith(`desktop/captures/${manifest.release.version}/`))
        problems.push(`${c.file}: not under its release's directory`);
      if (c.bytes > CAPTURE_BUDGET.file)
        problems.push(
          `${c.file}: ${c.bytes} B is over the ${CAPTURE_BUDGET.file} B budget of one capture`,
        );
      total += c.bytes;
    }
    if (total > CAPTURE_BUDGET.total)
      problems.push(`the captures weigh ${total} B, over the ${CAPTURE_BUDGET.total} B budget`);
    for (const id of new Set(manifest.captures.map((c) => c.id))) {
      const light = manifest.captures.find((c) => c.id === id && c.theme === "light");
      const dark = manifest.captures.find((c) => c.id === id && c.theme === "dark");
      if (!light || !dark) problems.push(`capture ${id}: needs a light and a dark image`);
      else if (light.width !== dark.width || light.height !== dark.height || light.alt !== dark.alt)
        problems.push(`capture ${id}: its two themes differ in size or description`);
      else
        items[id] = {
          id,
          alt: light.alt,
          shows: light.shows,
          width: light.width,
          height: light.height,
          light: `/${light.file}`,
          dark: `/${dark.file}`,
        };
    }
  }

  const latestRecord = records[0];
  if (!latestRecord || !manifest) return { data: null, feed: BASELINE_FEED, problems };
  const view = (r: ReleaseRecord): DesktopRelease => {
    const first = r.candidates[0] as ReleaseRecord["candidates"][number];
    return {
      version: r.version,
      tag: r.tag,
      commit: r.commit,
      channel: r.channel,
      published: r.published.slice(0, 10),
      summary: r.summary,
      changes: r.changes,
      url: `${input.repository}/releases/tag/${r.tag}`,
      engine: {
        runtime: first.engine.runtime,
        packages: Object.entries(first.engine.packages)
          .filter(([name]) => name.startsWith("@comforge/"))
          .map(([name, version]) => ({ name, version })),
      },
      platforms: r.platforms.map((p) => {
        const c = r.candidates.find((x) => x.target === p.target);
        return {
          ...p,
          defect: r.defects?.find((d) => d.target === p.target)?.summary ?? null,
          updates: Boolean(
            c?.update &&
              r.feed &&
              Object.values(r.feed.platforms).some((e) => e.url.endsWith(`/${c.update?.name}`)),
          ),
          imageChecked: r.installChecks.some(
            (i) =>
              i.target === p.target && i.selfCheck.ok && i.selfCheck.verification === "verified",
          ),
          files: (c?.assets ?? []).map((a) => ({
            name: a.name,
            kind: KIND.find(([re]) => re.test(a.name))?.[1] ?? "File",
            sha256: a.sha256,
            bytes: a.bytes,
            url: `${input.repository}/releases/download/${r.tag}/${a.name}`,
          })),
        };
      }),
    };
  };
  // The feed never goes backwards and never names a defective build: the newest record with one.
  const withFeed = records.find((r) => r.feed && Object.keys(r.feed.platforms).length > 0);
  return {
    data: {
      releases: records.map(view),
      latest: view(latestRecord),
      updatesTo: withFeed?.version ?? null,
      captures: {
        release: manifest.release,
        statement: manifest.statement,
        renderer: manifest.renderer,
        items,
      },
    },
    feed: withFeed?.feed ?? BASELINE_FEED,
    problems,
  };
}
