/**
 * Runs one agent process under the dispatcher's control:
 *
 * - an argument array, never a shell: nothing in it is interpolated or re-parsed;
 * - its own process group (POSIX), so a timeout, a cancellation or the dispatcher's shutdown ends
 *   the agent and everything it started (`SIGTERM` to the group, then `SIGKILL` after a grace);
 * - a minimal environment built by the caller (no inherited credential);
 * - with `onSpawn`, the client itself starts only once its process is recorded: until then the
 *   process is a gate (`GATE`) that knows nothing but to wait for its release, and that ends by
 *   itself when the dispatcher dies, stalls out of its lease or refuses. Pid and start time stay the
 *   same when the gate becomes the client, so what was recorded is what runs;
 * - stdin closed after the prompt, so a client waiting for a person gets end-of-file, not a hang;
 * - bounded, redacted output: the first and last bytes are kept, secrets are masked before
 *   anything is stored, and only a digest and a short tail leave this module.
 */
export interface ProcessSpec {
    executable: string;
    args: readonly string[];
    cwd: string;
    env: Readonly<Record<string, string>>;
    stdin?: string;
    timeoutMs: number;
    maxOutputBytes: number;
    graceMs?: number;
    signal?: AbortSignal;
    /** Further values masked in the captured output (the caller's own credentials). */
    redact?: readonly string[];
    /** Called once the process exists, before waiting: the caller records its identity. */
    onSpawn?: (identity: {
        pid: number;
        startToken: string | null;
    }) => Promise<void> | void;
}
export interface ProcessResult {
    code: number | null;
    signal: string | null;
    timedOut: boolean;
    cancelled: boolean;
    /** The spawn itself failed (missing executable, permission); nothing ran. */
    spawnError: string | null;
    stdout: string;
    stderr: string;
    truncated: boolean;
    outputDigest: string;
}
export declare function redact(text: string, extra?: readonly string[]): string;
/**
 * The process's start time as the OS reports it: with the pid, its identity across pid reuse. In UTC: the
 * time of day changes when the computer changes its zone, the process does not.
 */
export declare function processStartToken(pid: number): string | null;
/**
 * Whether a process with this pid and start token still runs (false after pid reuse), or something that
 * it started in its group. What cannot be found out counts as running: nothing is started beside it.
 */
export declare function processAlive(identity: {
    pid: number;
    startToken: string | null;
}): boolean;
/**
 * Ends a process group: TERM, then KILL after the grace. Never throws. Returns a function that
 * cancels the pending KILL (called once the group has exited, so a reused pid is never hit). `hold` keeps
 * this process until then: a command that ends right after would never send the KILL.
 */
export declare function terminateGroup(pid: number, graceMs?: number, hold?: boolean): () => void;
export declare function runSupervised(spec: ProcessSpec): Promise<ProcessResult>;
