import { z } from "zod";
import { firstSemver, outcomeFromText, providerFailureIn, validOutcome, } from "./adapter.js";
/**
 * A declared adapter: a third-party coding-agent client described as data, in the dispatcher's
 * own trusted local configuration. It is a launch contract, never code: nothing is imported,
 * evaluated or loaded from it, and a repository cannot supply one (the configuration is a local
 * file owned by the person who runs the dispatcher, refused when anyone else could write it).
 *
 * What a definition can say is deliberately small: the command's name, how to ask its version,
 * a fixed argument list with four placeholders, where the prompt goes, where the outcome is
 * read, and plain substrings that mark a provider refusal. What it cannot say: an executable
 * path (the client entry names one, absolute, checked like every other), an environment, a
 * shell line, a permission bypass. Its sign-in is never inspected, so the client entry must
 * accept it explicitly (`acceptUnverifiedAuth`).
 */
export const ADAPTER_SCHEMA = "comforge-dispatch-adapter/v1";
/** The built-in clients' ids: a declared adapter never takes one. */
export const BUILT_IN_AGENT_IDS = ["claude-code", "codex", "opencode"];
export const ADAPTER_PLACEHOLDERS = [
    "{prompt}",
    "{cwd}",
    "{outcome-file}",
    "{model-args}",
];
/** One argument: printable, bounded, no line break. */
const Arg = z
    .string()
    .min(1)
    .max(200)
    .refine((a) => !hidden(a), "no control, zero-width or direction characters");
/**
 * Flags that switch a client's own permission system, sandbox, hooks or sign-in off. Refused in
 * a definition. Advisory: a list over known clients' wording, not a proof about an unknown
 * client. What a definition launches is exactly its argument list, which registration prints
 * for the owner to read; the owner's reading is the control, this list is a net under it.
 */
