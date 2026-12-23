import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { keyIdFor, PublisherPolicySchema } from "@comforge/core";
import { z } from "zod";
import { AdapterDefinitionSchema, BUILT_IN_AGENT_IDS } from "./agents/declared.ts";
import { WebhookTargetSchema } from "./events.ts";
import { FollowUpConfigSchema } from "./followUp.ts";
import { AgentId, GitHubId, RepositoryName, SCHEMAS, SECRET_ENV } from "./model.ts";
import {
  MAX_SECRETS,
  SECRET_PHASES,
  SECRETS_ACKNOWLEDGEMENT,
  secretNameProblem,
} from "./secrets.ts";

/**
 * The dispatcher's configuration: a local file on the machine that runs it, owned by the person
 * who runs it and writable by nobody else. Never committed: it names local paths and local
 * agents, and holds no secret (agents keep their own sign-in; trusted keys come from each
 * repository's committed configuration, never from here).
 *
 * Opt-in: `enabled` is false unless set. Unknown keys are refused, not ignored. Every limit has
 * a safe default and a hard ceiling.
 */

const AbsolutePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => path.isAbsolute(p) && !p.includes("\0"), "an absolute path");
const EnvName = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, "an environment variable name");
/** A model alias or id: letters, digits, dots, dashes; never a flag. */
const ModelName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/, "a model name");
/** A Claude Code permission rule such as `Edit` or `Bash(bun test *)`. */
const ToolRule = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}(?:\([^\n()]{1,200}\))?$/, "a tool permission rule");

export { SECRET_ENV };

/**
 * A command an agent may run, as words (`bun test`, `sh check.sh`): the first word is the program,
 * then at most seven fixed arguments, matched as a prefix. No shell syntax: no pipes, redirects,
 * substitutions, globs or quotes, so an allowed prefix cannot smuggle another command.
 */
export const CommandRule = z
  .string()
  .max(200)
  .regex(
    /^[A-Za-z0-9_./-]+(?: [A-Za-z0-9_./:=@,+-]+){0,7}$/,
    "a command as plain words (no shell syntax)",
  );

/**
 * A read-only MCP server the dispatcher gives an agent in a repository's policy: launched by the
 * agent's client from this exact program and arguments (`{checkout}` is the governed checkout),
 * never from the checkout's own MCP configuration. `readOnly` is the operator's declaration, which
 * the dispatcher cannot verify: declare only a server whose tools only read (for example
 * `comforge-mcp --profile read-only`).
 */
const SecretName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, "a variable name");
/**
 * 0.8.0 (issue #206 R5): how the dispatcher's broker authenticates to a remote server. Secrets
 * are named, never written here: their values come from the dispatcher's environment (or the
 * desktop application's credential store) and reach only the server's origin.
 */
export const RemoteAuthSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.literal("bearer"), secret: SecretName }).strict(),
  z
    .object({
      kind: z.literal("oauth"),
      tokenUrl: z.string().url().max(2048),
      clientId: z.string().min(1).max(256),
      refreshSecret: SecretName,
      clientSecret: SecretName.optional(),
      scope: z.string().max(512).optional(),
    })
    .strict(),
]);

