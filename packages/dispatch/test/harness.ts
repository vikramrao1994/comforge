import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor, type PublisherIdentity } from "@comforge/core";
import { createMemoryLedger, type Ledger } from "@comforge/ledger";
import {
  type AgentAdapter,
  AgentRegistry,
  type ArtifactRead,
  type Authorization,
  BUILT_IN_AGENTS,
  type CandidateRef,
  type ChecksState,
  createDispatcher,
  createDispatchStore,
  type DispatchConfig,
  type DispatcherOptions,
  type DispatchStore,
  type HostFacts,
  LifecycleError,
  type LifecyclePort,
  type ProcessPort,
  type ProcessResult,
  type ProcessSpec,
  parseDispatchConfig,
  type RemoteState,
  SCHEMAS,
  type StoredRecord,
  signingBytes,
  type TrackerPort,
  type TrustedKey,
} from "../src/index.ts";
import { policyDigest } from "../src/policy.ts";

/**
 * A deterministic world for the dispatcher: a fake GitHub (issues, pull requests, reviews,
 * comments, keys), a fake lifecycle with real checkout directories, a fake agent process with a
 * scripted behaviour, and a clock the test moves. No network, no credential, no model.
 */

export const REPO = "acme/widgets";
export const REPO_ID = 4242;
export const DIGEST = "a".repeat(64);
export const DIGEST_2 = "b".repeat(64);
export const HEAD = "1".repeat(40);
export const HEAD_2 = "2".repeat(40);
export const HEAD_3 = "3".repeat(40);
export const OTHER_HEAD = "9".repeat(40);

export type Behaviour =
  | "commit"
  | "no-commit"
  | "exit-1"
  | "timeout"
  | "blocked"
  | "dirty"
  | "hang-until-abort"
  | "no-outcome"
  | "usage-limit"
  | "auth-lost"
  | "outage"
  | "fake-limit-text"
  /** The spawn itself fails (the executable vanished): nothing runs. */
  | "spawn-error"
  /** 0.4.0 revision (R3): blocked, asking a question / for a permission (a credential in it). */
  | "ask"
  | "ask-permission"
  /** Revision of #181: commits, then asks (a request made at a head the job never verified). */
  | "commit-then-ask";
export type DeliverStep =
  | "complete"
  | "incomplete"
  | "refused"
  | "throws"
  | "throws-after-push"
  | "throws-after-pr"
  | "lost-response"
  | "incomplete-after-pr"
  /** Issue #181 (2): the lifecycle refused a stage before its write (a clean stop). */
  | "stopped-refused"
  /** Issue #181 (2): the completion result's contract refused it during the delivery. */
  | "stopped-contract"
  | "throws-contract";
export const REVIEW_DIGEST = "c".repeat(64);

