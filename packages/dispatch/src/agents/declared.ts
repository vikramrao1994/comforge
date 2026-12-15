import { z } from "zod";
import type { ProcessResult } from "../supervisor.ts";
import {
  type AgentAdapter,
  firstSemver,
  outcomeFromText,
  type ProviderFailure,
  providerFailureIn,
  validOutcome,
} from "./adapter.ts";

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
export const BUILT_IN_AGENT_IDS = ["claude-code", "codex", "opencode"] as const;

export const ADAPTER_PLACEHOLDERS = [
  "{prompt}",
  "{cwd}",
  "{outcome-file}",
  "{model-args}",
] as const;

/** One argument: printable, bounded, no line break. */
const Arg = z
  .string()
  .min(1)
  .max(200)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  .refine((a) => !/[\u0000-\u001f\u007f]/.test(a), "no control characters");

/**
 * Flags that switch a client's own permission system, sandbox, hooks or sign-in off. Refused in
 * a definition: a best-effort list over known clients' wording, not a proof about an unknown one.
 */
const BYPASS =
  /dangerously|bypass|yolo|skip[-_]?(?:permissions?|hooks?|approvals?|trust)|no[-_]?(?:hooks?|sandbox|verify)|^--?(?:auto|bare|full-auto|trust-all|unsafe)$|approve[-_]?all|allow[-_]?all/i;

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
    command: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "a command name, no path"),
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
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const count = (token: string) => d.args.filter((a) => a === token).length;
    for (const a of [...d.args, ...d.modelArgs, ...d.versionArgs]) {
      if (BYPASS.test(a)) issue(`argument ${JSON.stringify(a)} looks like a permission bypass`);
      const braces = a.match(/\{[^}]*\}/g) ?? [];
      for (const b of braces)
        if (b !== "{model}" && !(ADAPTER_PLACEHOLDERS as readonly string[]).includes(b))
          issue(`unknown placeholder ${b}`);
    }
    for (const a of d.args)
      for (const ph of ADAPTER_PLACEHOLDERS)
        if (a !== ph && a.includes(ph)) issue(`${ph} must be a whole argument`);
    if (d.args.some((a) => a.includes("{model}")) || d.versionArgs.some((a) => a.includes("{")))
      issue("{model} belongs in modelArgs; versionArgs take no placeholder");
    if (d.modelArgs.some((a) => (ADAPTER_PLACEHOLDERS as readonly string[]).includes(a)))
      issue("modelArgs take only {model}");
    if (d.prompt === "argument" ? count("{prompt}") !== 1 : count("{prompt}") !== 0)
      issue("{prompt} appears exactly once with prompt: argument, and never with prompt: stdin");
    if (d.outcome === "file" ? count("{outcome-file}") !== 1 : count("{outcome-file}") !== 0)
      issue("{outcome-file} appears exactly once with outcome: file, and never with stdout");
    if (count("{model-args}") > 1 || count("{cwd}") > 1) issue("a placeholder appears once");
    if (d.modelArgs.length > 0 && count("{model-args}") !== 1)
      issue("modelArgs need {model-args} in args");
  });
export type AdapterDefinition = z.infer<typeof AdapterDefinitionSchema>;

export class AdapterDefinitionError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`the adapter definition is invalid: ${issues[0] ?? "unknown"}`);
    this.name = "AdapterDefinitionError";
    this.issues = issues;
  }
}

/** Validates a definition as data (a parsed JSON value), or says what is wrong with it. */
export function parseAdapterDefinition(value: unknown): AdapterDefinition {
  const parsed = AdapterDefinitionSchema.safeParse(value);
  if (!parsed.success)
    throw new AdapterDefinitionError(
      parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  return parsed.data;
}

const OUTCOME_FILE = "outcome.json";

/** The adapter a definition describes. */
export function declaredAdapter(id: string, definition: AdapterDefinition): AgentAdapter {
  if ((BUILT_IN_AGENT_IDS as readonly string[]).includes(id))
    throw new TypeError(`${id} is a built-in client`);
  const d = definition;
  const patterns: Record<ProviderFailure, readonly string[]> = {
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
      const args: string[] = [];
      for (const a of d.args) {
        if (a === "{prompt}") args.push(input.prompt);
        else if (a === "{cwd}") args.push(input.cwd);
        else if (a === "{outcome-file}") args.push(`${input.scratch}/${OUTCOME_FILE}`);
        else if (a === "{model-args}") {
          const model = input.entry.model;
          if (model) for (const m of d.modelArgs) args.push(m.replaceAll("{model}", model));
        } else args.push(a);
      }
      return { args, ...(d.prompt === "stdin" ? { stdin: input.prompt } : {}) };
    },
    readOutcome(result, readScratch) {
      if (d.outcome === "file") {
        const text = readScratch(OUTCOME_FILE);
        if (text) {
          try {
            const structured = validOutcome(JSON.parse(text));
            if (structured) return structured;
          } catch {
            // Not JSON: look for the outcome line.
          }
          const line = outcomeFromText(text);
          if (line) return line;
        }
      }
      return outcomeFromText(result.stdout);
    },
    classifyFailure: (result: ProcessResult) =>
      providerFailureIn(`${result.stdout.slice(-8192)}\n${result.stderr.slice(-8192)}`, patterns),
  };
}