export const McpServerSchema = z
  .object({
    /** A local server: the program the broker starts (stdio). */
    command: AbsolutePath.optional(),
    /**
     * 0.8.0 (issue #206 R5): a remote server over Streamable HTTP, reached by the dispatcher's
     * broker only (always `proxied`). HTTPS; no redirect is followed.
     */
    url: z
      .string()
      .url()
      .max(2048)
      .refine((u) => !/^[a-z]+:\/\/[^/]*@/i.test(u), "no credentials in a URL")
      .optional(),
    auth: RemoteAuthSchema.optional(),
    /** Remote only: the owner allows a private or loopback destination (a local test server). */
    allowPrivate: z.literal(true).optional(),
    args: z
      .array(
        z
          .string()
          .max(500)
          .refine((a) => !a.includes("\0"), "an argument"),
      )
      .max(32)
      .default([]),
    /** Variable names passed to the server from the dispatcher's environment; secrets refused. */
    env: z
      .array(EnvName)
      .max(16)
      .default([])
      .refine((names) => names.every((n) => !SECRET_ENV.test(n)), "a secret-looking variable"),
    /** Tools the agent may call without a prompt; empty: every tool the server offers. */
    tools: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
      .max(64)
      .default([]),
    readOnly: z.literal(true),
    /**
     * Revision 2 (R8). `proxied` (the default): started behind the dispatcher's own MCP proxy,
     * which admits only `tools` from the server's inventory (never a tool it marks destructive,
     * nor one whose input schema differs from its pin) and refuses every other call before it
     * reaches the server. `declared`: started as is; `readOnly` and `tools` are then only the
     * operator's word (shown as declared-unverified), so choose it knowingly.
     */
    mode: z.enum(["proxied", "declared"]).default("proxied"),
    /** Proxied: tool name → SHA-256 of its input schema (canonical JSON); a change is refused. */
    pins: z
      .record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), z.string().regex(/^[0-9a-f]{64}$/))
      .optional(),
  })
  .strict()
  .refine((s) => s.mode !== "proxied" || s.tools.length > 0, {
    message: "a proxied MCP server names the tools it may call (tools)",
  })
  .refine((s) => (s.command === undefined) !== (s.url === undefined), {
    message: "an MCP server is a command or a url, exactly one",
  })
  .refine(
    (s) =>
      s.url === undefined || (s.mode === "proxied" && s.args.length === 0 && s.env.length === 0),
    {
      message: "a remote MCP server is reached through the broker only (proxied, no args or env)",
    },
  )
  .refine((s) => s.url !== undefined || (s.auth === undefined && s.allowPrivate === undefined), {
    message: "auth and allowPrivate apply to a remote server",
  });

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
export const SecretsPolicySchema = z
  .object({
    acknowledge: z.literal(SECRETS_ACKNOWLEDGEMENT),
    source: z.enum(["environment", "file", "provider"]).default("environment"),
    file: AbsolutePath.optional(),
    pass: z
      .array(
        z
          .object({
            name: z.string().max(64),
            from: z.string().max(64).optional(),
            required: z.boolean().default(true),
            /**
             * 0.5.0 (issue #178 revision): where it may be used. `agent` (the default) is the
             * agent's process; `verify` is the dispatcher's independent verification of its work.
             */
            phases: z
              .array(z.enum(SECRET_PHASES))
              .min(1)
              .max(2)
              .default(["agent"])
              .refine((p) => new Set(p).size === p.length, "a phase is listed twice"),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_SECRETS),
  })
  .strict()
  .superRefine((s, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if ((s.source === "file") !== (s.file !== undefined))
      issue("a file source, and only a file source, names its file (an absolute path)");
    const names = new Set<string>();
    const froms = new Set<string>();
    for (const p of s.pass) {
      const from = p.from ?? p.name;
      const n = secretNameProblem(p.name, "name");
      if (n) issue(`secrets: ${p.name} cannot be passed: ${n}`);
      const f = from === p.name ? null : secretNameProblem(from, "from");
      if (f) issue(`secrets: ${from} cannot be a source: ${f}`);
      if (names.has(p.name)) issue(`secrets: ${p.name} is listed twice`);
      if (froms.has(from)) issue(`secrets: ${from} is the source of two names`);
      names.add(p.name);
      froms.add(from);
    }
  });
export type SecretsPolicy = z.infer<typeof SecretsPolicySchema>;

export const AgentPolicySchema = z
  .object({
    mode: z.enum(["inherit", "enforce"]).default("inherit"),
    commands: z.array(CommandRule).max(32).default([]),
    mcp: z
      .record(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), McpServerSchema)
      .default({})
      .refine((m) => Object.keys(m).length <= 8, "at most 8 MCP servers"),
    env: z
      .array(EnvName)
      .max(32)
      .default([])
      .refine((names) => names.every((n) => !SECRET_ENV.test(n)), "a secret-looking variable"),
    path: z.array(AbsolutePath).max(16).default([]),
    /**
     * Programs the agent's work needs on its PATH (`bun`, `node`), checked before a launch in
     * either mode, for what the preflight cannot see (a hook script that calls them).
     */
    requires: z
      .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/, "a program name"))
      .max(16)
      .default([]),
    /**
     * Per client, what the operator accepts it cannot enforce: `commands` (it runs any command
     * its own sandbox allows) or `mcp` (its own MCP configuration applies; the policy's servers
     * are not given to it). Absent: such a client is refused (`policy-unenforceable`).
     */
    unenforced: z
      .record(
        AgentId,
        z
          .object({
            commands: z.literal("acknowledged").optional(),
            mcp: z.literal("acknowledged").optional(),
            /** 0.7.0 (issue #198): its own research tools apply; the policy's choice does not. */
            research: z.literal("acknowledged").optional(),
          })
          .strict(),
      )
      .default({}),
    /** 0.5.0 (issue #178): named development credentials for this repository's agent. */
    secrets: SecretsPolicySchema.optional(),
    /**
     * 0.7.0 (issue #198): the client's own research tools under `enforce`. `webSearch` is its web
     * search tool, `webFetch` its tool that reads a URL. Absent: not part of the policy (Claude
     * Code's enforced allowlist omits both, as before). A tool permission, not a network boundary:
     * an allowed command or MCP server can still reach the network.
     */
    research: z
      .object({
        webSearch: z.boolean().default(false),
        webFetch: z.boolean().default(false),
      })
      .strict()
      .optional(),
    /**
     * 0.8.0 (issue #206 R5): what the record of the agent's MCP tool calls must be worth.
     * `protected` refuses a launch unless the agent runs under another OS identity than the
     * dispatcher (`isolation.deployment` `dedicated-user` or `container`), where the dispatcher's
     * broker keeps the record out of its reach. Absent or `telemetry`: any deployment, with a
     * same-user record labelled as not tamper-resistant.
     */
    evidence: z.enum(["telemetry", "protected"]).optional(),
  })
  .strict();