const BYPASS = /dangerously|danger-full-access|yolo|(?:bypass|skip|disable|no)[-_]?(?:permissions?|hooks?|approvals?|sandbox|trust)(?:$|[=\s])|^--?(?:auto|bare|full-auto|trust|trust-all|unsafe|yes|y|yes-always|force|no-verify)(?:=.*)?$|auto[-_]?approve|approve[-_]?all|allow[-_]?all(?:$|=)|^(?:never|acceptEdits|bypassPermissions)$|sandbox_mode=/i;
/** Programs that run whatever their arguments say: never a declared adapter's command. */
export const INTERPRETERS = /^(?:sh|bash|zsh|dash|fish|ksh|csh|tcsh|env|sudo|doas|su|exec|xargs|nohup|time|timeout|python[0-9.]*|node|bun|deno|perl|ruby|php|lua|osascript|pwsh|powershell|cmd|busybox|ssh|nc|ncat|curl|wget|git|make|npx|bunx|npm|pnpm|yarn)$/i;
/** Characters that hide or reorder text: never in an argument a person reviews. */
const hidden = (text) => {
    for (const ch of text) {
        const c = ch.codePointAt(0);
        if (c < 0x20 ||
            c === 0x7f ||
            (c >= 0x200b && c <= 0x200f) ||
            (c >= 0x2028 && c <= 0x202e) ||
            (c >= 0x2066 && c <= 0x2069) ||
            c === 0xfeff)
            return true;
    }
    return false;
};
const Marker = z.string().min(3).max(120);
export const AdapterDefinitionSchema = z
    .object({
    schema: z.literal(ADAPTER_SCHEMA),
    title: z
        .string()
        .min(1)
        .max(60)
        .regex(/^[A-Za-z0-9][A-Za-z0-9 ._()-]*$/, "letters, digits, spaces and . _ ( ) -"),
    /** The client's command name, for messages; the executable itself is the client entry's path. */
    command: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "a command name, no path")
        .refine((c) => !INTERPRETERS.test(c), "a shell, interpreter or launcher is not an agent client"),
    /** The oldest client version this contract was checked against; an older one is refused. */
    minVersion: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, "MAJOR.MINOR.PATCH"),
    versionArgs: z.array(Arg).min(1).max(4).default(["--version"]),
    prompt: z.enum(["stdin", "argument"]),
    /**
     * The launch arguments. Placeholders, each a whole argument: `{prompt}` (the fixed prompt,
     * only with `prompt: argument`), `{cwd}` (the governed checkout), `{outcome-file}` (a
     * private file for the outcome, only with `outcome: file`) and `{model-args}` (replaced by
     * `modelArgs` when the client entry names a model, removed otherwise).
     */
    args: z.array(Arg).max(64),
    /** Arguments that select a model; `{model}` in them is the client entry's model. */
    modelArgs: z.array(Arg).max(4).default([]),
    /** `stdout`: the `COMFORGE-OUTCOME` line in the output; `file`: the outcome file's content. */
    outcome: z.enum(["stdout", "file"]),
    /** When the repository's installed Comforge hooks run in this client (reported by doctor). */
    hooks: z.enum(["always", "trusted-only", "plugin"]),
    /** Plain substrings (case-insensitive) of a failed run's output that mark a provider refusal. */
    failures: z
        .object({
        usageLimit: z.array(Marker).max(8).default([]),
        authLost: z.array(Marker).max(8).default([]),
        outage: z.array(Marker).max(8).default([]),
    })
        .strict()
        .default({ usageLimit: [], authLost: [], outage: [] }),
})
    .strict()
    .superRefine((d, ctx) => {
    const issue = (message) => ctx.addIssue({ code: "custom", message });
    const count = (token) => d.args.filter((a) => a === token).length;
    for (const a of [...d.args, ...d.modelArgs, ...d.versionArgs]) {
        if (BYPASS.test(a))
            issue(`argument ${JSON.stringify(a)} looks like a permission bypass`);
        const braces = a.match(/\{[^}]*\}/g) ?? [];
        for (const b of braces)
            if (b !== "{model}" && !ADAPTER_PLACEHOLDERS.includes(b))
                issue(`unknown placeholder ${b}`);
    }
    for (const a of d.args)
        for (const ph of ADAPTER_PLACEHOLDERS)
            if (a !== ph && a.includes(ph))
                issue(`${ph} must be a whole argument`);
    if (d.args.some((a) => a.includes("{model}")) || d.versionArgs.some((a) => a.includes("{")))
        issue("{model} belongs in modelArgs; versionArgs take no placeholder");
    if (d.modelArgs.some((a) => (a.match(/\{[^}]*\}/g) ?? []).some((b) => b !== "{model}")))
        issue("modelArgs take only {model}");
    if (d.prompt === "argument" ? count("{prompt}") !== 1 : count("{prompt}") !== 0)
        issue("{prompt} appears exactly once with prompt: argument, and never with prompt: stdin");
    if (d.outcome === "file" ? count("{outcome-file}") !== 1 : count("{outcome-file}") !== 0)
        issue("{outcome-file} appears exactly once with outcome: file, and never with stdout");
    if (count("{model-args}") > 1 || count("{cwd}") > 1)
        issue("a placeholder appears once");
    if (d.modelArgs.length > 0 && count("{model-args}") !== 1)
        issue("modelArgs need {model-args} in args");
});
export class AdapterDefinitionError extends Error {
    issues;
    constructor(issues) {
        super(`the adapter definition is invalid: ${issues[0] ?? "unknown"}`);
        this.name = "AdapterDefinitionError";
        this.issues = issues;
    }
}
/** Validates a definition as data (a parsed JSON value), or says what is wrong with it. */
export function parseAdapterDefinition(value) {
    const parsed = AdapterDefinitionSchema.safeParse(value);
    if (!parsed.success)
        throw new AdapterDefinitionError(parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
    return parsed.data;
}
const OUTCOME_FILE = "outcome.json";
/** The adapter a definition describes. */
export function declaredAdapter(id, definition) {
    if (BUILT_IN_AGENT_IDS.includes(id))
        throw new TypeError(`${id} is a built-in client`);
    const d = definition;
    const patterns = {
        "usage-limit": d.failures.usageLimit,
        "auth-lost": d.failures.authLost,
        "provider-outage": d.failures.outage,
    };
    return {
        id,
        title: d.title,
        command: d.command,
        minVersion: d.minVersion,
        capabilities: {
            // Never inspected: the client entry accepts it explicitly, or the agent is refused.
            auth: "unverifiable",
            structuredOutput: false,
            prompt: d.prompt,
            hooks: d.hooks,
            cancellation: "process-group",
            interactive: false,
        },
        versionArgs: d.versionArgs,
        parseVersion: firstSemver,
        authArgs: null,
        defaultAuthMethods: [],
        judgeAuth: () => ({ ok: false, method: null, reason: "agent-auth-unaccepted" }),
        launch(input) {
            const args = [];
            for (const a of d.args) {
                if (a === "{prompt}")
                    args.push(input.prompt);
                else if (a === "{cwd}")
                    args.push(input.cwd);
                else if (a === "{outcome-file}")
                    args.push(`${input.scratch}/${OUTCOME_FILE}`);
                else if (a === "{model-args}") {
                    const model = input.entry.model;
                    if (model)
                        for (const m of d.modelArgs)
                            args.push(m.replaceAll("{model}", model));
                }
                else
                    args.push(a);
            }
            return { args, ...(d.prompt === "stdin" ? { stdin: input.prompt } : {}) };
        },
        readOutcome(result, readScratch) {
            // One place only: with `outcome: file`, what the client printed is never the outcome.
            if (d.outcome === "stdout")
                return outcomeFromText(result.stdout);
            const text = readScratch(OUTCOME_FILE);
            if (!text)
                return null;
            try {
                const structured = validOutcome(JSON.parse(text));
                if (structured)
                    return structured;
            }
            catch {
                // Not JSON: look for the outcome line.
            }
            return outcomeFromText(text);
        },
        classifyFailure(result) {
            // Standard error only: the client's own words, not the agent's or its commands'.
            const kind = providerFailureIn(result.stderr.slice(-8192), patterns);
            return kind ? { kind, evidence: "text" } : null;
        },
    };
}
