import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
/** Masks credentials that may appear in client output. Applied before anything is kept. */
const SECRET_PATTERNS = [
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
    /\bsk-[A-Za-z0-9_-]{20,}\b/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
/** A labelled value: `token: …`, `Authorization: Bearer …`, `api_key=…`. The label stays. */
const LABELLED = /(authorization|bearer|token|password|secret|api[_-]?key)(["'\s:=]+)([^\s"',;]{8,})/gi;
export function redact(text, extra = []) {
    let out = text;
    for (const value of extra)
        if (value.length >= 8)
            out = out.split(value).join("[redacted]");
    for (const pattern of SECRET_PATTERNS)
        out = out.replace(pattern, "[redacted]");
    return out.replace(LABELLED, (_m, label, sep) => `${label}${sep}[redacted]`);
}
/** Keeps the first and last half of `max` bytes of a stream. */
class Bounded {
    head = [];
    headBytes = 0;
    tail = [];
    tailBytes = 0;
    truncated = false;
    max;
    constructor(max) {
        this.max = max;
    }
    push(chunk) {
        const half = Math.floor(this.max / 2);
        if (this.headBytes < half) {
            const take = chunk.subarray(0, half - this.headBytes);
            this.head.push(take);
            this.headBytes += take.length;
            chunk = chunk.subarray(take.length);
        }
        if (chunk.length === 0)
            return;
        this.tail.push(chunk);
        this.tailBytes += chunk.length;
        while (this.tailBytes > half && this.tail.length > 0) {
            const first = this.tail[0];
            const excess = this.tailBytes - half;
            this.truncated = true;
            if (first.length <= excess) {
                this.tail.shift();
                this.tailBytes -= first.length;
            }
            else {
                this.tail[0] = first.subarray(excess);
                this.tailBytes -= excess;
            }
        }
    }
    text() {
        const head = Buffer.concat(this.head).toString("utf8");
        const tail = Buffer.concat(this.tail).toString("utf8");
        return this.truncated ? `${head}\n[… output truncated …]\n${tail}` : head + tail;
    }
}
/** The process's start time as the OS reports it: with the pid, its identity across pid reuse. */
export function processStartToken(pid) {
    if (process.platform === "win32")
        return null;
    const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf8",
        timeout: 5000,
        env: { PATH: "/bin:/usr/bin", LC_ALL: "C" },
    });
    const out = (r.stdout ?? "").trim();
    return r.status === 0 && out.length > 0 ? out : null;
}
/** Whether a process with this pid and start token still runs (false after pid reuse). */
export function processAlive(identity) {
    try {
        process.kill(identity.pid, 0);
    }
    catch (error) {
        return error.code === "EPERM";
    }
    if (identity.startToken === null)
        return true;
    return processStartToken(identity.pid) === identity.startToken;
}
/**
 * Ends a process group: TERM, then KILL after the grace. Never throws. Returns a function that
 * cancels the pending KILL (called once the group has exited, so a reused pid is never hit).
 */
export function terminateGroup(pid, graceMs = 10_000) {
    const kill = (signal) => {
        try {
            if (process.platform === "win32")
                process.kill(pid, signal);
            else
                process.kill(-pid, signal);
        }
        catch {
            // Already gone.
        }
    };
    kill("SIGTERM");
    const timer = setTimeout(() => kill("SIGKILL"), graceMs);
    timer.unref?.();
    return () => clearTimeout(timer);
}
export function runSupervised(spec) {
    const stdout = new Bounded(spec.maxOutputBytes);
    const stderr = new Bounded(Math.max(4096, Math.floor(spec.maxOutputBytes / 4)));
    const secrets = [
        ...Object.entries(spec.env)
            .filter(([name]) => /TOKEN|SECRET|KEY|PASSWORD/i.test(name))
            .map(([, v]) => v),
        ...(spec.redact ?? []),
    ];
    return new Promise((resolve) => {
        let child;
        let settled = false;
        let timedOut = false;
        let cancelled = false;
        let cancelKill = null;
        let drainTimer = null;
        const finish = (code, signal, spawnError) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            if (drainTimer)
                clearTimeout(drainTimer);
            cancelKill?.();
            spec.signal?.removeEventListener("abort", onAbort);
            const out = redact(stdout.text(), secrets);
            const err = redact(stderr.text(), secrets);
            resolve({
                code,
                signal,
                timedOut,
                cancelled,
                spawnError,
                stdout: out,
                stderr: err,
                truncated: stdout.truncated || stderr.truncated,
                outputDigest: createHash("sha256").update(out).update("\0").update(err).digest("hex"),
            });
        };
        try {
            child = spawn(spec.executable, [...spec.args], {
                cwd: spec.cwd,
                env: { ...spec.env },
                shell: false,
                detached: process.platform !== "win32",
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true,
            });
        }
        catch (error) {
            finish(null, null, error instanceof Error ? error.message : String(error));
            return;
        }
        const stop = () => {
            if (child.pid !== undefined && !cancelKill)
                cancelKill = terminateGroup(child.pid, spec.graceMs ?? 10_000);
        };
        const onAbort = () => {
            cancelled = true;
            stop();
        };
        const timer = setTimeout(() => {
            timedOut = true;
            stop();
        }, spec.timeoutMs);
        timer.unref?.();
        if (spec.signal?.aborted)
            onAbort();
        else
            spec.signal?.addEventListener("abort", onAbort, { once: true });
        child.stdout?.on("data", (c) => stdout.push(c));
        child.stderr?.on("data", (c) => stderr.push(c));
        // A spawn failure is an error before any process existed; after one, it is that run's failure.
        child.on("error", (error) => finish(null, null, child.pid === undefined ? error.message : null));
        child.on("close", (code, signal) => finish(code, signal, null));
        // A descendant that left the group may hold the output open: after the agent itself exits,
        // the streams get a bounded time to drain, then the run settles anyway.
        child.on("exit", (code, signal) => {
            drainTimer = setTimeout(() => {
                if (child.pid !== undefined)
                    terminateGroup(child.pid, 1000);
                finish(code, signal, null);
            }, 5000);
            drainTimer.unref?.();
        });
        child.stdin?.on("error", () => { });
        child.stdin?.end(spec.stdin ?? "");
        if (child.pid !== undefined && spec.onSpawn) {
            const identity = { pid: child.pid, startToken: processStartToken(child.pid) };
            Promise.resolve(spec.onSpawn(identity)).catch(() => {
                // The identity could not be recorded: the job will be uncertain; stop the process now.
                cancelled = true;
                stop();
            });
        }
    });
}