export interface World {
  /** Issue #181 (5): what verification needs beyond its commands, as the lifecycle reports it. */
  verificationPrerequisites?: { id: string; ok: boolean; remediation: string }[];
  /** 0.4.0 revision: the repository's validation commands, as the lifecycle reports them. */
  validation?: { name: string; run: string[] }[];
  spawnErrors?: number;
  /** The `--mcp-config` file each launch was given, read when it was spawned. */
  mcpConfigs?: string[];
  issues: Map<
    number,
    {
      open: boolean;
      digestMatches: boolean;
      ticket: string;
      digest: string;
      /** Who the fake forge authenticated as the author; absent = a tracker that reports none. */
      publisher?: PublisherIdentity;
    }
  >;
  prs: Map<
    number,
    {
      open: boolean;
      merged: boolean;
      headSha: string;
      baseBranch: string;
      sameRepository: boolean;
      initiative: { ticket: string; issue: number; digest: string } | null;
    }
  >;
  reviews: Map<
    number,
    {
      commentId: number;
      reviewedHead: string;
      digest: string;
      verdict: "no_blocking_findings" | "revision_recommended" | "insufficient_evidence";
      trusted: boolean;
      stale: boolean;
    }
  >;
  comments: Map<number, { commentId: number; body: string; updatedAt?: string }[]>;
  /** Comment reads, in order (`<issue>` or `<issue>@<since>`), and reads still to fail. */
  commentReads: string[];
  commentFailures: number;
  /** Issue #206 R5: the completion results the dispatcher handed to executed deliveries. */
  deliveredResults?: Record<string, unknown>[];
  /** Called when an executed delivery starts (before anything is pushed). */
  onDeliver?: () => Promise<void> | void;
  /** The verified title and body the tracker answers with; without it, none. */
  specificationText?: { title: string; body: string };
  /** Called on every specification read (the dispatcher reads it again right before a launch). */
  onSpecificationRead?: () => Promise<void> | void;
  keys: TrustedKey[];
  identity: { repository: string; repositoryId: number; defaultBranch: string };
  /** Refs `discover` returns. */
  discoverable: CandidateRef[];
  /** When set, `discover` waits for it: a tracker read that hangs. */
  discoverGate?: Promise<void>;
  /** Checkout heads by checkout path; the fake agent advances them. */
  heads: Map<string, { sha: string; clean: boolean }>;
  initiatives: Map<
    string,
    { checkout: string; stage: string; pullRequest: number | null; publishedHead?: string }
  >;
  /** Called while the lifecycle's record is read: what happens meanwhile. */
  whileReading?: (() => Promise<void>) | undefined;
  calls: string[];
  /** What the fake agent does on launch. */
  agent: {
    behaviour: Behaviour;
    /** Behaviours of successive launches (then `behaviour`), and per agent id when set. */
    script?: Behaviour[];
    scripts?: Record<string, Behaviour[]>;
    /** Whether the sign-in status command reports a sign-in. */
    loggedIn?: boolean;
    authMethod: string;
    version: string;
    beforeExit?: () => Promise<void> | void;
    /** Issue #178: a variable the agent prints in its output and its outcome summary. */
    echoEnv?: string;
    /** Issue #206 R4: the agent acts as an MCP client of the config it was launched with. */
    mcpClient?: (config: string) => Promise<void>;
  };
  /** Issue #178 revision: the options of each verification the dispatcher asked for. */
  verifyOptions?: ({ environment?: Record<string, string>; redact?: string[] } | null)[];
  lifecycle: {
    prepare?: () => never;
    verify: "PASS" | "FAIL" | "UNAVAILABLE";
    deliver: DeliverStep;
    /** Results of successive executed deliveries (then `deliver`) and verifications (then `verify`). */
    deliverScript?: DeliverStep[];
    verifyScript?: ("PASS" | "FAIL" | "UNAVAILABLE" | "throws")[];
    stageAfterDeliver: string;
  };
  /**
   * The remote as the lifecycle would read it back; null = the port has no `remote` (an older
   * embedder). `remoteReads` scripts failures of the read itself.
   */
  remote: RemoteState | null;
  remoteReads: ("ok" | "throws")[];
  /** Writes still unknown after each reconciliation (then 0). */
  unresolvedWrites: number[];
  /** The unknown writes are ones a complete search finds no copy of (abandonable). */
  unfoundWrites?: boolean;
  /** What a delivery really did: pushes of the branch and pull requests opened. */
  pushes: number;
  pullRequestsOpened: number;
  checks: ChecksState | null;
  /** Makes tracker reads fail (offline, rate limit) while true. */
  offline: boolean;
  /** Prompts given to launched agents, in order. */
  prompts: string[];
  launchedAgents: string[];
  commits: number;
  spawned: ProcessSpec[];
  /** Agent settings that differ from the base (per call: before launch, after the run). */
  settingsChanged: string[][];
  /** A Git directory the fake checkout reports, and a write the fake agent makes into it. */
  gitDir: string | null;
  /** Issue #216 (R2): the checkout as a person left it; absent: no uncommitted change. */
  tree?: { status?: string; descends?: boolean; outcome?: string | null };
  /** Issue #216 (R2): an embedder whose lifecycle cannot describe a checkout. */
  noWorkingTree?: boolean;
  tamperGit: boolean;
  alive: Set<number>;
  root: string;
  /** Managed artifacts the tracker's verified read returns, by id; null = no artifact port. */
  artifacts: Map<string, ArtifactRead> | null;
  /** Artifact reads, in order (`<kind>:<number>:<id>`). */
  artifactReads: string[];
  /**
   * The lifecycle's cleanup (issue #175, G); null = the port has no `cleanup` (an older
   * embedder). `steps` are the step ids a plan lists; `results` script executed runs.
   */
  cleanup: {
    steps: string[];
    results: ("cleaned" | "incomplete" | "refused" | "authorization-required" | "throws")[];
    calls: string[];
    /** 0.4.0 revision: merges the lifecycle recorded as observed; refuse the next N asks. */
    observed?: string[];
    observeCalls?: string[];
    refuseObserve?: number;
  } | null;
}

