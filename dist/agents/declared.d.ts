import { z } from "zod";
import { type AgentAdapter } from "./adapter.ts";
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
export declare const ADAPTER_SCHEMA = "comforge-dispatch-adapter/v1";
/** The built-in clients' ids: a declared adapter never takes one. */
export declare const BUILT_IN_AGENT_IDS: readonly ["claude-code", "codex", "opencode"];
export declare const ADAPTER_PLACEHOLDERS: readonly ["{prompt}", "{cwd}", "{outcome-file}", "{model-args}"];
/** Programs that run whatever their arguments say: never a declared adapter's command. */
export declare const INTERPRETERS: RegExp;
export declare const AdapterDefinitionSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-adapter/v1">;
    title: z.ZodString;
    command: z.ZodString;
    minVersion: z.ZodString;
    versionArgs: z.ZodDefault<z.ZodArray<z.ZodString>>;
    prompt: z.ZodEnum<{
        argument: "argument";
        stdin: "stdin";
    }>;
    args: z.ZodArray<z.ZodString>;
    modelArgs: z.ZodDefault<z.ZodArray<z.ZodString>>;
    outcome: z.ZodEnum<{
        file: "file";
        stdout: "stdout";
    }>;
    hooks: z.ZodEnum<{
        always: "always";
        plugin: "plugin";
        "trusted-only": "trusted-only";
    }>;
    failures: z.ZodDefault<z.ZodObject<{
        usageLimit: z.ZodDefault<z.ZodArray<z.ZodString>>;
        authLost: z.ZodDefault<z.ZodArray<z.ZodString>>;
        outage: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type AdapterDefinition = z.infer<typeof AdapterDefinitionSchema>;
export declare class AdapterDefinitionError extends Error {
    readonly issues: string[];
    constructor(issues: string[]);
}
/** Validates a definition as data (a parsed JSON value), or says what is wrong with it. */
export declare function parseAdapterDefinition(value: unknown): AdapterDefinition;
/** The adapter a definition describes. */
export declare function declaredAdapter(id: string, definition: AdapterDefinition): AgentAdapter;
