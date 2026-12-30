/**
 * The route table: each engine method is exactly one `comforge dispatch` invocation of the pinned
 * CLI, built from validated parameters. There is no generic route: a method that is not listed
 * here cannot be reached, and no parameter is ever passed through as a flag or a path.
 */
import { z } from "zod";
import { agentId, cursor, digest, head, jobId, repositoryKey, requestId } from "./protocol.ts";

/**
 * What a route asks the host to put in a private file for the CLI to read, and the flag that
 * names it: a specification's body, or the setup plan that was reviewed. The window never names the file; the host writes it in a
 * private temporary directory and removes it afterwards, as it does a grant.
 */
export interface TextFile {
  flag: "--body-file" | "--plan";
  name: string;
  text: string;
}

export interface Argv {
  args: string[];
  grant?: unknown;
  files?: TextFile[];
}

export interface Route {
  /** `read` never writes; `control` changes the queue, a job or a file and is confirmed natively first. */
  kind: "read" | "control";
  /** `dispatch` acts on the dispatcher's own state; `repository` runs in one checkout. */
  scope: "dispatch" | "repository";
  params: z.ZodType<Record<string, unknown>>;
  /**
   * The argument vector: after `dispatch` for the dispatcher's routes, the whole command for a
   * repository's. A grant and a body are passed as files the host writes itself.
   */
  argv(params: never): Argv;
}

const none = z.strictObject({});
const flag = (on: boolean | undefined, name: string) => (on ? [name] : []);
const opt = (value: string | number | undefined, name: string) =>
  value === undefined ? [] : [name, String(value)];

function route<S extends z.ZodType<Record<string, unknown>>>(
  kind: Route["kind"],
  params: S,
  argv: (p: z.infer<S>) => { args: string[]; grant?: unknown },
): Route {
  return { kind, scope: "dispatch", params, argv: argv as Route["argv"] };
}

/**
 * A route that runs in one repository checkout. The checkout is supplied by the native shell
 * (a registered repository, or a folder the person chose in the native picker), never by the
 * window; here it is only checked to be an absolute, normalized path.
 */
const checkout = z
  .string()
  .min(2)
  .max(1024)
  .refine((p) => p.startsWith("/") && !p.split("/").includes("..") && !p.includes("\0"), {
    message: "an absolute path without parent segments",
  });
const branch = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/);
const client = z.enum(["claude-code", "codex", "opencode"]);
const mode = z.enum(["off", "observe", "enforce"]);

function repositoryRoute<S extends z.ZodType<Record<string, unknown>>>(
  kind: Route["kind"],
  params: S,
  argv: (p: z.infer<S>) => Argv,
): Route {
  return { kind, scope: "repository", params, argv: argv as Route["argv"] };
}

/** Text passed as an option's value: bounded, one line, and never read as an option itself. */
const value = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !v.startsWith("-") && !/[\0\r\n]/.test(v), {
      message: "one line of text that does not start with a dash",
    });

// ── Specifications: the published `comforge spec publish`, dry run first, never a raw issue ──
/** A ticket id as a token; the repository's own pattern is the CLI's to check. */
const ticket = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9]{0,23}-[0-9]{1,9}$/, "a ticket id such as DEMO-42");
const issueNumber = z.number().int().min(1).max(10_000_000);
const specParams = z.strictObject({
  checkout,
  ticket,
  title: value(256),
  /** The CLI's own bound is 60 000 characters; it canonicalizes and digests the text. */
  body: z.string().min(1).max(60_000),
  /** Replace the specification published on this issue (the CLI checks it is this ticket's). */
  issue: issueNumber.optional(),
});
const specArgs = (p: z.infer<typeof specParams>): Argv => ({
  args: ["spec", "publish", p.ticket, "--title", p.title, ...opt(p.issue, "--issue")],
  files: [{ flag: "--body-file", name: "specification.md", text: p.body }],
});

