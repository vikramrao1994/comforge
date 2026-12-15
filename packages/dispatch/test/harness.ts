import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { createMemoryLedger, type Ledger } from "@comforge/ledger";
import {
  AgentRegistry,
  type Authorization,
  BUILT_IN_AGENTS,
  type CandidateRef,
  createDispatcher,
  createDispatchStore,
  type DispatchConfig,
  type DispatchStore,
  LifecycleError,
  type LifecyclePort,
  type ProcessPort,
  type ProcessResult,
  type ProcessSpec,
  parseDispatchConfig,
  SCHEMAS,
  type StoredRecord,
  signingBytes,
  type TrackerPort,
  type TrustedKey,
} from "../src/index.ts";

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
export const REVIEW_DIGEST = "c".repeat(64);

export interface World {
  issues: Map<number, { open: boolean; digestMatches: boolean; ticket: string; digest: string }>;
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
  comments: Map<number, { commentId: number; body: string }[]>;
  keys: TrustedKey[];
  identity: { repository: string; repositoryId: number; defaultBranch: string };
  /** Refs `discover` returns. */
  discoverable: CandidateRef[];
  /** Checkout heads by checkout path; the fake agent advances them. */
  heads: Map<string, { sha: string; clean: boolean }>;
  initiatives: Map<string, { checkout: string; stage: string; pullRequest: number | null }>;
  calls: string[];
  /** What the fake agent does on launch. */
  agent: {
    behaviour:
      | "commit"
      | "no-commit"
      | "exit-1"
      | "timeout"
      | "blocked"
      | "dirty"
      | "hang-until-abort"
      | "no-outcome";
    authMethod: string;
    version: string;
    beforeExit?: () => Promise<void> | void;
  };
  lifecycle: {
    prepare?: () => never;
    verify: "PASS" | "FAIL" | "UNAVAILABLE";
    deliver: "complete" | "incomplete" | "refused" | "throws";
    stageAfterDeliver: string;
  };
  spawned: ProcessSpec[];
  /** Agent settings that differ from the base (per call: before launch, after the run). */
  settingsChanged: string[][];
  /** A Git directory the fake checkout reports, and a write the fake agent makes into it. */
  gitDir: string | null;
  tamperGit: boolean;
  alive: Set<number>;
  root: string;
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
  };
}

export function tracker(world: World): TrackerPort {
  return {
    async identity() {
      return world.identity;
    },
    async discover() {
      world.calls.push("discover");
      return world.discoverable;
    },
    async specification(issue) {
      const i = world.issues.get(issue);
      return i
        ? {
            issue,
            open: i.open,
            digestMatches: i.digestMatches,
            ticket: i.ticket,
            digest: i.digest,
            isPullRequest: false,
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
    async comments(issue) {
      return world.comments.get(issue) ?? [];
    },
    async trustedKeys() {
      return world.keys;
    },
  };
}

export function lifecycle(world: World): LifecyclePort {
  return {
    async prepare(input) {
      world.calls.push(
        `prepare:${input.kind}:${input.ticket}${input.reviewedHead ? `@${input.reviewedHead.slice(0, 4)}` : ""}`,
      );
      world.lifecycle.prepare?.();
      const initiative = input.ticket;
      const checkout = path.join(world.root, "agents", initiative.toLowerCase());
      mkdirSync(checkout, { recursive: true });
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
      return i
        ? { stage: i.stage, checkout: i.checkout, pullRequest: i.pullRequest }
        : { stage: "missing", checkout: null, pullRequest: null };
    },
    async agentSettingsChanged() {
      return world.settingsChanged.shift() ?? [];
    },
    async head(checkout) {
      return {
        ...(world.heads.get(checkout) ?? { sha: HEAD, clean: true }),
        ...(world.gitDir ? { gitDirs: [world.gitDir] } : {}),
      };
    },
    async verify(initiative) {
      world.calls.push(`verify:${initiative}`);
      const i = world.initiatives.get(initiative);
      const head = i ? world.heads.get(i.checkout) : undefined;
      return { status: world.lifecycle.verify, commit: head?.sha ?? HEAD };
    },
    async deliver(input) {
      world.calls.push(
        `deliver:${input.execute ? "execute" : "plan"}:${input.draft ? "draft" : "ready"}`,
      );
      if (!input.execute) return { delivery: "planned", pullRequest: null };
      if (world.lifecycle.deliver === "refused")
        throw new LifecycleError("refused", "authorization-required", "no authorization");
      if (world.lifecycle.deliver === "throws")
        throw new LifecycleError("failed", "github-failed", "network");
      if (world.lifecycle.deliver === "incomplete")
        return { delivery: "incomplete", pullRequest: null };
      const i = world.initiatives.get(input.initiative);
      if (i) {
        i.stage = world.lifecycle.stageAfterDeliver;
        i.pullRequest = i.pullRequest ?? 77;
      }
      return { delivery: "complete", pullRequest: i?.pullRequest ?? 77 };
    },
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
      if (spec.args[0] === "auth")
        return result({
          stdout: JSON.stringify({
            loggedIn: true,
            authMethod: world.agent.authMethod,
            email: "someone@example.com",
          }),
        });
      const pid = nextPid++;
      world.alive.add(pid);
      await spec.onSpawn?.({ pid, startToken: `start-${pid}` });
      const b = world.agent.behaviour;
      try {
        await world.agent.beforeExit?.();
        if (b === "hang-until-abort")
          await new Promise<void>((resolve) => {
            if (spec.signal?.aborted) resolve();
            spec.signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        if (spec.signal?.aborted) return result({ code: null, signal: "SIGTERM", cancelled: true });
        if (b === "timeout") return result({ code: null, signal: "SIGTERM", timedOut: true });
        if (b === "exit-1") return result({ code: 1, stderr: "rate limit reached" });
        if (world.tamperGit && world.gitDir)
          writeFileSync(
            path.join(world.gitDir, "config"),
            "[core]\n\tfsmonitor = touch /tmp/pwned\n",
          );
        const head = world.heads.get(spec.cwd);
        if (head && (b === "commit" || b === "no-outcome" || b === "dirty")) {
          head.sha = HEAD_2;
          if (b === "dirty") head.clean = false;
        }
        if (b === "blocked") return result({ stdout: outcomeJson("blocked") });
        if (b === "no-outcome") return result({ stdout: "{}" });
        return result({ stdout: outcomeJson("completed") });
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
  const file = path.join(bin, "claude");
  writeFileSync(file, "#!/bin/sh\nexit 0\n");
  chmodSync(file, 0o755);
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
  };
  const dispatcher = createDispatcher({
    config: options.config ?? config(),
    store,
    agents: new AgentRegistry(BUILT_IN_AGENTS),
    repositories: () => ({ tracker: tracker(world), lifecycle: lifecycle(world) }),
    processes: processes(world),
    clock: () => clock.now,
    env,
    scratchParent: world.root,
  });
  return { world, store, ledger, clock, env, dispatcher };
}

/** An owner key, trusted by the fake repository's committed configuration. */
export function ownerKey(world: World) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const key = { keyId: keyIdFor(publicKeyPem), publicKeyPem };
  world.keys.push(key);
  return { key, privateKey };
}

export function signedAuthorization(
  signer: ReturnType<typeof ownerKey>,
  over: Partial<Authorization> = {},
  at = Date.parse("2026-12-15T10:00:00Z"),
) {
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
    ...over,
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
