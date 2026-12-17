import { z } from "zod";
import { SECRET_ENV } from "./model.ts";
export { SECRET_ENV };
/** An Ed25519 public key the owner pinned, by its Comforge key id. */
export declare const PinnedKeySchema: z.ZodObject<{
    keyId: z.ZodString;
    publicKeyPem: z.ZodString;
}, z.core.$strict>;
/**
 * 0.3.0: the keys whose signed dispatch authorizations and commands this machine accepts for one
 * repository, pinned by the dispatcher's owner here (never read from the repository, an issue or
 * a host). Absent: the repository's owner-grant lifecycle keys, as before 0.3.0 (none in
 * operator mode). `lifecycleKeys` also accepts those, only when said.
 */
export declare const SignersSchema: z.ZodObject<{
    keys: z.ZodArray<z.ZodObject<{
        keyId: z.ZodString;
        publicKeyPem: z.ZodString;
    }, z.core.$strict>>;
    lifecycleKeys: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
/**
 * The trusted local repository map: a source names repositories by these keys, and every identity
 * (GitHub repository and its numeric id, the primary checkout) comes from here, never from an
 * event, an enqueue request or an issue.
 */
export declare const RepositoryEntrySchema: z.ZodObject<{
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    checkout: z.ZodString;
    baseBranches: z.ZodDefault<z.ZodArray<z.ZodString>>;
    priority: z.ZodDefault<z.ZodNumber>;
    revisions: z.ZodDefault<z.ZodBoolean>;
    agent: z.ZodOptional<z.ZodString>;
    signers: z.ZodOptional<z.ZodObject<{
        keys: z.ZodArray<z.ZodObject<{
            keyId: z.ZodString;
            publicKeyPem: z.ZodString;
        }, z.core.$strict>>;
        lifecycleKeys: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type RepositoryEntry = z.infer<typeof RepositoryEntrySchema>;
export declare const AgentEntrySchema: z.ZodObject<{
    executable: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodString>;
    allowedTools: z.ZodOptional<z.ZodArray<z.ZodString>>;
    acceptedAuthMethods: z.ZodOptional<z.ZodArray<z.ZodString>>;
    acceptUnverifiedAuth: z.ZodDefault<z.ZodBoolean>;
    path: z.ZodDefault<z.ZodArray<z.ZodString>>;
    passEnv: z.ZodDefault<z.ZodArray<z.ZodString>>;
    options: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    maxOutputBytes: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type AgentEntry = z.infer<typeof AgentEntrySchema>;
export declare const SourceSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"github-poll">;
    repositories: z.ZodArray<z.ZodString>;
    pollIntervalSeconds: z.ZodDefault<z.ZodNumber>;
    bootstrap: z.ZodDefault<z.ZodEnum<{
        preview: "preview";
        record: "record";
    }>>;
}, z.core.$strict>], "kind">;
export type SourceConfig = z.infer<typeof SourceSchema>;
export declare const LimitsSchema: z.ZodObject<{
    globalConcurrent: z.ZodDefault<z.ZodNumber>;
    perRepositoryConcurrent: z.ZodDefault<z.ZodNumber>;
    maxQueued: z.ZodDefault<z.ZodNumber>;
    attemptTimeoutSeconds: z.ZodDefault<z.ZodNumber>;
    maxAttempts: z.ZodDefault<z.ZodNumber>;
    leaseSeconds: z.ZodDefault<z.ZodNumber>;
    deadlineHours: z.ZodDefault<z.ZodNumber>;
    maxPages: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
/**
 * Bounded automatic recovery. Off unless enabled: without it a failed, blocked or uncertain job
 * waits for the owner's `retry` or `recover`, exactly as before. With it the dispatcher repairs
 * what it can observe completely, inside the job's own authorization and attempt limit, and
 * stops at every budget here. Nothing in it widens what an authorization allows.
 */
export declare const RecoverySchema: z.ZodObject<{
    enabled: z.ZodDefault<z.ZodBoolean>;
    maxAutomatic: z.ZodDefault<z.ZodNumber>;
    baseSeconds: z.ZodDefault<z.ZodNumber>;
    capSeconds: z.ZodDefault<z.ZodNumber>;
    jitter: z.ZodDefault<z.ZodNumber>;
    giveUpAfterHours: z.ZodDefault<z.ZodNumber>;
    providerCooldownSeconds: z.ZodDefault<z.ZodNumber>;
    switchAgents: z.ZodDefault<z.ZodBoolean>;
    maxLaunchesPerAgent: z.ZodDefault<z.ZodNumber>;
    abandonUnfoundWrites: z.ZodDefault<z.ZodBoolean>;
    ciWatchHours: z.ZodDefault<z.ZodNumber>;
    ciPollSeconds: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type RecoveryConfig = z.infer<typeof RecoverySchema>;
/**
 * Where the dispatcher runs. An agent with a shell runs as the dispatcher's own operating-system
 * user and can read what that user can: the hooks are a check, never a sandbox. `attended` (the
 * default) is a person at the machine starting each run; the unattended loop (`dispatch watch`)
 * is refused unless a deployment that bounds that exposure is declared here and its checks pass.
 */
export declare const IsolationSchema: z.ZodObject<{
    deployment: z.ZodDefault<z.ZodEnum<{
        attended: "attended";
        container: "container";
        "dedicated-user": "dedicated-user";
    }>>;
}, z.core.$strict>;
export declare const DispatchConfigSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-config/v1">;
    enabled: z.ZodDefault<z.ZodBoolean>;
    stateDirectory: z.ZodOptional<z.ZodString>;
    sources: z.ZodDefault<z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"github-poll">;
        repositories: z.ZodArray<z.ZodString>;
        pollIntervalSeconds: z.ZodDefault<z.ZodNumber>;
        bootstrap: z.ZodDefault<z.ZodEnum<{
            preview: "preview";
            record: "record";
        }>>;
    }, z.core.$strict>], "kind">>>;
    repositories: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        repository: z.ZodString;
        repositoryId: z.ZodNumber;
        checkout: z.ZodString;
        baseBranches: z.ZodDefault<z.ZodArray<z.ZodString>>;
        priority: z.ZodDefault<z.ZodNumber>;
        revisions: z.ZodDefault<z.ZodBoolean>;
        agent: z.ZodOptional<z.ZodString>;
        signers: z.ZodOptional<z.ZodObject<{
            keys: z.ZodArray<z.ZodObject<{
                keyId: z.ZodString;
                publicKeyPem: z.ZodString;
            }, z.core.$strict>>;
            lifecycleKeys: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
    }, z.core.$strict>>>;
    authorization: z.ZodDefault<z.ZodObject<{
        mode: z.ZodDefault<z.ZodLiteral<"verified-owner">>;
        requireExactIdentity: z.ZodDefault<z.ZodLiteral<true>>;
        local: z.ZodDefault<z.ZodBoolean>;
        signed: z.ZodDefault<z.ZodBoolean>;
        issueComments: z.ZodDefault<z.ZodBoolean>;
        revoked: z.ZodDefault<z.ZodArray<z.ZodString>>;
        commands: z.ZodDefault<z.ZodBoolean>;
        revokedKeys: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    agents: z.ZodDefault<z.ZodObject<{
        default: z.ZodDefault<z.ZodString>;
        allowed: z.ZodDefault<z.ZodArray<z.ZodString>>;
        clients: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            executable: z.ZodOptional<z.ZodString>;
            model: z.ZodOptional<z.ZodString>;
            allowedTools: z.ZodOptional<z.ZodArray<z.ZodString>>;
            acceptedAuthMethods: z.ZodOptional<z.ZodArray<z.ZodString>>;
            acceptUnverifiedAuth: z.ZodDefault<z.ZodBoolean>;
            path: z.ZodDefault<z.ZodArray<z.ZodString>>;
            passEnv: z.ZodDefault<z.ZodArray<z.ZodString>>;
            options: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
            maxOutputBytes: z.ZodDefault<z.ZodNumber>;
        }, z.core.$strict>>>;
        adapters: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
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
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    limits: z.ZodDefault<z.ZodObject<{
        globalConcurrent: z.ZodDefault<z.ZodNumber>;
        perRepositoryConcurrent: z.ZodDefault<z.ZodNumber>;
        maxQueued: z.ZodDefault<z.ZodNumber>;
        attemptTimeoutSeconds: z.ZodDefault<z.ZodNumber>;
        maxAttempts: z.ZodDefault<z.ZodNumber>;
        leaseSeconds: z.ZodDefault<z.ZodNumber>;
        deadlineHours: z.ZodDefault<z.ZodNumber>;
        maxPages: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    delivery: z.ZodDefault<z.ZodObject<{
        draft: z.ZodDefault<z.ZodBoolean>;
        autoMerge: z.ZodDefault<z.ZodLiteral<false>>;
    }, z.core.$strict>>;
    events: z.ZodDefault<z.ZodObject<{
        mode: z.ZodDefault<z.ZodEnum<{
            "local-jsonl": "local-jsonl";
            none: "none";
        }>>;
        path: z.ZodOptional<z.ZodString>;
        includePrompts: z.ZodDefault<z.ZodLiteral<false>>;
        webhooks: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            url: z.ZodString;
            secretEnv: z.ZodString;
            repositories: z.ZodArray<z.ZodString>;
            types: z.ZodOptional<z.ZodArray<z.ZodString>>;
            heartbeatSeconds: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
        staleAfterSeconds: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    retention: z.ZodDefault<z.ZodObject<{
        days: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    recovery: z.ZodDefault<z.ZodObject<{
        enabled: z.ZodDefault<z.ZodBoolean>;
        maxAutomatic: z.ZodDefault<z.ZodNumber>;
        baseSeconds: z.ZodDefault<z.ZodNumber>;
        capSeconds: z.ZodDefault<z.ZodNumber>;
        jitter: z.ZodDefault<z.ZodNumber>;
        giveUpAfterHours: z.ZodDefault<z.ZodNumber>;
        providerCooldownSeconds: z.ZodDefault<z.ZodNumber>;
        switchAgents: z.ZodDefault<z.ZodBoolean>;
        maxLaunchesPerAgent: z.ZodDefault<z.ZodNumber>;
        abandonUnfoundWrites: z.ZodDefault<z.ZodBoolean>;
        ciWatchHours: z.ZodDefault<z.ZodNumber>;
        ciPollSeconds: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    isolation: z.ZodDefault<z.ZodObject<{
        deployment: z.ZodDefault<z.ZodEnum<{
            attended: "attended";
            container: "container";
            "dedicated-user": "dedicated-user";
        }>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type DispatchConfig = z.infer<typeof DispatchConfigSchema>;
/** The agent a repository's work runs on. */
export declare const agentFor: (config: DispatchConfig, entry: RepositoryEntry) => string;
/** The repository entry for an `owner/name`, case-insensitively; null when not allowlisted. */
export declare function repositoryEntry(config: DispatchConfig, repository: string): {
    key: string;
    entry: RepositoryEntry;
} | null;
export declare class ConfigError extends Error {
    readonly code: "config-missing" | "config-invalid" | "config-unsafe";
    readonly detail: Record<string, unknown>;
    constructor(code: ConfigError["code"], message: string, detail?: Record<string, unknown>);
}
export declare function parseDispatchConfig(value: unknown): DispatchConfig;
/** Default locations, following the XDG base directories on every POSIX platform. */
export declare function defaultPaths(env: Readonly<Record<string, string | undefined>>): {
    config: string;
    state: string;
};
/**
 * Reads the configuration file, refusing one that another user could have written: a symbolic
 * link, a non-file, a file owned by someone else, or one writable by group or others.
 */
export declare function loadDispatchConfig(file: string, options?: {
    uid?: number;
}): DispatchConfig;
export declare function stateDirectoryOf(config: DispatchConfig, env: Readonly<Record<string, string | undefined>>): string;