export function newWorld(): World {
  const root = mkdtempSync(path.join(tmpdir(), "dispatch-world-"));
  return {
    issues: new Map([
      [12, { open: true, digestMatches: true, ticket: "ACME-101", digest: DIGEST }],
    ]),
    prs: new Map(),
    reviews: new Map(),
    comments: new Map(),
    keys: [],
    identity: { repository: REPO, repositoryId: REPO_ID, defaultBranch: "main" },
    discoverable: [{ repositoryId: REPO_ID, kind: "initial", issue: 12 }],
    heads: new Map(),
    initiatives: new Map(),
    calls: [],
    agent: { behaviour: "commit", authMethod: "claude.ai", version: "2.1.276" },
    lifecycle: { verify: "PASS", deliver: "complete", stageAfterDeliver: "published" },
    spawned: [],
    settingsChanged: [],
    gitDir: null,
    tamperGit: false,
    alive: new Set(),
    root,
    remote: { head: null, relation: "absent", pullRequest: null },
    remoteReads: [],
    unresolvedWrites: [],
    pushes: 0,
    pullRequestsOpened: 0,
    checks: null,
    offline: false,
    prompts: [],
    launchedAgents: [],
    commits: 0,
    artifacts: null,
    artifactReads: [],
    commentReads: [],
    commentFailures: 0,
    cleanup: null,
  };
}

export function tracker(world: World): TrackerPort {
  return {
    async identity() {
      if (world.offline) throw new Error("offline");
      return world.identity;
    },
    async checks() {
      if (!world.checks) throw new Error("no checks");
      return world.checks;
    },
    async discover() {
      world.calls.push("discover");
      if (world.discoverGate) await world.discoverGate;
      return world.discoverable;
    },
    async specification(issue) {
      await world.onSpecificationRead?.();
      const i = world.issues.get(issue);
      return i
        ? {
            issue,
            open: i.open,
            digestMatches: i.digestMatches,
            ticket: i.ticket,
            digest: i.digest,
            isPullRequest: false,
            ...(i.publisher ? { publisher: i.publisher } : {}),
            ...(world.specificationText ? { text: world.specificationText } : {}),
          }
        : {
            issue,
            open: false,
            digestMatches: false,
            ticket: null,
            digest: null,
            isPullRequest: false,
          };
    },
    async pullRequest(pr) {
      const p = world.prs.get(pr);
      if (!p) throw new Error("no such pull request");
      return { number: pr, ...p };
    },
    async latestReview(pr) {
      return world.reviews.get(pr) ?? null;
    },
    async comments(issue, options) {
      world.commentReads.push(options?.since ? `${issue}@${options.since}` : `${issue}`);
      if (world.commentFailures > 0) {
        world.commentFailures -= 1;
        throw new Error("rate limited");
      }
      const all = world.comments.get(issue) ?? [];
      const since = options?.since;
      // Like GitHub: `since` keeps the comments updated at or after it.
      return since ? all.filter((c) => (c.updatedAt ?? "") >= since) : all;
    },
    async trustedKeys() {
      world.calls.push("trusted-keys");
      return world.keys;
    },
    ...(world.artifacts
      ? {
          async artifact(request: { target: { kind: string; number: number }; id: string }) {
            world.artifactReads.push(
              `${request.target.kind}:${request.target.number}:${request.id}`,
            );
            return world.artifacts?.get(request.id) ?? { status: "missing" as const };
          },
        }
      : {}),
  };
}