export type AgentPolicy = z.infer<typeof AgentPolicySchema>;

/** An Ed25519 public key the owner pinned, by its Comforge key id. */
export const PinnedKeySchema = z
  .object({
    keyId: z.string().regex(/^[0-9a-f]{16}$/, "a 16-hex key id"),
    publicKeyPem: z
      .string()
      .min(40)
      .max(1024)
      .refine((p) => p.includes("-----BEGIN PUBLIC KEY-----"), "a PEM public key"),
  })
  .strict()
  .superRefine((k, ctx) => {
    let id: string | null = null;
    try {
      id = keyIdFor(k.publicKeyPem);
    } catch {
      id = null;
    }
    if (id !== k.keyId)
      ctx.addIssue({
        code: "custom",
        message:
          id === null
            ? "publicKeyPem is not a PEM Ed25519 public key (a JSON string keeps its line breaks as \\n)"
            : `keyId is not the id of publicKeyPem: its id is ${id}`,
      });
  });

/**
 * 0.3.0: the keys whose signed dispatch authorizations and commands this machine accepts for one
 * repository, pinned by the dispatcher's owner here (never read from the repository, an issue or
 * a host). Absent: the repository's owner-grant lifecycle keys, as before 0.3.0 (none in
 * operator mode). `lifecycleKeys` also accepts those, only when said.
 */
export const SignersSchema = z
  .object({
    keys: z.array(PinnedKeySchema).min(1).max(8),
    lifecycleKeys: z.boolean().default(false),
  })
  .strict()
  .superRefine((s, ctx) => {
    const ids = s.keys.map((k) => k.keyId);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", message: "a key id is pinned twice" });
  });

/**
 * The trusted local repository map: a source names repositories by these keys, and every identity
 * (GitHub repository and its numeric id, the primary checkout) comes from here, never from an
 * event, an enqueue request or an issue.
 */
