/**
 * Runs one agent process under the dispatcher's control:
 *
 * - an argument array, never a shell: nothing in it is interpolated or re-parsed;
 * - its own process group (POSIX), so a timeout, a cancellation or the dispatcher's shutdown ends
 *   the agent and everything it started (`SIGTERM` to the group, then `SIGKILL` after a grace);
 * - a minimal environment built by the caller (no inherited credential);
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
/** The process's start time as the OS reports it: with the pid, its identity across pid reuse. */
export declare function processStartToken(pid: number): string | null;
/** Whether a process with this pid and start token still runs (false after pid reuse). */
export declare function processAlive(identity: {
    pid: number;
    startToken: string | null;
}): boolean;
/**
 * Ends a process group: TERM, then KILL after the grace. Never throws. Returns a function that
 * cancels the pending KILL (called once the group has exited, so a reused pid is never hit).
 */
export declare function terminateGroup(pid: number, graceMs?: number): () => void;
export declare function runSupervised(spec: ProcessSpec): Promise<ProcessResult>;