export function lifecycle(world: World): LifecyclePort {
  return {
    async prepare(input) {
      world.calls.push(
        `prepare:${input.kind}:${input.ticket}${input.reviewedHead ? `@${input.reviewedHead.slice(0, 4)}` : ""}${input.tdd ? `+tdd=${input.tdd}` : ""}`,
      );
      world.lifecycle.prepare?.();
      const initiative = input.ticket;
      const checkout = path.join(world.root, "agents", initiative.toLowerCase());
      mkdirSync(checkout, { recursive: true });
      // Like `start` and `revise` on an existing initiative: the checkout's work is left as it is.
      if (!world.heads.has(checkout))
        world.heads.set(checkout, { sha: input.reviewedHead ?? HEAD, clean: true });
      world.initiatives.set(initiative, {
        checkout,
        stage: "started",
        pullRequest: input.pullRequest ?? null,
      });
      return { initiative, checkout };
    },
    async status(initiative) {
      const i = world.initiatives.get(initiative);
      const said = i && { ...i };
      const meanwhile = world.whileReading;
      world.whileReading = undefined;
      await meanwhile?.();
      return said
        ? {
            stage: said.stage,
            checkout: said.checkout,
            pullRequest: said.pullRequest,
            ...(said.publishedHead !== undefined && { publishedHead: said.publishedHead }),
          }
        : { stage: "missing", checkout: null, pullRequest: null };
    },
    async agentSettingsChanged() {
      return world.settingsChanged.shift() ?? [];
    },
    ...(world.noWorkingTree
      ? {}
      : {
          async workingTree(checkout: string) {
            const clean = world.heads.get(checkout)?.clean !== false;
            return {
              status: world.tree?.status ?? (clean ? "" : " M src/widget.ts\0?? notes.txt\0"),
              branch: "agent/demo",
              descends: world.tree?.descends ?? true,
              outcome: world.tree?.outcome ?? null,
            };
          },
        }),
    ...(world.validation !== undefined
      ? { validationCommands: async () => world.validation ?? [] }
      : {}),
    ...(world.verificationPrerequisites !== undefined
      ? { verificationPrerequisites: async () => world.verificationPrerequisites ?? [] }
      : {}),
    async head(checkout) {
      return {
        ...(world.heads.get(checkout) ?? { sha: HEAD, clean: true }),
        ...(world.gitDir ? { gitDirs: [world.gitDir] } : {}),
      };
    },
    async verify(initiative, options) {
      world.calls.push(`verify:${initiative}`);
      // Issue #178 revision: what the dispatcher hands verification (environment, values to mask).
      world.verifyOptions = [...(world.verifyOptions ?? []), options ?? null];
      const i = world.initiatives.get(initiative);
      const head = i ? world.heads.get(i.checkout) : undefined;
      const status = world.lifecycle.verifyScript?.shift() ?? world.lifecycle.verify;
      if (status === "throws") throw new LifecycleError("failed", "runner-failed", "no runner");
      return { status, commit: head?.sha ?? HEAD };
    },
    ...(world.remote
      ? {
          async remote() {
            world.calls.push("remote");
            if ((world.remoteReads.shift() ?? "ok") === "throws") throw new Error("rate limited");
            return world.remote as RemoteState;
          },
          async reconcileWrites(_initiative: string, options?: { abandonUnfound?: boolean }) {
            world.calls.push(`reconcile-writes${options?.abandonUnfound ? ":abandon" : ""}`);
            // A write no search finds is given up only on request.
            if (options?.abandonUnfound && world.unfoundWrites) {
              world.unresolvedWrites = [];
              return { unresolved: 0 };
            }
            return { unresolved: world.unresolvedWrites.shift() ?? 0 };
          },
        }
      : {}),
    async deliver(input) {
      world.calls.push(
        `deliver:${input.execute ? "execute" : "plan"}:${input.draft ? "draft" : "ready"}`,
      );
      if (!input.execute) return { delivery: "planned", pullRequest: null };
      world.deliveredResults = [
        ...(world.deliveredResults ?? []),
        input.result as Record<string, unknown>,
      ];
      await world.onDeliver?.();
      const step = world.lifecycle.deliverScript?.shift() ?? world.lifecycle.deliver;
      if (step === "refused")
        throw new LifecycleError("refused", "authorization-required", "no authorization");
      if (step === "throws") throw new LifecycleError("failed", "github-failed", "network");
      if (step === "throws-contract")
        throw new LifecycleError(
          "refused",
          "completion-invalid",
          "the completion result is inconsistent or unsafe",
          {
            fields: ["outcome", "text.mention"],
          },
        );
      if (step === "incomplete") return { delivery: "incomplete", pullRequest: null };
      if (step === "stopped-refused")
        return {
          delivery: "incomplete",
          pullRequest: null,
          stopped: { stage: "publish", code: "policy-denied", outcome: "refused" },
        };
      if (step === "stopped-contract")
        return {
          delivery: "incomplete",
          pullRequest: null,
          stopped: {
            stage: "publish",
            code: "completion-invalid",
            outcome: "refused",
            fields: ["contract", "execution.runner"],
          },
        };
      const i = world.initiatives.get(input.initiative);
      const head = (i ? world.heads.get(i.checkout)?.sha : undefined) ?? HEAD;
      // Like the lifecycle: a branch already at the head is not pushed again, an open pull
      // request of the branch is reused, never opened twice.
      const push = () => {
        if (!world.remote || world.remote.head === head) return;
        world.pushes += 1;
        // An open pull request of the branch follows the branch.
        world.remote = {
          ...world.remote,
          head,
          relation: "at-head",
          pullRequest: world.remote.pullRequest
            ? { ...world.remote.pullRequest, headSha: head }
            : null,
        };
      };
      const open = () => {
        if (!world.remote) return;
        if (!world.remote.pullRequest) world.pullRequestsOpened += 1;
        world.remote = {
          ...world.remote,
          pullRequest: { number: world.remote.pullRequest?.number ?? 77, headSha: head },
        };
      };
      // Never forced: a branch that moved away rejects the update.
      if (world.remote?.relation === "diverged")
        throw new LifecycleError("failed", "git-failed", "the branch update was rejected");
      push();
      if (step === "throws-after-push") throw new LifecycleError("failed", "github-failed", "net");
      open();
      if (step === "throws-after-pr") throw new LifecycleError("failed", "github-failed", "net");
      if (step === "incomplete-after-pr") return { delivery: "incomplete", pullRequest: null };
      if (i) {
        i.stage = world.lifecycle.stageAfterDeliver;
        i.pullRequest = i.pullRequest ?? 77;
      }
      if (step === "lost-response") throw new Error("socket hang up");
      return { delivery: "complete", pullRequest: i?.pullRequest ?? 77 };
    },
    ...(world.cleanup
      ? {
          async cleanup(input: { initiative: string; pullRequest: number; execute: boolean }) {
            const c = world.cleanup as NonNullable<World["cleanup"]>;
            c.calls.push(
              `${input.execute ? "execute" : "plan"}:${input.initiative}#${input.pullRequest}`,
            );
            if (!input.execute) return { status: "planned" as const, steps: [...c.steps] };
            const r = c.results.shift() ?? "cleaned";
            if (r === "throws") throw new Error("permission denied");
            if (r === "refused")
              throw new LifecycleError(
                "refused",
                "policy-denied",
                "the checkout has uncommitted work",
                {
                  problem: "dirty",
                },
              );
            if (r === "authorization-required")
              throw new LifecycleError("refused", "authorization-required", "no grant for cleanup");
            if (r === "incomplete")
              return { status: "incomplete" as const, steps: [...c.steps], failedStep: c.steps[0] };
            const i = world.initiatives.get(input.initiative);
            if (i) i.stage = "cleaned";
            return { status: "cleaned" as const, steps: [...c.steps] };
          },
          async observeMerge(input: {
            initiative: string;
            pullRequest: number;
            mergedHead: string;
          }) {
            const c = world.cleanup as NonNullable<World["cleanup"]>;
            c.observeCalls = [
              ...(c.observeCalls ?? []),
              `${input.initiative}#${input.pullRequest}`,
            ];
            if ((c.refuseObserve ?? 0) > 0) {
              c.refuseObserve = (c.refuseObserve ?? 0) - 1;
              throw new LifecycleError(
                "refused",
                "not-merged",
                "the merge has not reached the base",
              );
            }
            c.observed = [...(c.observed ?? []), `${input.initiative}#${input.pullRequest}`];
            return { recorded: true };
          },
        }
      : {}),
  };
}

