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
export declare const tcpReach: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
export declare function probeEnvironment(host: ProbeHost): Promise<EnvironmentProbe>;