export const RepositoryEntrySchema = z
  .object({
    repository: RepositoryName,
    repositoryId: GitHubId,
    /** The primary checkout the lifecycle runs from (never the agent's working directory). */
    checkout: AbsolutePath,
    /** Base branches whose specifications and pull requests are eligible; empty = the configured base. */
    baseBranches: z.array(z.string().min(1).max(255)).max(16).default([]),
    priority: z.number().int().min(-100).max(100).default(0),
    /** Whether open pull requests with a trusted revision review are discovered. */
    revisions: z.boolean().default(true),
    /** This repository's agent, when not `agents.default`. */
    agent: AgentId.optional(),
    /** 0.4.0 (issue #175 revision): this repository's agent policy (absent: `inherit`). */
    agentPolicy: AgentPolicySchema.optional(),
    /**
     * 0.7.0 (issue #198): the test-first mode every job this dispatcher starts here asks for
     * (`start --tdd`). It can only raise the repository's committed `workflow.tdd.mode`, never
     * lower it, and a revision keeps its initiative's mode. Absent: the committed mode alone.
     */
    tdd: z.enum(["observe", "enforce"]).optional(),
    /**
     * 0.7.0 (issue #198, second revision): what may follow a delivery here: checks observed or
     * corrected, trusted reviews run, each only within an owner's follow-up budget. Absent:
     * nothing follows a delivery (checks are read only as `recovery.ciWatchHours` says).
     */
    followUp: FollowUpConfigSchema.optional(),
    /**
     * 0.8.0 (issue #206 R5): whether a delivered job's completion report carries one redacted
     * line of its MCP tool use (`summary`), or nothing (`private`, the default). The job record
     * keeps the full evidence either way.
     */
    toolEvidence: z
      .object({ report: z.enum(["private", "summary"]).default("private") })
      .strict()
      .optional(),
    /** 0.3.0: pinned signing keys for this repository's dispatch authorizations and commands. */
    signers: SignersSchema.optional(),
    /**
     * 0.4.0: which publishers this machine accepts a published specification from. Absent: the
     * dispatcher weighs no publisher and reports every specification's provenance as
     * `unverified`, exactly as before 0.4.0 — a specification digest alone, which anyone who can
     * open an issue in the repository can make match their own text. Pin at least one immutable
     * account or app id and set `mode: "enforce"` to refuse anyone else; `mode: "observe"` records
     * the same verdict and refuses nothing, which is the migration step for a repository whose
     * specifications predate pinning.
     *
     * Pinned here, by the person who runs the dispatcher, and nowhere else: nothing read from a
     * repository, a task branch, an issue, a comment, an artifact or an agent can add a publisher.
     */
    publishers: PublisherPolicySchema.optional(),
    /**
     * 0.4.0 (issue #175): what the dispatcher does after the owner merges a pull request it
     * delivered. Absent: it does not look. `manual` observes the merge and waits; `plan` also
     * records the lifecycle's exact cleanup steps; `execute` runs the lifecycle's own `cleanup`
     * (its checks and its authorization, never a second deletion path). Whatever the mode, only
     * the dispatcher's own checkout and local branch are removed unless `remoteBranch` (the
     * remote branch, which the lifecycle also gates) or `primary` (fast-forwarding the primary
     * checkout and the repository's configured `after` commands) is set. A merge is never made.
     */
    cleanup: z
      .object({
        mode: z.enum(["manual", "plan", "execute"]).default("manual"),
        remoteBranch: z.boolean().default(false),
        primary: z.boolean().default(false),
        /** How long after delivery a pull request is watched for its merge. */
        watchDays: z.number().int().min(1).max(90).default(14),
      })
      .strict()
      .optional(),
  })
  .strict();
export type RepositoryEntry = z.infer<typeof RepositoryEntrySchema>;

export const AgentEntrySchema = z
  .object({
    /** Absolute path of the client executable; resolved on PATH (and reported by `doctor`) when absent. */
    executable: AbsolutePath.optional(),
    model: ModelName.optional(),
    /**
     * 0.9.0 (issue #216, R2): the models a launch may choose from. Absent, a configured `model` is
     * pinned (nothing else can be chosen) and without one any name the client takes is accepted.
     */
    models: z.array(ModelName).min(1).max(32).optional(),
    /** Claude Code: the tools allowed without a prompt (anything else is denied, never asked). */
    allowedTools: z.array(ToolRule).max(64).optional(),
    /** Sign-in methods accepted; the default accepts only the client's own subscription sign-in. */
    acceptedAuthMethods: z
      .array(z.string().regex(/^[a-z0-9._-]{1,40}$/))
      .max(8)
      .optional(),
    /** A client whose sign-in cannot be inspected (OpenCode, any declared adapter): accept it explicitly. */
    acceptUnverifiedAuth: z.boolean().default(false),
    /** Extra directories for the agent's PATH (bun, node, git), absolute. */
    path: z.array(AbsolutePath).max(16).default([]),
    /** Further variable names passed through; secret-looking names are refused. */
    passEnv: z
      .array(EnvName)
      .max(32)
      .default([])
      .refine((names) => names.every((n) => !SECRET_ENV.test(n)), "a secret-looking variable"),
    /** Settings of an adapter the embedding program registered; that adapter validates them. */
    options: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/), z.unknown()).optional(),
    maxOutputBytes: z
      .number()
      .int()
      .min(4096)
      .max(16 * 1024 * 1024)
      .default(1024 * 1024),
  })
  .strict();
