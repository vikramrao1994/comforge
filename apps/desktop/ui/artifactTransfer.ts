/**
 * One panel's transfers (issue #208): asks the native side to fetch a file, reads it in bounded
 * parts, checks the whole against its manifest before anything is drawn, and saves it. One
 * transfer at a time: showing another file cancels the one before it. The native side holds the
 * file; this holds its token and, for small files, its bytes, both only while the latest listing
 * authorizes the file.
 */
import {
  ArtifactCache,
  type ArtifactEntry,
  MAX_SAVE_BYTES,
  PREVIEW_BYTES,
  verifyBytes,
} from "./artifacts.ts";
import { type Bridge, isNativeError } from "./bridge.ts";

export interface Progress {
  /** `fetching`: the CLI downloads and verifies (it reports no part of it); `reading`: into the window. */
  phase: "fetching" | "reading";
  received: number;
  total: number;
}
export type Fetched =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: string; message: string };
export type Saved = { ok: true; bytes: number } | { ok: false; code: string; message: string };

const failed = (e: unknown) =>
  isNativeError(e)
    ? { ok: false as const, code: e.code, message: e.message }
    : { ok: false as const, code: "failed", message: e instanceof Error ? e.message : String(e) };
const stopped = { ok: false as const, code: "cancelled", message: "the transfer was cancelled" };
export const entryKey = (e: ArtifactEntry) => `${e.target.kind}:${e.target.number}:${e.key}`;

export function createTransfers(bridge: Bridge, cache = new ArtifactCache()) {
  const tokens = new Map<string, string>();
  let current: string | null = null;
  let count = 0;
  const run = Math.random().toString(36).slice(2, 10);

  function cancel() {
    if (!current) return;
    void bridge.artifactCancel(current).catch(() => {});
    current = null;
  }
  async function hold(handle: string, e: ArtifactEntry, request: string): Promise<string> {
    const kept = tokens.get(entryKey(e));
    if (kept) return kept;
    const got = await bridge.artifactFetch(
      handle,
      e.target.kind,
      e.target.number,
      e.manifest?.id ?? "",
      request,
    );
    tokens.set(entryKey(e), got.token);
    return got.token;
  }
  const release = (key: string) => {
    const token = tokens.get(key);
    tokens.delete(key);
    if (token) void bridge.artifactRelease(token).catch(() => {});
  };

  async function read(
    handle: string,
    e: ArtifactEntry,
    progress: (p: Progress) => void = () => {},
  ): Promise<Fetched> {
    if (!e.manifest)
      return {
        ok: false,
        code: "no-manifest",
        message: "there is no manifest to verify the bytes against",
      };
    const total = e.manifest.bytes;
    if (total > PREVIEW_BYTES[e.preview])
      return { ok: false, code: "too-large", message: "larger than this window draws" };
    cancel();
    const kept = cache.get(e);
    if (kept) return { ok: true, bytes: kept };
    count += 1;
    const request = `${run}-${count}`;
    current = request;
    try {
      progress({ phase: "fetching", received: 0, total });
      let token = await hold(handle, e, request);
      const bytes = new Uint8Array(total);
      let at = 0;
      while (at < total) {
        if (current !== request) return stopped;
        progress({ phase: "reading", received: at, total });
        let part: Uint8Array;
        try {
          part = new Uint8Array(await bridge.artifactRead(token, at));
        } catch (err) {
          // Held too long ago: the native side let it go. Fetched (and authorized) again, once.
          if (at !== 0 || !isNativeError(err) || err.code !== "artifact-released") throw err;
          tokens.delete(entryKey(e));
          token = await hold(handle, e, request);
          part = new Uint8Array(await bridge.artifactRead(token, at));
        }
        if (part.length === 0 || at + part.length > total)
          return {
            ok: false,
            code: "size-mismatch",
            message: `the file is not the ${total} bytes its manifest names`,
          };
        bytes.set(part, at);
        at += part.length;
      }
      if (current !== request) return stopped;
      const check = await verifyBytes(bytes, e.manifest);
      if (!check.ok) {
        release(entryKey(e));
        return check;
      }
      cache.put(e, bytes);
      return { ok: true, bytes };
    } catch (err) {
      return failed(err);
    } finally {
      if (current === request) current = null;
    }
  }

  async function save(
    handle: string,
    e: ArtifactEntry,
    progress: (p: Progress) => void = () => {},
  ): Promise<Saved> {
    if (!e.manifest)
      return {
        ok: false,
        code: "no-manifest",
        message: "there is no manifest to verify the bytes against",
      };
    if (e.manifest.bytes > MAX_SAVE_BYTES)
      return { ok: false, code: "too-large", message: "larger than the published CLI reads" };
    cancel();
    count += 1;
    const request = `${run}-${count}`;
    current = request;
    try {
      for (let again = false; ; again = true) {
        progress({ phase: "fetching", received: 0, total: e.manifest.bytes });
        const token = await hold(handle, e, request);
        if (current !== request) return stopped;
        try {
          return { ok: true, bytes: (await bridge.artifactSave(token, e.filename)).bytes };
        } catch (err) {
          if (again || !isNativeError(err) || err.code !== "artifact-released") throw err;
          tokens.delete(entryKey(e));
        }
      }
    } catch (err) {
      return failed(err);
    } finally {
      if (current === request) current = null;
    }
  }

  return {
    read,
    save,
    cancel,
    /** Keeps only what this listing still authorizes, here and on the native side. */
    retain(listed: readonly ArtifactEntry[]) {
      cache.retain(listed);
      const keep = new Set(listed.filter((e) => e.trust.fetchable).map(entryKey));
      for (const key of [...tokens.keys()]) if (!keep.has(key)) release(key);
    },
    /** Ends the transfer and lets every held file go (the viewer closed, the panel went away). */
    releaseAll() {
      cancel();
      for (const key of [...tokens.keys()]) release(key);
    },
  };
}
export type Transfers = ReturnType<typeof createTransfers>;
