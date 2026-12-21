import { connect } from "node:net";
import path from "node:path";

/**
 * 0.8.0 (issue #206 R4 §3): the owner's own probes of what a check declares it needs, run only
 * when asked (`dispatch readiness --probe`), bounded, and never part of an approval.
 *
 * Network: one TCP connection to GitHub's API host on 443, which the dispatcher needs anyway,
 * closed at once; no request is sent. It says the network is reachable from here, not that
 * every host a check uses is. Browser: whether a browser runtime is installed where
 * verification runs (Playwright's cache, or a Chrome or Chromium executable). Nothing is
 * launched.
 */
export interface EnvironmentProbe {
  network: "reachable" | "unreachable";
  browser: "found" | "not-found";
  /** What was found, as a kind (never a listing of the home directory). */
  browserKind: "playwright" | "chrome" | "chromium" | null;
}

export interface ProbeHost {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  platform: string;
  exists(file: string): boolean;
  /** Entries of a directory; empty when it does not exist or cannot be read. */
  list(dir: string): string[];
  reach(host: string, port: number, timeoutMs: number): Promise<boolean>;
}

export const tcpReach = (host: string, port: number, timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });

export async function probeEnvironment(host: ProbeHost): Promise<EnvironmentProbe> {
  const network = (await host.reach("api.github.com", 443, 5000)) ? "reachable" : "unreachable";
  const caches = [
    host.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(host.home, "Library", "Caches", "ms-playwright"),
    path.join(host.home, ".cache", "ms-playwright"),
  ].filter((d): d is string => typeof d === "string" && path.isAbsolute(d));
  const playwright = caches.some((d) =>
    host.list(d).some((e) => /^(chromium|chrome|firefox|webkit)/.test(e)),
  );
  const pathDirs = (host.env.PATH ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d));
  const onPath = (names: string[]) =>
    pathDirs.some((d) => names.some((n) => host.exists(path.join(d, n))));
  const chrome =
    (host.platform === "darwin" &&
      host.exists("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")) ||
    onPath(["google-chrome", "google-chrome-stable", "chrome"]);
  const chromium =
    (host.platform === "darwin" &&
      host.exists("/Applications/Chromium.app/Contents/MacOS/Chromium")) ||
    onPath(["chromium", "chromium-browser"]);
  const browserKind = playwright ? "playwright" : chrome ? "chrome" : chromium ? "chromium" : null;
  return { network, browser: browserKind ? "found" : "not-found", browserKind };
}