export type AgentEntry = z.infer<typeof AgentEntrySchema>;

export const SourceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("github-poll"),
      /** Keys of `repositories`. */
      repositories: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/))
        .min(1)
        .max(64),
      pollIntervalSeconds: z.number().int().min(60).max(86_400).default(300),
      /**
       * `preview`: the first scan of a repository records nothing and only sets its cursor, so a
       * backlog that predates enablement is never queued by discovery (an owner can still
       * `authorize` one item explicitly). `record`: the first scan queues what it finds.
       */
      bootstrap: z.enum(["preview", "record"]).default("preview"),
    })
    .strict(),
]);
export type SourceConfig = z.infer<typeof SourceSchema>;

export const LimitsSchema = z
  .object({
    globalConcurrent: z.number().int().min(1).max(8).default(1),
    perRepositoryConcurrent: z.number().int().min(1).max(4).default(1),
    maxQueued: z.number().int().min(1).max(1000).default(50),
    attemptTimeoutSeconds: z.number().int().min(60).max(43_200).default(7200),
    /** Agent launches per job, across explicit retries (an authorization may allow fewer). */
    maxAttempts: z.number().int().min(1).max(5).default(2),
    leaseSeconds: z.number().int().min(60).max(86_400).default(900),
    /** A queued job not started within this many hours is blocked (`deadline-passed`). */
    deadlineHours: z
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .default(72),
    /** Upper bound on GitHub pages read per repository and scan. */
    maxPages: z.number().int().min(1).max(50).default(10),
  })
  .strict();

/**
 * Bounded automatic recovery. Off unless enabled: without it a failed, blocked or uncertain job
 * waits for the owner's `retry` or `recover`, exactly as before. With it the dispatcher repairs
 * what it can observe completely, inside the job's own authorization and attempt limit, and
 * stops at every budget here. Nothing in it widens what an authorization allows.
 */
export const RecoverySchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Automatic recoveries per job, of every kind (launches, verifications, deliveries, reads). */
    maxAutomatic: z.number().int().min(1).max(10).default(3),
    /** Backoff: `baseSeconds * 2^(n-1)`, at most `capSeconds`, spread by `±jitter`. */
    baseSeconds: z.number().int().min(5).max(3600).default(60),
    capSeconds: z.number().int().min(60).max(21_600).default(1800),
    jitter: z.number().min(0).max(0.5).default(0.2),
    /** Automatic recovery of a job stops this many hours after its first failure. */
    giveUpAfterHours: z.number().int().min(1).max(168).default(12),
    /** How long an agent whose provider refused (usage limit, sign-in, outage) is left alone. */
    providerCooldownSeconds: z.number().int().min(60).max(86_400).default(1800),
    /**
     * Whether a job may continue on another agent when its own is unavailable. Only ever an
     * agent the job's authorization names and `agents.allowed` lists; false = wait for the same.
     */
    switchAgents: z.boolean().default(false),
    /** Launches of one job on one agent, when agents may be switched. */
    maxLaunchesPerAgent: z.number().int().min(1).max(3).default(2),
    /**
     * A write whose answer was lost and of which two complete searches, a backoff apart, found
     * no copy is given up (the lifecycle's `recover --abandon`, which itself refuses anything
     * else), so the delivery can be resumed. False: such a job stays uncertain for the owner.
     */
    abandonUnfoundWrites: z.boolean().default(false),
    /** Watch a delivered pull request's checks for this many hours (0 = do not). Read-only. */
    ciWatchHours: z.number().int().min(0).max(72).default(0),
    ciPollSeconds: z.number().int().min(60).max(3600).default(300),
  })
  .strict()
  .refine((r) => r.capSeconds >= r.baseSeconds, "capSeconds is at least baseSeconds");