// ── Artifacts: the published `comforge artifacts`, files chosen in the native picker only ──
const artifactId = z.string().regex(/^art_[0-9a-f]{24}$/, "an artifact id");
/** A file the native side resolved from a handle the person picked: absolute, no parent segment. */
const pickedFile = checkout;
const purpose = z.enum(["input", "output", "evidence", "review", "reference"]);
const attachParams = z.strictObject({
  checkout,
  issue: issueNumber,
  files: z.array(pickedFile).min(1).max(10),
  purpose,
  note: value(500).optional(),
});
const attachArgs = (p: z.infer<typeof attachParams>, execute: boolean) => [
  "artifacts",
  "attach",
  "--issue",
  String(p.issue),
  "--purpose",
  p.purpose,
  ...opt(p.note, "--note"),
  ...flag(execute, "--execute"),
  // The files last: each is an absolute path the native side resolved from a picked handle.
  ...p.files,
];

const DOC_TYPES = [
  "report",
  "audit",
  "review",
  "protocol",
  "architecture",
  "planning",
  "decision",
  "knowledge",
  "security",
  "skill",
  "agent",
  "instructions",
  "guide",
  "document",
] as const;
/** A repository-relative Markdown path, as the knowledge contract defines one. */
const documentPath = z
  .string()
  .min(4)
  .max(400)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !p.startsWith("-") &&
      !p.split("/").includes("..") &&
      !/[\0\r\n]/.test(p),
    {
      message: "a repository-relative path",
    },
  );

const initParams = z.strictObject({
  checkout,
  policies: z.boolean().optional(),
  tdd: mode.optional(),
  governed: z.boolean().optional(),
  baseBranch: branch.optional(),
  offline: z.boolean().optional(),
});
const initArgs = (p: z.infer<typeof initParams>) => [
  "init",
  ...(p.policies ? ["--policies", "recommended"] : []),
  ...opt(p.tdd, "--tdd"),
  ...flag(p.governed, "--governed"),
  ...opt(p.baseBranch, "--base-branch"),
  ...flag(p.offline, "--offline"),
];
const agentParams = z.strictObject({
  checkout,
  client,
  mcp: z.boolean().optional(),
  hooks: z.boolean().optional(),
  hookMode: mode.optional(),
  tddMode: mode.optional(),
  offline: z.boolean().optional(),
});
const agentArgs = (p: z.infer<typeof agentParams>) => [
  "agent",
  "install",
  "--client",
  p.client,
  ...flag(p.mcp, "--mcp"),
  ...flag(p.hooks, "--hooks"),
  ...(p.hooks ? opt(p.hookMode, "--mode") : []),
  ...(p.hooks ? opt(p.tddMode, "--tdd-mode") : []),
  ...flag(p.offline, "--offline"),
];

// ── One reviewed setup plan (issue #241, cli 0.32.0+): the published `comforge onboarding` ──
const onboardingParams = z
  .strictObject({
    checkout,
    profile: z.enum(["assurance", "connected", "factory", "custom"]),
    capabilities: z
      .array(
        z.enum([
          "validation",
          "architecture",
          "hygiene",
          "security",
          "agent-skills",
          "mcp",
          "governed-delivery",
        ]),
      )
      .min(1)
      .max(7)
      .optional(),
    agents: z.array(client).min(1).max(3).optional(),
    baseBranch: branch.optional(),
  })
  .refine((p) => (p.profile === "custom") === (p.capabilities !== undefined), {
    message: "capabilities are for a custom setup",
  });

/** Exact `@comforge/<name>@<version>` pins only: no range, tag or other package. */
const comforgePin = z
  .string()
  .regex(/^@comforge\/[a-z][a-z0-9-]{0,40}@\d+\.\d+\.\d+$/, "an exact @comforge package pin");
const packagesParams = z.strictObject({ checkout, packages: z.array(comforgePin).min(1).max(8) });

const delivery = z.enum(["none", "draft", "ready"]);
/** A signed envelope is opaque here: the pinned engine verifies it. Only its size is bounded. */
const envelope = z.record(z.string(), z.unknown());

