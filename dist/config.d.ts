import { z } from "zod";
import { SECRET_ENV } from "./model.ts";
export { SECRET_ENV };
/**
 * A command an agent may run, as words (`bun test`, `sh check.sh`): the first word is the program,
 * then at most seven fixed arguments, matched as a prefix. No shell syntax: no pipes, redirects,
 * substitutions, globs or quotes, so an allowed prefix cannot smuggle another command.
 */
export declare const CommandRule: z.ZodString;
/**
 * 0.8.0 (issue #206 R5): how the dispatcher's broker authenticates to a remote server. Secrets
 * are named, never written here: their values come from the dispatcher's environment (or the
 * desktop application's credential store) and reach only the server's origin.
 */
export declare const RemoteAuthSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"none">;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"bearer">;
    secret: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"oauth">;
    tokenUrl: z.ZodString;
    clientId: z.ZodString;
    refreshSecret: z.ZodString;
    clientSecret: z.ZodOptional<z.ZodString>;
    scope: z.ZodOptional<z.ZodString>;
}, z.core.$strict>], "kind">;
export declare const McpServerSchema: z.ZodObject<{
    command: z.ZodOptional<z.ZodString>;
    url: z.ZodOptional<z.ZodString>;
    auth: z.ZodOptional<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"none">;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"bearer">;
        secret: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"oauth">;
        tokenUrl: z.ZodString;
        clientId: z.ZodString;
        refreshSecret: z.ZodString;
        clientSecret: z.ZodOptional<z.ZodString>;
        scope: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>], "kind">>;
    allowPrivate: z.ZodOptional<z.ZodLiteral<true>>;
    args: z.ZodDefault<z.ZodArray<z.ZodString>>;
    env: z.ZodDefault<z.ZodArray<z.ZodString>>;
    tools: z.ZodDefault<z.ZodArray<z.ZodString>>;
    readOnly: z.ZodLiteral<true>;
    mode: z.ZodDefault<z.ZodEnum<{
        declared: "declared";
        proxied: "proxied";
    }>>;
    pins: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, z.core.$strict>;
/**
 * 0.4.0 (issue #175 revision, R1): what an agent may do in one repository. `inherit` (the
 * default) keeps 0.3.0's behaviour: each client's global `agents.clients` settings. `enforce`
 * makes this the whole policy: commands not listed are denied, only these MCP servers are given
 * (the checkout's and the user's own are not loaded), only these variables and PATH directories
 * reach the agent. A client that cannot enforce a part is refused for that repository unless
 * `unenforced` acknowledges it explicitly. Nothing read from a checkout, a specification, an
 * issue or an agent widens it. These are checks inside the agent's client, not an operating-system
 * sandbox: they do not confine the network or what a permitted command reads.
 */
/**
 * 0.5.0 (issue #178): the development credentials one repository's agent is given, by name.
 * `acknowledge` is the operator's statement that the agent and everything it runs can read the
 * values (`agent-reads-values`): this is passthrough, not a broker. `source` is where values are
 * read at each launch: the dispatcher's environment (default), an operator env file (`file`,
 * read as data, outside every checkout), or the embedding host's provider. Each entry names the
 * variable the agent sees and, when it differs, the source variable it is read from.
 */
export declare const SecretsPolicySchema: z.ZodObject<{
    acknowledge: z.ZodLiteral<"agent-reads-values">;
    source: z.ZodDefault<z.ZodEnum<{
        environment: "environment";
        file: "file";
        provider: "provider";
    }>>;
    file: z.ZodOptional<z.ZodString>;
    pass: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        from: z.ZodOptional<z.ZodString>;
        required: z.ZodDefault<z.ZodBoolean>;
        phases: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            agent: "agent";
            verify: "verify";
        }>>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type SecretsPolicy = z.infer<typeof SecretsPolicySchema>;