export type RecoveryConfig = z.infer<typeof RecoverySchema>;

/**
 * Where the dispatcher runs. An agent with a shell runs as the dispatcher's own operating-system
 * user and can read what that user can: the hooks are a check, never a sandbox. `attended` (the
 * default) is a person at the machine starting each run; the unattended loop (`dispatch watch`)
 * is refused unless a deployment that bounds that exposure is declared here and its checks pass.
 */
export const IsolationSchema = z
  .object({ deployment: z.enum(["attended", "dedicated-user", "container"]).default("attended") })
  .strict();

export const DispatchConfigSchema = z
  .object({
    schema: z.literal(SCHEMAS.config),
    enabled: z.boolean().default(false),
    /** Where the job ledger lives; default under the user's state directory. */
    stateDirectory: AbsolutePath.optional(),
    sources: z.array(SourceSchema).max(8).default([]),
    repositories: z
      .record(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/), RepositoryEntrySchema)
      .default({}),
    authorization: z
      .object({
        /** v1 has one mode: an owner decision, verified, bound to the exact identity. */
        mode: z.literal("verified-owner").default("verified-owner"),
        requireExactIdentity: z.literal(true).default(true),
        /** `dispatch authorize` on this machine (policy, like the lifecycle's operator mode). */
        local: z.boolean().default(true),
        /** Owner-signed authorizations, verified against each repository's committed keys. */
        signed: z.boolean().default(true),
        /** Look for signed authorizations in specification issue comments (unattended approval). */
        issueComments: z.boolean().default(false),
        /** Authorization ids refused from now on (revocation only narrows). */
        revoked: z.array(z.string().uuid()).max(1000).default([]),
        /**
         * 0.3.0: owner-signed commands (cancel, revoke, retry) read from specification issue
         * comments. Off unless set; needs `signed` and `issueComments`.
         */
        commands: z.boolean().default(false),
        /** 0.3.0: key ids refused from now on, wherever they come from (a rotated or lost key). */
        revokedKeys: z
          .array(z.string().regex(/^[0-9a-f]{16}$/))
          .max(100)
          .default([]),
        /**
         * Revision 2 (R7): this dispatcher's X25519 private key (PKCS#8 PEM), for answers a host
         * sealed to it. A regular file you own that nobody else can read; `doctor` shows its
         * public key and id for hosts to pin. Absent: sealed answers are refused.
         */
        answerKeyFile: AbsolutePath.optional(),
      })
      .strict()
      .default({
        mode: "verified-owner",
        requireExactIdentity: true,
        local: true,
        signed: true,
        issueComments: false,
        revoked: [],
        commands: false,
        revokedKeys: [],
      }),
    agents: z
      .object({
        default: AgentId.default("claude-code"),
        allowed: z.array(AgentId).min(1).max(8).default(["claude-code"]),
        clients: z.record(AgentId, AgentEntrySchema).default({}),
        /**
         * Third-party clients, declared here (never in a repository): a validated launch
         * contract, not code. One is used only when `allowed` lists it, `clients` names its
         * executable by absolute path and accepts its unverifiable sign-in.
         */
        adapters: z.record(AgentId, AdapterDefinitionSchema).default({}),
      })
      .strict()
      .default({ default: "claude-code", allowed: ["claude-code"], clients: {}, adapters: {} }),
    limits: LimitsSchema.default(LimitsSchema.parse({})),
    delivery: z
      .object({
        /** Pull requests are opened as drafts unless an authorization and this both allow ready. */
        draft: z.boolean().default(true),
        /** Never true: the dispatcher never merges. Present so the intent is explicit. */
        autoMerge: z.literal(false).default(false),
      })
      .strict()
      .default({ draft: true, autoMerge: false }),
    events: z
      .object({
        /** `local-jsonl`: also append each event as a JSON line to `path` (metadata only). */
        mode: z.enum(["none", "local-jsonl"]).default("none"),
        path: AbsolutePath.optional(),
        /** Never true: prompts, output and host paths never enter an event. */
        includePrompts: z.literal(false).default(false),
        /** Signed CloudEvents webhooks, delivered at least once from the journal (see events.ts). */
        webhooks: z.array(WebhookTargetSchema).max(8).default([]),
        /** `status` calls the dispatcher stale when its last cycle is older than this. */
        staleAfterSeconds: z.number().int().min(60).max(86_400).default(900),
      })
      .strict()
      .default({ mode: "none", includePrompts: false, webhooks: [], staleAfterSeconds: 900 }),
    retention: z
      .object({ days: z.number().int().min(1).max(3650).default(30) })
      .strict()
      .default({ days: 30 }),
    recovery: RecoverySchema.default(RecoverySchema.parse({})),
    isolation: IsolationSchema.default({ deployment: "attended" }),
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const seen = new Set<string>();
    for (const [key, r] of Object.entries(c.repositories)) {
      const name = r.repository.toLowerCase();
      if (seen.has(name)) issue(`${r.repository} is listed twice`);
      seen.add(name);
      if (r.agent && !c.agents.allowed.includes(r.agent))
        issue(`repositories.${key}.agent is not in agents.allowed`);
    }
    for (const source of c.sources)
      for (const key of source.repositories)
        if (!c.repositories[key]) issue(`source repository ${key} is not in repositories`);
    if (!c.agents.allowed.includes(c.agents.default))
      issue("agents.default is not in agents.allowed");
    if (c.authorization.commands && !(c.authorization.signed && c.authorization.issueComments))
      issue("authorization.commands needs authorization.signed and authorization.issueComments");
    if (c.events.mode === "local-jsonl" && !c.events.path)
      issue("events.path is required for local-jsonl");
    const served = new Set(Object.values(c.repositories).map((r) => r.repository.toLowerCase()));
    const hookIds = new Set<string>();
    for (const t of c.events.webhooks) {
      if (hookIds.has(t.id)) issue(`events.webhooks: ${t.id} is listed twice`);
      hookIds.add(t.id);
      for (const r of t.repositories)
        if (!served.has(r.toLowerCase()))
          issue(`events.webhooks.${t.id}: ${r} is not a configured repository`);
      // The signing secret is the dispatcher's: an agent never receives it.
      for (const [id, client] of Object.entries(c.agents.clients))
        if (client.passEnv?.includes(t.secretEnv))
          issue(
            `agents.clients.${id}.passEnv would give an agent the webhook secret ${t.secretEnv}`,
          );
      for (const [key, r] of Object.entries(c.repositories))
        for (const p of r.agentPolicy?.secrets?.pass ?? [])
          if (p.name === t.secretEnv || (p.from ?? p.name) === t.secretEnv)
            issue(
              `repositories.${key}.agentPolicy.secrets would give an agent the webhook secret ${t.secretEnv}`,
            );
    }
    // A secrets file is the operator's: never inside a repository's checkout.
    for (const [key, r] of Object.entries(c.repositories)) {
      const file = r.agentPolicy?.secrets?.file;
      if (!file) continue;
      for (const other of Object.values(c.repositories)) {
        const rel = path.relative(other.checkout, file);
        if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
          issue(`repositories.${key}.agentPolicy.secrets.file lies inside a repository checkout`);
      }
    }
    for (const id of Object.keys(c.agents.adapters)) {
      if ((BUILT_IN_AGENT_IDS as readonly string[]).includes(id))
        issue(`agents.adapters.${id} would replace a built-in client`);
      if (!c.agents.allowed.includes(id)) continue;
      const client = c.agents.clients[id];
      if (!client?.executable)
        issue(
          `agents.clients.${id}.executable (an absolute path) is required for a declared adapter`,
        );
      if (!client?.acceptUnverifiedAuth)
        issue(`agents.clients.${id}.acceptUnverifiedAuth is required for a declared adapter`);
      // The program that runs is the client the definition names, not something that runs others.
      const definition = c.agents.adapters[id];
      if (
        client?.executable &&
        definition &&
        path.basename(client.executable) !== definition.command
      )
        issue(
          `agents.clients.${id}.executable must be named ${definition.command}, as its definition says`,
        );
    }
  });