const outcomeJson = (status: "completed" | "blocked") =>
  JSON.stringify({
    type: "result",
    structured_output: {
      schema: SCHEMAS.outcome,
      status,
      summary: "did the work",
      title: "ACME-101: widgets",
      completion: { issueType: "feature", outcome: "completed" },
    },
  });

export function processes(world: World): ProcessPort {
  let nextPid = 50_000;
  const result = (over: Partial<ProcessResult>): ProcessResult => ({
    code: 0,
    signal: null,
    timedOut: false,
    cancelled: false,
    spawnError: null,
    stdout: "",
    stderr: "",
    truncated: false,
    outputDigest: "0".repeat(64),
    ...over,
  });
  return {
    async run(spec) {
      world.spawned.push(spec);
      if (spec.args[0] === "--version")
        return result({ stdout: `${world.agent.version} (Claude Code)\n` });
      if (spec.args[0] === "login") return result({ stdout: "Logged in using ChatGPT\n" });
      if (spec.args[0] === "auth")
        return result({
          stdout: JSON.stringify({
            loggedIn: world.agent.loggedIn !== false,
            authMethod: world.agent.authMethod,
            email: "someone@example.com",
          }),
        });
      const agentId = path.basename(spec.executable) === "codex" ? "codex" : "claude-code";
      const next =
        world.agent.scripts?.[agentId]?.[0] ?? world.agent.script?.[0] ?? world.agent.behaviour;
      if (next === "spawn-error") {
        if (world.agent.scripts?.[agentId]?.length) world.agent.scripts[agentId]?.shift();
        else if (world.agent.script?.length) world.agent.script.shift();
        world.spawnErrors = (world.spawnErrors ?? 0) + 1;
        return result({ code: null, spawnError: "ENOENT" });
      }
      const mcpAt = spec.args.indexOf("--mcp-config");
      if (mcpAt >= 0) {
        world.mcpConfigs = world.mcpConfigs ?? [];
        world.mcpConfigs.push(readFileSync(spec.args[mcpAt + 1] as string, "utf8"));
        await world.agent.mcpClient?.(world.mcpConfigs.at(-1) as string);
      }
      const pid = nextPid++;
      world.alive.add(pid);
      try {
        await spec.onSpawn?.({ pid, startToken: `start-${pid}` });
      } catch {
        // As the supervisor does: a process that is not released was never the client, and is ended.
        world.alive.delete(pid);
        return result({ code: null, signal: "SIGTERM", cancelled: true });
      }
      const b =
        world.agent.scripts?.[agentId]?.shift() ??
        world.agent.script?.shift() ??
        world.agent.behaviour;
      world.launchedAgents.push(agentId);
      world.prompts.push(spec.stdin ?? spec.args.at(-1) ?? "");
      // Codex has no structured output: its outcome is the line in its output.
      const done = (status: "completed" | "blocked") =>
        agentId === "codex"
          ? `COMFORGE-OUTCOME ${JSON.stringify(JSON.parse(outcomeJson(status)).structured_output)}`
          : outcomeJson(status);
      try {
        await world.agent.beforeExit?.();
        if (b === "hang-until-abort")
          await new Promise<void>((resolve) => {
            if (spec.signal?.aborted) resolve();
            spec.signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        if (spec.signal?.aborted) return result({ code: null, signal: "SIGTERM", cancelled: true });
        if (b === "timeout") return result({ code: null, signal: "SIGTERM", timedOut: true });
        if (b === "exit-1") return result({ code: 1, stderr: "segmentation fault" });
        if (b === "usage-limit")
          return result({
            code: 1,
            stdout: JSON.stringify({ is_error: true, result: "You've hit your usage limit" }),
          });
        if (b === "auth-lost")
          return result({ code: 1, stderr: "Invalid API key · Please run /login" });
        if (b === "outage") return result({ code: 1, stderr: "API Error: 529 Overloaded" });
        if (world.tamperGit && world.gitDir)
          writeFileSync(
            path.join(world.gitDir, "config"),
            "[core]\n\tfsmonitor = touch /tmp/pwned\n",
          );
        const head = world.heads.get(spec.cwd);
        if (
          head &&
          (b === "commit" ||
            b === "no-outcome" ||
            b === "dirty" ||
            b === "fake-limit-text" ||
            b === "commit-then-ask")
        ) {
          world.commits += 1;
          // A 40-hex head for every commit (single digits repeat, as the named HEAD_n do).
          const n = world.commits + 1;
          head.sha =
            world.commits === 1
              ? HEAD_2
              : n < 10
                ? String(n).repeat(40)
                : n.toString(16).padStart(40, "f");
          head.clean = b !== "dirty";
        }
        if (b === "blocked") return result({ stdout: done("blocked") });
        if (b === "ask" || b === "ask-permission" || b === "commit-then-ask") {
          const request =
            b === "ask" || b === "commit-then-ask"
              ? {
                  kind: "question",
                  text: `Which colour should the widget be?\u0007 (token ghp_${"x".repeat(36)})`,
                  options: ["red", "blue"],
                }
              : {
                  kind: "permission",
                  text: "I need to run the release script.",
                  capability: "Bash(sh release.sh:*)",
                };
          return result({
            stdout: JSON.stringify({
              type: "result",
              structured_output: {
                schema: SCHEMAS.outcome,
                status: "blocked",
                summary: "need a decision",
                request,
              },
            }),
          });
        }
        if (b === "no-outcome") return result({ stdout: "{}" });
        // Words of a provider refusal in a run that succeeded: never read as one.
        if (b === "fake-limit-text")
          return result({ stdout: done("completed"), stderr: "usage limit reached, 401, 529" });
        const echoed = world.agent.echoEnv ? spec.env[world.agent.echoEnv] : undefined;
        if (echoed !== undefined) {
          const o = JSON.parse(outcomeJson("completed"));
          o.structured_output.summary = `used the key ${echoed} for the tests`;
          // Codex: its final message goes to a private file the dispatcher reads back.
          const lastAt = spec.args.indexOf("--output-last-message");
          if (agentId === "codex" && lastAt >= 0) {
            writeFileSync(spec.args[lastAt + 1] as string, JSON.stringify(o.structured_output));
            return result({ stdout: "done" });
          }
          return result({ stdout: JSON.stringify(o), stderr: `key=${echoed}\n${echoed}` });
        }
        return result({ stdout: done("completed") });
      } finally {
        world.alive.delete(pid);
      }
    },
    alive: (identity) => world.alive.has(identity.pid),
    terminate: (pid) => {
      world.alive.delete(pid);
    },
  };
}

/** A real executable named `claude` on a private PATH, so resolution is exercised. */
export function fakeClaudeOnPath(world: World): string {
  const bin = path.join(world.root, "bin");
  mkdirSync(bin, { recursive: true });
  for (const name of ["claude", "codex"]) {
    const file = path.join(bin, name);
    writeFileSync(file, "#!/bin/sh\nexit 0\n");
    chmodSync(file, 0o755);
  }
  return bin;
}

export function config(over: Record<string, unknown> = {}): DispatchConfig {
  return parseDispatchConfig({
    schema: SCHEMAS.config,
    enabled: true,
    sources: [
      {
        kind: "github-poll",
        repositories: ["widgets"],
        pollIntervalSeconds: 60,
        bootstrap: "record",
      },
    ],
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
      },
    },
    agents: { default: "claude-code", allowed: ["claude-code"] },
    // The rig's host is a dedicated account with nothing else in its home: `watch` may run.
    isolation: { deployment: "dedicated-user" },
    ...over,
  });
}

