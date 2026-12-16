import { accessSync, constants, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { OutcomeSchema, SCHEMAS, SECRET_ENV } from "../model.js";
/** Why a provider refused a run, when the client's failure says so. */
export const PROVIDER_FAILURES = ["usage-limit", "auth-lost", "provider-outage"];
/**
 * Reads a failed run's text for a provider refusal. A heuristic over the client's own error
 * wording: it is consulted only for a run that already failed (a non-zero exit), it decides only
 * when and on which authorized agent the job is tried again, and anything it does not recognise
 * stays an ordinary failed exit. The first match in this order wins.
 */
export function providerFailureIn(text, patterns) {
    const sample = text.slice(-16_384);
    const lower = sample.toLowerCase();
    for (const kind of PROVIDER_FAILURES)
        for (const p of patterns[kind])
            if (typeof p === "string" ? lower.includes(p.toLowerCase()) : p.test(sample))
                return kind;
    return null;
}
/**
 * Wording of the built-in clients' own provider errors. Phrases, and a status code only next to
 * the word that makes it one: a bare number or a word such as "unauthorized" appears in any
 * project's failing tests.
 */
export const COMMON_PROVIDER_PATTERNS = {
    "usage-limit": [
        /usage limit/i,
        /hit your (?:usage |session |weekly |\d+-hour )?limit/i,
        /(?:session|weekly|\d+-hour) limit reached/i,
        /rate[ _-]limit(?:ed|_error| exceeded| reached)/i,
        /quota (?:exceeded|exhausted)|exceeded your current quota|insufficient_quota/i,
        /credit balance is too low/i,
        /too many requests/i,
        /(?:api error|http error)[ :=]{1,3}429\b/i,
    ],
    "auth-lost": [
        /not logged in/i,
        /please run \/login/i,
        /authentication_error/i,
        /invalid api key/i,
        /oauth token (?:has )?expired/i,
        /(?:api error|http error)[ :=]{1,3}401\b/i,
    ],
    "provider-outage": [
        /overloaded_error|\boverloaded\b/i,
        /service unavailable/i,
        /bad gateway/i,
        /stream disconnected/i,
        /(?:api error|http error)[ :=]{1,3}(?:500|502|503|504|529)\b/i,
        /\bE(?:CONNRESET|TIMEDOUT|AI_AGAIN)\b/,
    ],
};
/** `1.2.3` comparison; anything unparsable compares as older (fail closed). */
export function versionAtLeast(version, min) {
    if (!version)
        return false;
    const parse = (v) => v.split(".").map((p) => Number.parseInt(p, 10));
    const a = parse(version);
    const b = parse(min);
    if (a.length < 3 || a.some((n) => !Number.isFinite(n)))
        return false;
    for (let i = 0; i < 3; i++) {
        const x = a[i];
        const y = b[i];
        if (x !== y)
            return x > y;
    }
    return true;
}
export const firstSemver = (text) => /(?:^|[^0-9.])v?(\d+\.\d+\.\d+)(?![0-9])/.exec(text)?.[1] ?? null;
/** The line an agent may print to report its outcome when the client has no structured output. */
export const OUTCOME_LINE = "COMFORGE-OUTCOME ";
/** Finds the last `COMFORGE-OUTCOME {json}` in text and validates it. */
export function outcomeFromText(text) {
    let found = null;
    for (const line of text.split(/\r?\n/)) {
        const at = line.indexOf(OUTCOME_LINE);
        if (at < 0)
            continue;
        try {
            const parsed = OutcomeSchema.safeParse(JSON.parse(line.slice(at + OUTCOME_LINE.length)));
            if (parsed.success)
                found = parsed.data;
        }
        catch {
            // Not JSON.
        }
    }
    return found;
}
export function validOutcome(value) {
    const parsed = OutcomeSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}
export const OUTCOME_EXAMPLE = `${OUTCOME_LINE}{"schema":"${SCHEMAS.outcome}","status":"completed","summary":"…"}`;
export class AgentRegistry {
    adapters = new Map();
    constructor(adapters) {
        for (const a of adapters)
            this.register(a);
    }
    /** Trusted input only: built-in code, or a definition from the trusted local configuration. */
    register(adapter) {
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(adapter.id))
            throw new TypeError("invalid agent id");
        if (this.adapters.has(adapter.id))
            throw new TypeError(`agent ${adapter.id} is registered twice`);
        this.adapters.set(adapter.id, adapter);
    }
    get(id) {
        return this.adapters.get(id) ?? null;
    }
    ids() {
        return [...this.adapters.keys()].sort();
    }
}
export class ExecutableRefusal extends Error {
    constructor(message) {
        super(message);
        this.name = "ExecutableRefusal";
    }
}
const inside = (child, parent) => {
    const rel = path.relative(parent, child);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
/**
 * The real path of the client executable: the configured absolute path, or the first match on
 * PATH. Refused when it is not a regular executable file, is writable by group or others, or lies
 * inside a repository checkout (a repository must never choose the program that runs it).
 */
export function resolveExecutable(adapter, entry, options) {
    const candidates = entry.executable
        ? [entry.executable]
        : options.pathVariable
            .split(path.delimiter)
            .filter((d) => path.isAbsolute(d))
            .map((d) => path.join(d, adapter.command));
    for (const candidate of candidates) {
        let real;
        try {
            real = realpathSync(candidate);
            accessSync(real, constants.X_OK);
        }
        catch {
            if (entry.executable)
                throw new ExecutableRefusal(`${candidate} is not an executable file`);
            continue;
        }
        const stat = statSync(real);
        if (!stat.isFile())
            throw new ExecutableRefusal(`${real} is not a regular file`);
        if ((stat.mode & 0o022) !== 0)
            throw new ExecutableRefusal(`${real} is writable by group or others`);
        for (const root of options.forbiddenRoots) {
            let realRoot = root;
            try {
                realRoot = realpathSync(root);
            }
            catch {
                // A root that does not exist contains nothing.
            }
            if (inside(real, realRoot))
                throw new ExecutableRefusal(`${real} lies inside a repository checkout`);
        }
        return real;
    }
    throw new ExecutableRefusal(`${adapter.command} was not found on PATH`);
}
/** Variables every agent gets from the dispatcher's own environment, when set. */
const BASE_ENV = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL", "TZ"];
const SYSTEM_PATH = [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
];
/**
 * The agent's whole environment: a short allowlist, a PATH of the client's own directory, the
 * configured directories and the system ones, and nothing secret. GitHub and model API
 * credentials are never passed: the agent cannot push (the lifecycle delivers), and the client
 * signs in with its own stored subscription login, not an API key the dispatcher might hold.
 */
export function agentEnvironment(source, executable, entry, extra = {}) {
    const env = {};
    for (const name of [...BASE_ENV, ...entry.passEnv]) {
        if (SECRET_ENV.test(name))
            continue;
        const value = source[name];
        if (typeof value === "string" && value.length > 0 && value.length < 4096)
            env[name] = value;
    }
    const dirs = [path.dirname(executable), ...entry.path, ...SYSTEM_PATH];
    env.PATH = [...new Set(dirs)].join(path.delimiter);
    env.TERM = "dumb";
    env.NO_COLOR = "1";
    for (const [k, v] of Object.entries(extra))
        if (!SECRET_ENV.test(k))
            env[k] = v;
    return env;
}