export type DispatchConfig = z.infer<typeof DispatchConfigSchema>;

/** The agent a repository's work runs on. */
export const agentFor = (config: DispatchConfig, entry: RepositoryEntry): string =>
  entry.agent ?? config.agents.default;

/** The repository entry for an `owner/name`, case-insensitively; null when not allowlisted. */
export function repositoryEntry(
  config: DispatchConfig,
  repository: string,
): { key: string; entry: RepositoryEntry } | null {
  for (const [key, entry] of Object.entries(config.repositories))
    if (entry.repository.toLowerCase() === repository.toLowerCase()) return { key, entry };
  return null;
}

export class ConfigError extends Error {
  readonly code: "config-missing" | "config-invalid" | "config-unsafe";
  readonly detail: Record<string, unknown>;
  constructor(code: ConfigError["code"], message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "ConfigError";
    this.code = code;
    this.detail = detail;
  }
}

export function parseDispatchConfig(value: unknown): DispatchConfig {
  const parsed = DispatchConfigSchema.safeParse(value);
  if (!parsed.success)
    throw new ConfigError("config-invalid", "the dispatch configuration is invalid", {
      issues: parsed.error.issues
        .slice(0, 10)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    });
  return parsed.data;
}

/** Default locations, following the XDG base directories on every POSIX platform. */
export function defaultPaths(env: Readonly<Record<string, string | undefined>>): {
  config: string;
  state: string;
} {
  const home = env.HOME ?? "";
  const configHome =
    env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
      ? env.XDG_CONFIG_HOME
      : path.join(home, ".config");
  const stateHome =
    env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
      ? env.XDG_STATE_HOME
      : path.join(home, ".local", "state");
  return {
    config: path.join(configHome, "comforge", "dispatch.json"),
    state: path.join(stateHome, "comforge", "dispatch"),
  };
}