export interface Rig {
  world: World;
  store: DispatchStore;
  ledger: Ledger<StoredRecord>;
  clock: { now: number };
  env: Record<string, string>;
  dispatcher: ReturnType<typeof createDispatcher>;
}

export function rig(
  options: {
    world?: World;
    config?: DispatchConfig;
    ledger?: Ledger<StoredRecord>;
    holder?: string;
    clock?: { now: number };
    host?: HostFacts;
    fraction?: () => number;
    observability?: DispatcherOptions["observability"];
    agents?: readonly AgentAdapter[];
    /** Issue #178: more of the dispatcher's own environment (development secrets, for one). */
    env?: Record<string, string>;
    secretProvider?: DispatcherOptions["secretProvider"];
    /** Issue #178: the real supervisor, for a test that runs real child processes. */
    processes?: ProcessPort;
    /** Issue #178: other repositories' trackers and lifecycles, by repository key. */
    worlds?: Record<string, World>;
  } = {},
): Rig {
  const world = options.world ?? newWorld();
  const clock = options.clock ?? { now: Date.parse("2026-12-15T10:00:00Z") };
  const ledger = options.ledger ?? (createMemoryLedger() as unknown as Ledger<StoredRecord>);
  const store = createDispatchStore({
    ledger,
    clock: () => clock.now,
    holder: options.holder ?? "test-holder",
  });
  const env = {
    PATH: fakeClaudeOnPath(world),
    HOME: world.root,
    GH_TOKEN: `ghp_${"canaryCANARY".repeat(3)}`,
    ANTHROPIC_API_KEY: `sk-ant-${"canary-".repeat(3)}`,
    COMFORGE_GRANT_KEY: "canary-signing-key",
    ...(options.env ?? {}),
  } as Record<string, string>;
  const dispatcher = createDispatcher({
    config: options.config ?? config(),
    store,
    agents: new AgentRegistry(options.agents ?? BUILT_IN_AGENTS),
    repositories: (key) => {
      const w = options.worlds?.[key] ?? world;
      return { tracker: tracker(w), lifecycle: lifecycle(w) };
    },
    processes: options.processes ?? processes(world),
    clock: () => clock.now,
    env,
    scratchParent: world.root,
    ...(options.observability ? { observability: options.observability } : {}),
    ...(options.secretProvider ? { secretProvider: options.secretProvider } : {}),
    host: options.host ?? cleanHost(world.root),
    random: {
      uuid: () => randomUUID(),
      nonce: () => randomBytes(16).toString("hex"),
      // Mid-range: no jitter, so a test can name the exact retry time.
      fraction: options.fraction ?? (() => 0.5),
    },
  });
  return { world, store, ledger, clock, env, dispatcher };
}