// ── Repository health audits (issue #216, cli 0.29.0+): the published `comforge audit` ──────
const auditPlanId = z.string().regex(/^aud-plan-[0-9a-f]{32}$/, "an audit plan id");
const auditRunId = z.string().regex(/^aud-run-[0-9a-f]{32}$/, "an audit run id");
const auditScope = z.enum([
  "documentation",
  "architecture",
  "validation",
  "security",
  "agent-readiness",
  "maintainability",
  "performance",
]);
/** A model name as the CLI takes one: never a flag, a path or a shell word. */
const modelName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,79}$/, "a model name");
const effortName = z.string().regex(/^[a-z]{2,12}$/, "an effort level");
const tokenLimit = z.number().int().min(1024).max(1_000_000);
const handoffClient = z.enum(["claude-code", "codex", "generic"]);
/** Every audit route names the key the configuration gives this checkout: the CLI checks it. */
const audited = { checkout, repositoryKey: repositoryKey.optional() };
const keyed = (p: { repositoryKey?: string | undefined }) => opt(p.repositoryKey, "--repository");
/** The model, effort and limits of one launch (issue #216, R2; cli 0.29.0+). */
const profile = {
  model: modelName.optional(),
  effort: effortName.optional(),
  maxOutputTokens: tokenLimit.optional(),
  maxThinkingTokens: tokenLimit.optional(),
};
const profileArgs = (p: {
  model?: string | undefined;
  effort?: string | undefined;
  maxOutputTokens?: number | undefined;
  maxThinkingTokens?: number | undefined;
}) => [
  ...opt(p.model, "--model"),
  ...opt(p.effort, "--effort"),
  ...opt(p.maxOutputTokens, "--max-output-tokens"),
  ...opt(p.maxThinkingTokens, "--max-thinking-tokens"),
];