export declare const AgentPolicySchema: z.ZodObject<{
    mode: z.ZodDefault<z.ZodEnum<{
        enforce: "enforce";
        inherit: "inherit";
    }>>;
    commands: z.ZodDefault<z.ZodArray<z.ZodString>>;
    mcp: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        command: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        auth: z.ZodOptional<z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"none">;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"bearer">;
            secret: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"oauth">;
            tokenUrl: z.ZodString;
            clientId: z.ZodString;
            refreshSecret: z.ZodString;
            clientSecret: z.ZodOptional<z.ZodString>;
            scope: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>], "kind">>;
        allowPrivate: z.ZodOptional<z.ZodLiteral<true>>;
        args: z.ZodDefault<z.ZodArray<z.ZodString>>;
        env: z.ZodDefault<z.ZodArray<z.ZodString>>;
        tools: z.ZodDefault<z.ZodArray<z.ZodString>>;
        readOnly: z.ZodLiteral<true>;
        mode: z.ZodDefault<z.ZodEnum<{
            declared: "declared";
            proxied: "proxied";
        }>>;
        pins: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, z.core.$strict>>>;
    env: z.ZodDefault<z.ZodArray<z.ZodString>>;
    path: z.ZodDefault<z.ZodArray<z.ZodString>>;
    requires: z.ZodDefault<z.ZodArray<z.ZodString>>;
    unenforced: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        commands: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
        mcp: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
        research: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
    }, z.core.$strict>>>;
    secrets: z.ZodOptional<z.ZodObject<{
        acknowledge: z.ZodLiteral<"agent-reads-values">;
        source: z.ZodDefault<z.ZodEnum<{
            environment: "environment";
            file: "file";
            provider: "provider";
        }>>;
        file: z.ZodOptional<z.ZodString>;
        pass: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            from: z.ZodOptional<z.ZodString>;
            required: z.ZodDefault<z.ZodBoolean>;
            phases: z.ZodDefault<z.ZodArray<z.ZodEnum<{
                agent: "agent";
                verify: "verify";
            }>>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    research: z.ZodOptional<z.ZodObject<{
        webSearch: z.ZodDefault<z.ZodBoolean>;
        webFetch: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>;
    evidence: z.ZodOptional<z.ZodEnum<{
        protected: "protected";
        telemetry: "telemetry";
    }>>;
}, z.core.$strict>;
export type AgentPolicy = z.infer<typeof AgentPolicySchema>;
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
    agentPolicy: z.ZodOptional<z.ZodObject<{
        mode: z.ZodDefault<z.ZodEnum<{
            enforce: "enforce";
            inherit: "inherit";
        }>>;
        commands: z.ZodDefault<z.ZodArray<z.ZodString>>;
        mcp: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            command: z.ZodOptional<z.ZodString>;
            url: z.ZodOptional<z.ZodString>;
            auth: z.ZodOptional<z.ZodDiscriminatedUnion<[z.ZodObject<{
                kind: z.ZodLiteral<"none">;
            }, z.core.$strict>, z.ZodObject<{
                kind: z.ZodLiteral<"bearer">;
                secret: z.ZodString;
            }, z.core.$strict>, z.ZodObject<{
                kind: z.ZodLiteral<"oauth">;
                tokenUrl: z.ZodString;
                clientId: z.ZodString;
                refreshSecret: z.ZodString;
                clientSecret: z.ZodOptional<z.ZodString>;
                scope: z.ZodOptional<z.ZodString>;
            }, z.core.$strict>], "kind">>;
            allowPrivate: z.ZodOptional<z.ZodLiteral<true>>;
            args: z.ZodDefault<z.ZodArray<z.ZodString>>;
            env: z.ZodDefault<z.ZodArray<z.ZodString>>;
            tools: z.ZodDefault<z.ZodArray<z.ZodString>>;
            readOnly: z.ZodLiteral<true>;
            mode: z.ZodDefault<z.ZodEnum<{
                declared: "declared";
                proxied: "proxied";
            }>>;
            pins: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        }, z.core.$strict>>>;
        env: z.ZodDefault<z.ZodArray<z.ZodString>>;
        path: z.ZodDefault<z.ZodArray<z.ZodString>>;
        requires: z.ZodDefault<z.ZodArray<z.ZodString>>;
        unenforced: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            commands: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
            mcp: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
            research: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
        }, z.core.$strict>>>;
        secrets: z.ZodOptional<z.ZodObject<{
            acknowledge: z.ZodLiteral<"agent-reads-values">;
            source: z.ZodDefault<z.ZodEnum<{
                environment: "environment";
                file: "file";
                provider: "provider";
            }>>;
            file: z.ZodOptional<z.ZodString>;
            pass: z.ZodArray<z.ZodObject<{
                name: z.ZodString;
                from: z.ZodOptional<z.ZodString>;
                required: z.ZodDefault<z.ZodBoolean>;
                phases: z.ZodDefault<z.ZodArray<z.ZodEnum<{
                    agent: "agent";
                    verify: "verify";
                }>>>;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
        research: z.ZodOptional<z.ZodObject<{
            webSearch: z.ZodDefault<z.ZodBoolean>;
            webFetch: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        evidence: z.ZodOptional<z.ZodEnum<{
            protected: "protected";
            telemetry: "telemetry";
        }>>;
    }, z.core.$strict>>;
    tdd: z.ZodOptional<z.ZodEnum<{
        enforce: "enforce";
        observe: "observe";
    }>>;
    followUp: z.ZodOptional<z.ZodObject<{
        ci: z.ZodDefault<z.ZodEnum<{
            correct: "correct";
            observe: "observe";
            off: "off";
        }>>;
        reviews: z.ZodDefault<z.ZodEnum<{
            authorized: "authorized";
            manual: "manual";
        }>>;
        requiredChecks: z.ZodOptional<z.ZodArray<z.ZodString>>;
        watchHours: z.ZodDefault<z.ZodNumber>;
        rounds: z.ZodDefault<z.ZodNumber>;
        hours: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    toolEvidence: z.ZodOptional<z.ZodObject<{
        report: z.ZodDefault<z.ZodEnum<{
            private: "private";
            summary: "summary";
        }>>;
    }, z.core.$strict>>;
    signers: z.ZodOptional<z.ZodObject<{
        keys: z.ZodArray<z.ZodObject<{
            keyId: z.ZodString;
            publicKeyPem: z.ZodString;
        }, z.core.$strict>>;
        lifecycleKeys: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>;
    publishers: import("zod").ZodOptional<import("zod").ZodObject<{
        mode: import("zod").ZodDefault<import("zod").ZodEnum<{
            disabled: "disabled";
            enforce: "enforce";
            observe: "observe";
        }>>;
        accountIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
        appIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
        logins: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
        appSlugs: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
        allowLogins: import("zod").ZodDefault<import("zod").ZodBoolean>;
        revokedAccountIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
        revokedAppIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
        revokedLogins: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
    }, import("zod/v4/core").$strict>>;
    cleanup: z.ZodOptional<z.ZodObject<{
        mode: z.ZodDefault<z.ZodEnum<{
            execute: "execute";
            manual: "manual";
            plan: "plan";
        }>>;
        remoteBranch: z.ZodDefault<z.ZodBoolean>;
        primary: z.ZodDefault<z.ZodBoolean>;
        watchDays: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type RepositoryEntry = z.infer<typeof RepositoryEntrySchema>;
export declare const AgentEntrySchema: z.ZodObject<{
    executable: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodString>;
    models: z.ZodOptional<z.ZodArray<z.ZodString>>;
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
        agentPolicy: z.ZodOptional<z.ZodObject<{
            mode: z.ZodDefault<z.ZodEnum<{
                enforce: "enforce";
                inherit: "inherit";
            }>>;
            commands: z.ZodDefault<z.ZodArray<z.ZodString>>;
            mcp: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
                command: z.ZodOptional<z.ZodString>;
                url: z.ZodOptional<z.ZodString>;
                auth: z.ZodOptional<z.ZodDiscriminatedUnion<[z.ZodObject<{
                    kind: z.ZodLiteral<"none">;
                }, z.core.$strict>, z.ZodObject<{
                    kind: z.ZodLiteral<"bearer">;
                    secret: z.ZodString;
                }, z.core.$strict>, z.ZodObject<{
                    kind: z.ZodLiteral<"oauth">;
                    tokenUrl: z.ZodString;
                    clientId: z.ZodString;
                    refreshSecret: z.ZodString;
                    clientSecret: z.ZodOptional<z.ZodString>;
                    scope: z.ZodOptional<z.ZodString>;
                }, z.core.$strict>], "kind">>;
                allowPrivate: z.ZodOptional<z.ZodLiteral<true>>;
                args: z.ZodDefault<z.ZodArray<z.ZodString>>;
                env: z.ZodDefault<z.ZodArray<z.ZodString>>;
                tools: z.ZodDefault<z.ZodArray<z.ZodString>>;
                readOnly: z.ZodLiteral<true>;
                mode: z.ZodDefault<z.ZodEnum<{
                    declared: "declared";
                    proxied: "proxied";
                }>>;
                pins: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
            }, z.core.$strict>>>;
            env: z.ZodDefault<z.ZodArray<z.ZodString>>;
            path: z.ZodDefault<z.ZodArray<z.ZodString>>;
            requires: z.ZodDefault<z.ZodArray<z.ZodString>>;
            unenforced: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
                commands: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
                mcp: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
                research: z.ZodOptional<z.ZodLiteral<"acknowledged">>;
            }, z.core.$strict>>>;
            secrets: z.ZodOptional<z.ZodObject<{
                acknowledge: z.ZodLiteral<"agent-reads-values">;
                source: z.ZodDefault<z.ZodEnum<{
                    environment: "environment";
                    file: "file";
                    provider: "provider";
                }>>;
                file: z.ZodOptional<z.ZodString>;
                pass: z.ZodArray<z.ZodObject<{
                    name: z.ZodString;
                    from: z.ZodOptional<z.ZodString>;
                    required: z.ZodDefault<z.ZodBoolean>;
                    phases: z.ZodDefault<z.ZodArray<z.ZodEnum<{
                        agent: "agent";
                        verify: "verify";
                    }>>>;
                }, z.core.$strict>>;
            }, z.core.$strict>>;
            research: z.ZodOptional<z.ZodObject<{
                webSearch: z.ZodDefault<z.ZodBoolean>;
                webFetch: z.ZodDefault<z.ZodBoolean>;
            }, z.core.$strict>>;
            evidence: z.ZodOptional<z.ZodEnum<{
                protected: "protected";
                telemetry: "telemetry";
            }>>;
        }, z.core.$strict>>;
        tdd: z.ZodOptional<z.ZodEnum<{
            enforce: "enforce";
            observe: "observe";
        }>>;
        followUp: z.ZodOptional<z.ZodObject<{
            ci: z.ZodDefault<z.ZodEnum<{
                correct: "correct";
                observe: "observe";
                off: "off";
            }>>;
            reviews: z.ZodDefault<z.ZodEnum<{
                authorized: "authorized";
                manual: "manual";
            }>>;
            requiredChecks: z.ZodOptional<z.ZodArray<z.ZodString>>;
            watchHours: z.ZodDefault<z.ZodNumber>;
            rounds: z.ZodDefault<z.ZodNumber>;
            hours: z.ZodDefault<z.ZodNumber>;
        }, z.core.$strict>>;
        toolEvidence: z.ZodOptional<z.ZodObject<{
            report: z.ZodDefault<z.ZodEnum<{
                private: "private";
                summary: "summary";
            }>>;
        }, z.core.$strict>>;
        signers: z.ZodOptional<z.ZodObject<{
            keys: z.ZodArray<z.ZodObject<{
                keyId: z.ZodString;
                publicKeyPem: z.ZodString;
            }, z.core.$strict>>;
            lifecycleKeys: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        publishers: import("zod").ZodOptional<import("zod").ZodObject<{
            mode: import("zod").ZodDefault<import("zod").ZodEnum<{
                disabled: "disabled";
                enforce: "enforce";
                observe: "observe";
            }>>;
            accountIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
            appIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
            logins: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
            appSlugs: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
            allowLogins: import("zod").ZodDefault<import("zod").ZodBoolean>;
            revokedAccountIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
            revokedAppIds: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodNumber>>;
            revokedLogins: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>;
        }, import("zod/v4/core").$strict>>;
        cleanup: z.ZodOptional<z.ZodObject<{
            mode: z.ZodDefault<z.ZodEnum<{
                execute: "execute";
                manual: "manual";
                plan: "plan";
            }>>;
            remoteBranch: z.ZodDefault<z.ZodBoolean>;
            primary: z.ZodDefault<z.ZodBoolean>;
            watchDays: z.ZodDefault<z.ZodNumber>;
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
        answerKeyFile: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    agents: z.ZodDefault<z.ZodObject<{
        default: z.ZodDefault<z.ZodString>;
        allowed: z.ZodDefault<z.ZodArray<z.ZodString>>;
        clients: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            executable: z.ZodOptional<z.ZodString>;
            model: z.ZodOptional<z.ZodString>;
            models: z.ZodOptional<z.ZodArray<z.ZodString>>;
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
            lifecycle: z.ZodOptional<z.ZodBoolean>;
            lifecycleRefusals: z.ZodOptional<z.ZodBoolean>;
            interventionDetail: z.ZodOptional<z.ZodObject<{
                recipientKeyId: z.ZodString;
                recipientPublicKeyPem: z.ZodString;
                signingKeyFile: z.ZodOptional<z.ZodString>;
            }, z.core.$strict>>;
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