/** A dedicated account on Linux with an empty home. */
export function cleanHost(home: string, over: Partial<HostFacts> = {}): HostFacts {
  return { platform: "linux", uid: 1001, home, exists: () => false, list: () => [], ...over };
}

/**
 * A ledger that dies: after the first write `when` matches, every later write throws, as if the
 * dispatcher process had been killed right after that write reached the disk.
 */
export function crashingLedger(
  inner: Ledger<StoredRecord>,
  when: (record: StoredRecord) => boolean,
): Ledger<StoredRecord> & { dead: boolean } {
  const wrapped = {
    ...inner,
    dead: false,
    get: (id: string) => inner.get(id),
    async create(record: StoredRecord) {
      if (wrapped.dead) throw new Error("killed");
      const ok = await inner.create(record);
      if (ok && when(record)) wrapped.dead = true;
      return ok;
    },
    async replace(id: string, version: number, record: StoredRecord) {
      if (wrapped.dead) throw new Error("killed");
      const ok = await inner.replace(id, version, record);
      if (ok && when(record)) wrapped.dead = true;
      return ok;
    },
  };
  return wrapped as unknown as Ledger<StoredRecord> & { dead: boolean };
}

/** An owner key, trusted by the fake repository's committed configuration. */
export function ownerKey(world: World) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const key = { keyId: keyIdFor(publicKeyPem), publicKeyPem };
  world.keys.push(key);
  return { key, privateKey };
}