export const ROUTES = {
  doctor: route(
    "read",
    z.strictObject({ offline: z.boolean().optional(), repositoryKey: repositoryKey.optional() }),
    (p) => ({
      args: ["doctor", ...flag(p.offline, "--offline"), ...opt(p.repositoryKey, "--repository")],
    }),
  ),
  policy: route(
    "read",
    z.strictObject({ repositoryKey: repositoryKey.optional(), client: agentId.optional() }),
    (p) => ({
      args: ["policy", ...opt(p.repositoryKey, "--repository"), ...opt(p.client, "--client")],
    }),
  ),
  /**
   * cli 0.28.0+ (issue #206 R1): whether each declared check can be attempted, by configuration
   * key, before any authorization. An older pinned CLI refuses it as `usage`; the window then
   * says readiness is not available with this engine, never "ready".
   */
  readiness: route(
    "read",
    z.strictObject({
      repositoryKey: repositoryKey.optional(),
      client: agentId.optional(),
      // Issue #206 R4: the owner's bounded network and browser probes, only when asked.
      probe: z.boolean().optional(),
    }),
    (p) => ({
      args: [
        "readiness",
        ...opt(p.repositoryKey, "--repository"),
        ...opt(p.client, "--client"),
        ...flag(p.probe, "--probe"),
      ],
    }),
  ),
  /** cli 0.28.0+ (issue #206 R3): a repository's capabilities as outcomes, by key. */
  capabilities: route("read", z.strictObject({ repositoryKey: repositoryKey.optional() }), (p) => ({
    args: ["capabilities", ...opt(p.repositoryKey, "--repository")],
  })),
  /**
   * cli 0.28.0+ (issue #206 R4): the MCP servers this account's agent clients are configured
   * with, as seen from one repository. Reads files; launches nothing.
   */
  mcpServers: route("read", z.strictObject({ repositoryKey }), (p) => ({
    args: ["mcp", "--repository", p.repositoryKey],
  })),
  /**
   * cli 0.28.0+ (issue #206 R4): the owner's handshake with one server (a policy server, or a
   * discovered one by client and scope). It starts a process, so it is a control: confirmed
   * natively, naming what is started.
   */
  mcpProbe: route(
    "control",
    z
      .strictObject({
        repositoryKey,
        server: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
        client: z.enum(["claude-code", "codex", "opencode"]).optional(),
        scope: z.enum(["user", "local", "project"]).optional(),
      })
      .refine(
        (p) => (p.client === undefined) === (p.scope === undefined),
        "client and scope go together",
      ),
    (p) => ({
      args: [
        "mcp-probe",
        "--repository",
        p.repositoryKey,
        "--server",
        p.server,
        ...opt(p.client, "--client"),
        ...opt(p.scope, "--scope"),
      ],
    }),
  ),
  status: route("read", none, () => ({ args: ["status"] })),
  inspect: route("read", z.strictObject({ jobId }), (p) => ({ args: ["inspect", p.jobId] })),
  events: route(
    "read",
    z.strictObject({
      since: cursor.optional(),
      limit: z.number().int().min(1).max(1000).optional(),
    }),
    (p) => ({ args: ["events", ...opt(p.since, "--since"), ...opt(p.limit, "--limit")] }),
  ),
  lifecycleEvents: route(
    "read",
    z.strictObject({
      since: cursor.optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      refusals: z.boolean().optional(),
    }),
    (p) => ({
      args: [
        "events",
        p.refusals ? "--lifecycle-refusals" : "--lifecycle",
        ...opt(p.since, "--since"),
        ...opt(p.limit, "--limit"),
      ],
    }),
  ),
  /** A preview: what a scan would queue. It records nothing (`--record` is never passed here). */
  scanPreview: route("read", none, () => ({ args: ["scan"] })),
  deliveryStatus: route("read", none, () => ({ args: ["events", "--deliver"] })),
  retryPlan: route("read", z.strictObject({ jobId }), (p) => ({ args: ["retry", p.jobId] })),
  recoverPlan: route("read", z.strictObject({ jobId }), (p) => ({ args: ["recover", p.jobId] })),
  /**
   * cli 0.28.0+ (issue #206 R2): whether a held job's work, delivered outside the dispatcher, can
   * be reconciled: the engine's evidence, or its refusal. Nothing is written.
   */
  reconcilePlan: route(
    "read",
    z.strictObject({ jobId, pullRequest: issueNumber, expectHead: head }),
    (p) => ({
      args: ["reconcile", p.jobId, "--pr", String(p.pullRequest), "--expect-head", p.expectHead],
    }),
  ),
  answerPlan: route(
    "read",
    z.strictObject({ jobId, requestId, text: z.string().min(1).max(8000) }),
    (p) => ({ args: ["answer", p.jobId, "--request-id", p.requestId, "--text", p.text] }),
  ),

  authorizeLocal: route(
    "control",
    z
      .strictObject({
        jobId,
        expectDigest: digest.optional(),
        expectHead: head.optional(),
        clients: z.array(agentId).min(1).max(8).optional(),
        delivery: delivery.optional(),
        hours: z.number().int().min(1).max(168).optional(),
        launches: z.number().int().min(1).max(3).optional(),
        replace: z.boolean().optional(),
        /** CLI 0.28.0+ (issue #206 R1): checks the owner defers to themselves, by name. */
        deferrals: z
          .array(z.string().regex(/^[a-z0-9][a-z0-9:._-]{0,63}$/))
          .min(1)
          .max(8)
          .optional(),
        ...profile,
        /** CLI 0.27.0+ (issue #198, second revision): a follow-up budget for an initial job. */
        followUp: z
          .strictObject({
            ci: z.boolean(),
            reviews: z.boolean(),
            rounds: z.number().int().min(1).max(5),
            hours: z.number().int().min(1).max(168),
            reviewers: z
              .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/))
              .max(8)
              .optional(),
          })
          .refine((f) => f.ci || f.reviews, { message: "a budget covers CI, reviews or both" })
          .optional(),
      })
      .refine((p) => (p.expectDigest === undefined) !== (p.expectHead === undefined), {
        message: "exactly one of expectDigest (an initial job) or expectHead (a revision)",
      }),
    (p) => ({
      args: [
        "authorize",
        p.jobId,
        ...opt(p.expectDigest, "--expect-digest"),
        ...opt(p.expectHead, "--expect-head"),
        ...opt(p.clients?.join(","), "--client"),
        ...opt(p.delivery, "--delivery"),
        ...opt(p.hours, "--hours"),
        ...opt(p.launches, "--launches"),
        ...flag(p.replace, "--replace"),
        ...opt(p.deferrals?.join(","), "--defer"),
        ...profileArgs(p),
        ...(p.followUp
          ? [
              "--follow-up",
              [p.followUp.ci ? "ci" : "", p.followUp.reviews ? "reviews" : ""]
                .filter(Boolean)
                .join(","),
              "--follow-up-rounds",
              String(p.followUp.rounds),
              "--follow-up-hours",
              String(p.followUp.hours),
              ...opt(p.followUp.reviewers?.join(","), "--follow-up-reviewers"),
            ]
          : []),
      ],
    }),
  ),
  authorizeSigned: route(
    "control",
    z.strictObject({ jobId: jobId.optional(), envelope, replace: z.boolean().optional() }),
    (p) => ({
      args: ["authorize", ...(p.jobId ? [p.jobId] : []), ...flag(p.replace, "--replace")],
      grant: p.envelope,
    }),
  ),
  answer: route(
    "control",
    z.strictObject({ jobId, requestId, text: z.string().min(1).max(8000) }),
    (p) => ({
      args: ["answer", p.jobId, "--request-id", p.requestId, "--text", p.text, "--execute"],
    }),
  ),
  answerSigned: route("control", z.strictObject({ jobId, envelope }), (p) => ({
    args: ["answer", p.jobId, "--execute"],
    grant: p.envelope,
  })),
  cancel: route("control", z.strictObject({ jobId }), (p) => ({ args: ["cancel", p.jobId] })),
  /** cli 0.29.0+ (issue #216, R2): what each client documents and the configuration allows. */
  launchOptions: route("read", z.strictObject({ client: agentId.optional() }), (p) => ({
    args: ["options", ...opt(p.client, "--client")],
  })),
  /** What a launch of this job may use, from its text and this dispatcher's own past launches. */
  estimate: route(
    "read",
    z.strictObject({ jobId, client: agentId.optional(), ...profile }),
    (p) => ({ args: ["estimate", p.jobId, ...opt(p.client, "--client"), ...profileArgs(p)] }),
  ),
  /** The typed facts and the text for a person's own terminal. Reads only. */
  handoff: route("read", z.strictObject({ jobId, client: handoffClient.optional() }), (p) => ({
    args: ["handoff", p.jobId, ...opt(p.client, "--client")],
  })),
  takeoverPlan: route("read", z.strictObject({ jobId }), (p) => ({ args: ["takeover", p.jobId] })),
  returnPlan: route("read", z.strictObject({ jobId }), (p) => ({ args: ["return", p.jobId] })),
  takeover: route("control", z.strictObject({ jobId, expectHead: head }), (p) => ({
    args: ["takeover", p.jobId, "--expect-head", p.expectHead, "--execute"],
  })),
  returnJob: route("control", z.strictObject({ jobId, expectHead: head }), (p) => ({
    args: ["return", p.jobId, "--expect-head", p.expectHead, "--execute"],
  })),
  /** cli 0.28.0+ (issue #206 R2): completes a held job on the lifecycle's record of its delivery. */
  reconcile: route(
    "control",
    z.strictObject({ jobId, pullRequest: issueNumber, expectHead: head }),
    (p) => ({
      args: [
        "reconcile",
        p.jobId,
        "--pr",
        String(p.pullRequest),
        "--expect-head",
        p.expectHead,
        "--execute",
      ],
    }),
  ),
  /** CLI 0.27.0+: stop or resume the follow-up rounds of a job's budget. */
  followUp: route(
    "control",
    z.strictObject({ jobId, action: z.enum(["stop", "resume"]) }),
    (p) => ({ args: ["follow-up", p.jobId, p.action === "stop" ? "--stop" : "--resume"] }),
  ),
  retry: route("control", z.strictObject({ jobId }), (p) => ({
    args: ["retry", p.jobId, "--execute"],
  })),
  recover: route(
    "control",
    z.strictObject({ jobId, terminate: z.boolean().optional(), confirm: z.boolean().optional() }),
    (p) => ({
      args: [
        "recover",
        p.jobId,
        "--execute",
        ...flag(p.terminate, "--terminate"),
        ...flag(p.confirm, "--confirm"),
      ],
    }),
  ),
  pause: route("control", none, () => ({ args: ["pause"] })),
  resume: route("control", none, () => ({ args: ["resume"] })),
  deliverEvents: route("control", none, () => ({ args: ["events", "--deliver", "--execute"] })),

  // ── One repository's own Comforge setup: the published onboarding contract, never a fork ──
  repositoryDoctor: repositoryRoute(
    "read",
    z.strictObject({ checkout, offline: z.boolean().optional() }),
    (p) => ({ args: ["doctor", ...flag(p.offline, "--offline")] }),
  ),
  /** Files and Git only: no network, and nothing the repository's settings name is started. */
  onboardingInspect: repositoryRoute("read", z.strictObject({ checkout }), () => ({
    args: ["onboarding", "inspect"],
  })),
  onboardingPlan: repositoryRoute("read", onboardingParams, (p) => ({
    args: [
      "onboarding",
      "plan",
      "--profile",
      p.profile,
      ...(p.capabilities ? ["--capabilities", p.capabilities.join(",")] : []),
      ...(p.agents ? ["--agents", p.agents.join(",")] : []),
      ...opt(p.baseBranch, "--base-branch"),
      "--offline",
    ],
  })),
  /** The plan the native side took again and compared; the CLI computes it once more and compares too. */
  onboardingApply: repositoryRoute(
    "control",
    z.strictObject({ checkout, plan: z.record(z.string(), z.unknown()) }),
    (p) => ({
      args: ["onboarding", "apply", "--execute"],
      files: [{ flag: "--plan", name: "plan.json", text: JSON.stringify(p.plan) }],
    }),
  ),
  /** A preview: `init` without `--write` writes nothing and runs no script it finds. */
  setupPreview: repositoryRoute("read", initParams, (p) => ({ args: initArgs(p) })),
  /** Never `--force`: an existing value or policy file is kept. */
  setupApply: repositoryRoute("control", initParams, (p) => ({
    args: [...initArgs(p), "--write"],
  })),
  agentPreview: repositoryRoute("read", agentParams, (p) => ({ args: agentArgs(p) })),
  agentApply: repositoryRoute("control", agentParams, (p) => ({
    args: [...agentArgs(p), "--write"],
  })),
  /**
   * A consumer's exact Comforge pins, moved together (`comforge consumer update`): the preview
   * reads the registry and the release records and writes nothing; the update is atomic and
   * restores package.json, the lockfile and the record on failure. It never commits.
   */
  packagesPreview: repositoryRoute("read", packagesParams, (p) => ({
    args: ["consumer", "update", ...p.packages],
  })),
  packagesApply: repositoryRoute("control", packagesParams, (p) => ({
    args: ["consumer", "update", ...p.packages, "--execute"],
  })),
  hooksStatus: repositoryRoute(
    "read",
    z.strictObject({ checkout, client: client.optional() }),
    (p) => ({ args: ["agent", "hooks", "status", ...opt(p.client, "--client")] }),
  ),
  /**
   * Issue #223: the published `comforge architecture plan` over the checkout as it is: each domain's
   * imports, counted by the analyzers from static facts, with their coverage. It runs nothing of the
   * repository and writes nothing.
   */
  architecturePlan: repositoryRoute("read", z.strictObject({ checkout }), () => ({
    args: ["architecture", "plan"],
  })),
  knowledgeStatus: repositoryRoute("read", z.strictObject({ checkout }), () => ({
    args: ["knowledge", "status"],
  })),
  knowledgeSearch: repositoryRoute(
    "read",
    z.strictObject({
      checkout,
      query: z
        .string()
        .min(1)
        .max(200)
        .refine((q) => !q.startsWith("-"), { message: "a query, not an option" }),
      limit: z.number().int().min(1).max(20).optional(),
      docTypes: z.array(z.enum(DOC_TYPES)).min(1).max(DOC_TYPES.length).optional(),
      sections: z.number().int().min(1).max(3).optional(),
    }),
    (p) => ({
      args: [
        "knowledge",
        "search",
        "--query",
        p.query,
        "--limit",
        String(p.limit ?? 8),
        ...opt(p.docTypes?.join(","), "--doc-type"),
        ...opt(p.sections, "--sections-per-document"),
      ],
    }),
  ),
  /** One document: its outline, or one section of it, bounded by the knowledge contract. */
  knowledgeGet: repositoryRoute(
    "read",
    z.strictObject({ checkout, path: documentPath, section: value(200).optional() }),
    (p) => ({
      args: [
        "knowledge",
        "get",
        "--path",
        p.path,
        ...(p.section ? ["--section", p.section] : ["--outline"]),
      ],
    }),
  ),
  /** A specification's dry run: the digest, create or replay, and nothing written. */
  specPublishPlan: repositoryRoute("read", specParams, specArgs),
  /** Publishes (or replays) exactly the previewed specification; idempotent by ticket and digest. */
  specPublish: repositoryRoute(
    "control",
    specParams.extend({ envelope: envelope.optional() }),
    (p) => {
      const base = specArgs(p);
      return {
        ...base,
        args: [...base.args, "--execute"],
        ...(p.envelope ? { grant: p.envelope } : {}),
      };
    },
  ),
  /** Where each picked file would go, its SHA-256 and the operation id; nothing is stored. */
  artifactsPlan: repositoryRoute("read", attachParams, (p) => ({ args: attachArgs(p, false) })),
  /**
   * Stores the files and posts the manifest; a rerun replays or reconciles, never duplicates. In
   * an owner-grant repository (cli 0.27.0+) the owner's signed publish-artifacts grant for exactly
   * this batch is passed as a file; the engine verifies it.
   */
  artifactsAttach: repositoryRoute(
    "control",
    attachParams.extend({ envelope: envelope.optional() }),
    (p) => ({ args: attachArgs(p, true), ...(p.envelope ? { grant: p.envelope } : {}) }),
  ),
  /** An issue's artifact manifests (trusted, superseded, expired, revoked); nothing is downloaded. */
  artifactsList: repositoryRoute("read", z.strictObject({ checkout, issue: issueNumber }), (p) => ({
    args: ["artifacts", "list", "--issue", String(p.issue)],
  })),
  /** Issue #208: a pull request's artifact manifests and unmanaged attachments; nothing is downloaded. */
  artifactsListPull: repositoryRoute(
    "read",
    z.strictObject({ checkout, pr: issueNumber }),
    (p) => ({
      args: ["artifacts", "list", "--pr", String(p.pr)],
    }),
  ),
  /**
   * Issue #208: one artifact, verified by the published `artifacts get` (size and SHA-256 against
   * its trusted manifest; refused when revoked, expired or untrusted) and written to `output`: a
   * new file in the native side's own private directory, named by the native side. The window
   * cannot reach this route. The bytes never travel in the answer.
   */
  artifactsFetch: repositoryRoute(
    "read",
    z.strictObject({
      checkout,
      target: z.enum(["issue", "pull"]),
      number: issueNumber,
      id: artifactId,
      output: pickedFile,
    }),
    (p) => ({
      args: [
        "artifacts",
        "get",
        p.target === "issue" ? "--issue" : "--pr",
        String(p.number),
        p.id,
        "--output",
        p.output,
      ],
    }),
  ),
  /** A pull request's advisory reviews, with integrity, provenance and staleness. Never an approval. */
  reviewList: repositoryRoute("read", z.strictObject({ checkout, pr: issueNumber }), (p) => ({
    args: ["review", "list", String(p.pr)],
  })),
  /**
   * Issue #216. A plan pins one commit and says which checks can run; it writes only the audit's
   * own state, outside the repository. Nothing of the repository runs.
   */
  auditPlan: repositoryRoute(
    "read",
    z
      .strictObject({
        ...audited,
        scopes: z.array(auditScope).min(1).max(7),
        mode: z.enum(["quick", "deep"]),
        ref: branch.optional(),
        model: modelName.optional(),
        effort: effortName.optional(),
      })
      .refine((p) => p.mode === "deep" || (p.model === undefined && p.effort === undefined), {
        message: "a model or an effort is for a deep audit",
      }),
    (p) => ({
      args: [
        "audit",
        "plan",
        "--scopes",
        p.scopes.join(","),
        "--mode",
        p.mode,
        ...opt(p.ref, "--ref"),
        ...opt(p.model, "--model"),
        ...opt(p.effort, "--effort"),
        ...keyed(p),
      ],
    }),
  ),
  /**
   * Runs a plan, in the native side's own audit process. A control: the native side starts only a
   * plan made in this session, and asks first when it starts an agent.
   */
  auditRun: repositoryRoute(
    "control",
    z.strictObject({ ...audited, planId: auditPlanId, deep: z.boolean().optional() }),
    (p) => ({
      args: ["audit", "run", "--plan-id", p.planId, ...flag(p.deep, "--execute"), ...keyed(p)],
    }),
  ),
  auditCancel: repositoryRoute(
    "control",
    z.strictObject({ ...audited, runId: auditRunId }),
    (p) => ({ args: ["audit", "cancel", "--run-id", p.runId, ...keyed(p)] }),
  ),
  auditList: repositoryRoute(
    "read",
    z.strictObject({ ...audited, limit: z.number().int().min(1).max(50).optional() }),
    (p) => ({ args: ["audit", "list", ...opt(p.limit, "--limit"), ...keyed(p)] }),
  ),
  auditStatus: repositoryRoute("read", z.strictObject({ ...audited, runId: auditRunId }), (p) => ({
    args: ["audit", "status", "--run-id", p.runId, ...keyed(p)],
  })),
  auditReport: repositoryRoute("read", z.strictObject({ ...audited, runId: auditRunId }), (p) => ({
    args: ["audit", "report", "--run-id", p.runId, ...keyed(p)],
  })),
  auditCompare: repositoryRoute(
    "read",
    z.strictObject({ ...audited, from: auditRunId, to: auditRunId }),
    (p) => ({ args: ["audit", "compare", "--from", p.from, "--to", p.to, ...keyed(p)] }),
  ),
  /** A specification text from the findings selected: publishing it is `specPublish`, later. */
  auditDraft: repositoryRoute(
    "read",
    z.strictObject({ ...audited, runId: auditRunId, findings: z.array(digest).min(1).max(20) }),
    (p) => ({
      args: [
        "audit",
        "draft",
        "--run-id",
        p.runId,
        "--findings",
        p.findings.join(","),
        ...keyed(p),
      ],
    }),
  ),
  auditHandoff: repositoryRoute(
    "read",
    z.strictObject({ ...audited, runId: auditRunId, client: handoffClient.optional() }),
    (p) => ({
      args: ["audit", "handoff", "--run-id", p.runId, ...opt(p.client, "--client"), ...keyed(p)],
    }),
  ),
  /** Rebuilds the derived index file from committed documents. */
  knowledgeRebuild: repositoryRoute("control", z.strictObject({ checkout }), () => ({
    args: ["knowledge", "index", "--rebuild"],
  })),
} as const satisfies Record<string, Route>;

export type Method = keyof typeof ROUTES | (typeof HOST_METHODS)[number];

/** Methods answered by the host itself (the configuration projection), not by a CLI action. */
export const HOST_METHODS = [
  "configRead",
  "configValidate",
  "versions",
  // A repository's own policy files, for the editors (engine/policies.ts).
  "policyRead",
  "policyPreview",
  "policyApply",
] as const;

export const METHODS: string[] = [...Object.keys(ROUTES), ...HOST_METHODS].sort();
