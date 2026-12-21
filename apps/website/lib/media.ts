/**
 * The site's videos (#203) as the pages state them: each is a recording bound to a released
 * version of Comforge Studio, written with its provenance by the capture script
 * (`scripts/capture-desktop.ts <version> --video`) into `data/media.json`, and checked on every
 * build. What a video is, and is not, is in its manifest and shown beside it: the released window's
 * interface over the application's synthetic test data, recorded in WebKit from the release
 * commit's own sources; not the packaged application on a desktop, no real repository, account or
 * run, and no generated picture.
 *
 * A file that is not the bytes the manifest records, a release that is not a committed release
 * record, a caption file that does not say what the transcript says, a chapter outside the video,
 * or a file over its budget fails the build. Pure: the caller reads the files.
 */
import { z } from "zod";

const SHA256 = /^[0-9a-f]{64}$/;
/** Each video at most this many bytes, and all of them together: no raw footage in the repository. */
export const VIDEO_BUDGET = 4_000_000;
export const MEDIA_BUDGET = 8_000_000;
export const POSTER_BUDGET = 160_000;

const file = z.object({
  file: z.string().regex(/^desktop\/media\/\d+\.\d+\.\d+\/[a-z0-9-]+\.(mp4|webp|vtt)$/),
  sha256: z.string().regex(SHA256),
  bytes: z.number().int().positive(),
});
const cue = z.object({
  start: z.number().min(0),
  end: z.number().positive(),
  text: z.string().min(1).max(200),
});
export const mediaSchema = z.object({
  schema: z.literal("comforge-media/v1"),
  media: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
        title: z.string().min(1),
        /** What it shows, in one sentence, beside the player. */
        summary: z.string().min(1),
        /** A recording of the released window over synthetic data: the only kind this site shows. */
        kind: z.literal("fixture-recording"),
        statement: z.string().min(40),
        release: z.object({
          version: z.string().regex(/^\d+\.\d+\.\d+$/),
          tag: z.string(),
          commit: z.string().regex(/^[0-9a-f]{40}$/),
        }),
        recording: z.object({
          script: z.literal("apps/website/scripts/capture-desktop.ts"),
          renderer: z.string().min(1),
          scenarios: z.array(z.string().min(1)).min(1),
          /** Real time, with the pauses between actions set by the script: said beside the player. */
          timing: z.string().min(1),
          theme: z.enum(["light", "dark"]),
          audio: z.literal("none"),
        }),
        video: file.extend({
          mime: z.literal("video/mp4"),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
          duration: z.number().positive(),
        }),
        poster: file.extend({
          width: z.number().int().positive(),
          height: z.number().int().positive(),
        }),
        captions: file.extend({ lang: z.literal("en") }),
        chapters: z
          .array(
            z.object({
              id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
              title: z.string().min(1),
              start: z.number().min(0),
            }),
          )
          .min(1),
        transcript: z.array(cue).min(1),
        limitations: z.array(z.string().min(1)).min(1),
      }),
    )
    .min(1),
});
export type MediaManifest = z.infer<typeof mediaSchema>;
export type Media = MediaManifest["media"][number];

/** WebVTT from the transcript: the one source of what the captions say. */
export function toVtt(cues: { start: number; end: number; text: string }[]): string {
  const t = (s: number) => {
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const sec = Math.floor((ms % 60_000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
  };
  return `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n${t(c.start)} --> ${t(c.end)}\n${c.text}\n`).join("\n")}`;
}

export interface MediaInput {
  manifest: string;
  /** The release records' versions and commits (releases/desktop/*.json). */
  releases: { version: string; tag: string; commit: string }[];
  /** A public file's hash and size, or null when it is missing. */
  file: (relative: string) => { sha256: string; bytes: number; text?: string } | null;
}

export function buildMedia(input: MediaInput): { data: MediaManifest | null; problems: string[] } {
  const problems: string[] = [];
  let parsed: MediaManifest;
  try {
    const r = mediaSchema.safeParse(JSON.parse(input.manifest));
    if (!r.success)
      return {
        data: null,
        problems: r.error.issues.map((i) => `media.json ${i.path.join(".")}: ${i.message}`),
      };
    parsed = r.data;
  } catch (e) {
    return { data: null, problems: [`media.json: ${(e as Error).message}`] };
  }
  const ids = new Set<string>();
  let total = 0;
  for (const m of parsed.media) {
    const where = `media ${m.id}`;
    if (ids.has(m.id)) problems.push(`${where}: the id is repeated`);
    ids.add(m.id);
    const record = input.releases.find((r) => r.version === m.release.version);
    if (!record)
      problems.push(
        `${where}: ${m.release.version} has no release record in releases/desktop/: a video is of a released version`,
      );
    else if (record.commit !== m.release.commit || record.tag !== m.release.tag)
      problems.push(
        `${where}: its release ${m.release.tag} at ${m.release.commit.slice(0, 12)} is not the record's (${record.tag} at ${record.commit.slice(0, 12)})`,
      );
    for (const [kind, f] of [
      ["video", m.video],
      ["poster", m.poster],
      ["captions", m.captions],
    ] as const) {
      if (!f.file.startsWith(`desktop/media/${m.release.version}/`))
        problems.push(`${where}: its ${kind} is not under desktop/media/${m.release.version}/`);
      const actual = input.file(f.file);
      if (!actual) problems.push(`${where}: ${f.file} is missing`);
      else if (actual.sha256 !== f.sha256 || actual.bytes !== f.bytes)
        problems.push(`${where}: ${f.file} is not the file the manifest records`);
    }
    if (m.video.bytes > VIDEO_BUDGET)
      problems.push(`${where}: ${m.video.bytes} B is over the video budget of ${VIDEO_BUDGET} B`);
    if (m.poster.bytes > POSTER_BUDGET)
      problems.push(`${where}: its poster is over ${POSTER_BUDGET} B`);
    total += m.video.bytes + m.poster.bytes + m.captions.bytes;
    const vtt = input.file(m.captions.file)?.text;
    if (vtt !== undefined && vtt !== toVtt(m.transcript))
      problems.push(`${where}: its captions do not say what its transcript says`);
    let at = -1;
    for (const c of m.chapters) {
      if (c.start <= at || c.start >= m.video.duration)
        problems.push(`${where}: chapter ${c.id} starts out of order or after the end`);
      at = c.start;
    }
    if (m.chapters[0]?.start !== 0)
      problems.push(`${where}: the first chapter does not start at 0`);
    let end = 0;
    for (const c of m.transcript) {
      if (c.start < end || c.end <= c.start || c.end > m.video.duration + 0.5)
        problems.push(
          `${where}: a transcript cue at ${c.start}s overlaps, is empty or runs past the end`,
        );
      end = c.end;
    }
  }
  if (total > MEDIA_BUDGET) problems.push(`media: ${total} B in all is over ${MEDIA_BUDGET} B`);
  return { data: problems.length ? null : parsed, problems };
}