/**
 * Issue #198 revision (P4): the policy digests a signing host reads from the job's inspection and
 * signs into the grant: by default those of the harness's default configuration.
 */
export function policyFor(
  agents: readonly string[] = ["claude-code"],
  cfg: DispatchConfig = config(),
) {
  const out: Record<string, string> = {};
  for (const id of agents) {
    const adapter = BUILT_IN_AGENTS.find((a) => a.id === id);
    if (adapter) out[id] = policyDigest(cfg, "widgets", adapter);
  }
  return out;
}

export function signedAuthorization(
  signer: ReturnType<typeof ownerKey>,
  over: Partial<Authorization> & { config?: DispatchConfig } = {},
  at = Date.parse("2026-12-15T10:00:00Z"),
) {
  const { config: cfg, ...rest } = over;
  const authorization: Authorization = {
    schema: SCHEMAS.authorization,
    authorizationId: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    repository: REPO,
    repositoryId: REPO_ID,
    ticket: "ACME-101",
    issue: 12,
    specDigest: DIGEST,
    kind: "initial",
    agents: ["claude-code"],
    maxLaunches: 2,
    delivery: "draft",
    issuedAt: new Date(at).toISOString(),
    expiresAt: new Date(at + 24 * 3_600_000).toISOString(),
    policy: policyFor(rest.agents ?? ["claude-code"], cfg),
    ...rest,
  };
  const signature = sign(null, signingBytes(authorization), signer.privateKey).toString(
    "base64url",
  );
  return { authorization, keyId: signer.key.keyId, signature };
}

/** A revision world: PR 30 of initiative ACME-101 with a trusted review asking for changes at HEAD. */
export function withRevision(world: World): void {
  world.prs.set(30, {
    open: true,
    merged: false,
    headSha: HEAD,
    baseBranch: "main",
    sameRepository: true,
    initiative: { ticket: "ACME-101", issue: 12, digest: DIGEST },
  });
  world.reviews.set(30, {
    commentId: 900,
    reviewedHead: HEAD,
    digest: REVIEW_DIGEST,
    verdict: "revision_recommended",
    trusted: true,
    stale: false,
  });
  world.discoverable = [{ repositoryId: REPO_ID, kind: "revision", pullRequest: 30 }];
}
