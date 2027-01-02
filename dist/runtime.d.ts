/** A finished child process. */
export interface RunResult {
    status: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
}
export interface RunOptions {
    cwd: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
    input?: string;
}
/**
 * Everything a command touches outside its arguments, so tests and embedders can supply it:
 * the working directory, environment, clock, `fetch` and how child processes run.
 */
export interface Runtime {
    cwd: string;
    env: Readonly<Record<string, string | undefined>>;
    now(): number;
    fetchImpl?: typeof fetch;
    run(command: string, args: readonly string[], options: RunOptions): RunResult;
    /**
     * Optional (cli 0.24.0): whether a person is at this process's terminal (stdin and stdout a
     * TTY). Default: read from the process. An embedder without a terminal answers false.
     */
    interactive?(): boolean;
}
export declare function spawnRun(command: string, args: readonly string[], options: RunOptions): RunResult;
export declare function defaultRuntime(): Runtime;
export declare function childEnv(env: Readonly<Record<string, string | undefined>>, options?: {
    dropCredentials?: readonly string[];
}): Record<string, string | undefined>;
export declare function gitRun(rt: Runtime, cwd: string, args: readonly string[]): RunResult;
/**
 * A runtime for reading a folder nobody vouched for: its Git takes no program from the folder's own
 * settings. A missing object is not fetched, no transport is allowed, and there is no monitor, hook or
 * signature program. (Filters run only where the working tree is compared: see `programsNamedIn`.)
 * As options, not as variables: Git before 2.31 does not know those, and would go on without them.
 */
export declare function guardedRuntime(rt: Runtime): Runtime;
/**
 * The settings of this clone alone that make Git start a program when it reads, compares or asks a remote.
 * Reading settings starts nothing. A person's own settings (global, system) are theirs and are not listed.
 */
export declare function programsNamedIn(rt: Runtime, root: string): string[];
/** git, returning trimmed stdout; any failure is `git-failed` with the command's stderr. */
export declare function git(rt: Runtime, cwd: string, args: readonly string[]): string;
export declare const gitOk: (rt: Runtime, cwd: string, args: readonly string[]) => boolean;