/**
 * Reads the configuration file, refusing one that another user could have written: a symbolic
 * link, a non-file, a file owned by someone else, or one writable by group or others.
 */
export function loadDispatchConfig(file: string, options: { uid?: number } = {}): DispatchConfig {
  // The directory too: one others can write lets them swap the file between check and read.
  const uid = options.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);
  try {
    const dir = lstatSync(path.dirname(file));
    if ((uid !== undefined && dir.uid !== uid && dir.uid !== 0) || (dir.mode & 0o022) !== 0)
      throw new ConfigError(
        "config-unsafe",
        "the dispatch configuration's directory is writable by others or owned by another user",
        { file },
      );
  } catch (error) {
    if (error instanceof ConfigError) throw error;
  }
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch {
    throw new ConfigError(
      "config-missing",
      `no dispatch configuration at ${file}; the dispatcher is off until one exists`,
      { file },
    );
  }
  if (stat.isSymbolicLink() || !stat.isFile())
    throw new ConfigError("config-unsafe", "the dispatch configuration is not a regular file", {
      file,
    });
  // The dispatcher's own user, or root: a root-owned file (not writable by group or others) is
  // one an agent running as the dispatcher's user cannot change, so neither are its trust roots.
  if (uid !== undefined && stat.uid !== uid && stat.uid !== 0)
    throw new ConfigError("config-unsafe", "the dispatch configuration is owned by another user", {
      file,
    });
  if ((stat.mode & 0o022) !== 0)
    throw new ConfigError(
      "config-unsafe",
      "the dispatch configuration is writable by group or others (chmod 600)",
      { file },
    );
  // Read from the descriptor that was checked again (no link followed), not by path once more.
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    throw new ConfigError(
      "config-unsafe",
      "the dispatch configuration could not be opened safely",
      {
        file,
      },
    );
  }
  let value: unknown;
  try {
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.ino !== stat.ino ||
      (uid !== undefined && opened.uid !== uid && opened.uid !== 0) ||
      (opened.mode & 0o022) !== 0
    )
      throw new ConfigError(
        "config-unsafe",
        "the dispatch configuration changed while it was read",
        {
          file,
        },
      );
    try {
      value = JSON.parse(readFileSync(fd, "utf8"));
    } catch {
      throw new ConfigError("config-invalid", "the dispatch configuration is not JSON", { file });
    }
  } finally {
    closeSync(fd);
  }
  return parseDispatchConfig(value);
}

export function stateDirectoryOf(
  config: DispatchConfig,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return config.stateDirectory ?? defaultPaths(env).state;
}
