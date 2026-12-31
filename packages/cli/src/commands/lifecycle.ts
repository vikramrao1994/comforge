import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readSpecificationIssue } from "@comforge/github";
import { authorizePolicyRelaxation, authorizeWrites } from "../authorization.ts";
import type { ComforgeConfig } from "../config.ts";
import { type CommandContext, loadInitiative, requireCheckout } from "../context.ts";
import { EXIT, fail } from "../errors.ts";
import { githubError } from "../github.ts";
import { canonical } from "../json.ts";
import { specificationProtocol } from "../protocols.ts";
import { provision } from "../provision.ts";
import {
  carryBase,
  checkoutDir,
  checkoutParent,
  fetchBase,
  initiativeFromBranch,
  noLocalState,
  PRIMARY_CHECKOUT_KEY,
  parseInitiative,
  trustedBase,
} from "../repository.ts";
import { childEnv, git, gitOk, gitRun } from "../runtime.ts";
import {
  type InitiativeRecord,
  nowIso,
  type ProvisionStep,
  stateDir,
  type Validation,
} from "../state.ts";
import {
  excusals,
  finalFindings,
  initialState,
  nextAction,
  policyProblems,
  resolveMode,
  type TddMode,
  type TddState,
  tddSummary,
} from "../tdd/policy.ts";
import { finalFacts } from "../tdd/workspace.ts";
import { legacyUnmigrated } from "./migrate.ts";
import { loadSecurity } from "./security.ts";

/** A command's result; `exit` overrides the default 0 for a result that is not an error (e.g. verify FAIL). */
export interface CommandResult {
  result: Record<string, unknown>;
  exit?: number;
}

// --- start ------------------------------------------------------------------------------

export async function start(
  ctx: CommandContext,
  options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    provision?: boolean;
    /** Starts a cleaned initiative again as its next attempt, keeping every earlier one. */
    reopen?: boolean;
    /** Per-task TDD opt-in: may raise the trusted workflow.tdd.mode, never lower it. */
    tdd?: TddMode;
  },
): Promise<CommandResult> {
  const { rt, repo } = ctx;
  const { base: baseSha, config: trusted, digest } = trustedBase(rt, repo.root, ctx.working());
  const initiative = parseInitiative(options.id, trusted);
  const tddState = pinTddPolicy(trusted, options.tdd);
  if (await legacyUnmigrated(ctx, trusted, initiative.id))
    fail(
      "conflict",
      `${initiative.id} belongs to the earlier lifecycle; run comforge migrate first`,
      {
        initiative: initiative.id,
      },
    );
  const existing = await ctx.state.get(initiative.id);
  if (existing && !(options.reopen && existing.cleanedAt))
    fail(
      "conflict",
      existing.cleanedAt
        ? `${initiative.id} was cleaned up; start it again with --reopen (a new attempt)`
        : `${initiative.id} is already started; use comforge status or comforge revise`,
      {
        initiative: initiative.id,
        ...(existing.cleanedAt ? { cleanedAt: existing.cleanedAt } : {}),
      },
    );
  if (options.reopen && !existing)
    fail("not-found", `${initiative.id} has never been started; start it without --reopen`);
  if (existing?.migratedFrom?.retiredAt)
    fail("conflict", `${initiative.id} was retired by migrate --rollback; it cannot be reopened`);

  // A phase must start from the same specification its ticket started from.
  const parent = initiative.phase ? await ctx.state.get(initiative.ticket) : null;
  if (initiative.phase && trusted.lifecycle.phaseRequiresCleanParent) {
    if (!parent?.cleanedAt)
      fail(
        "conflict",
        `a phase of ${initiative.ticket} starts after ${initiative.ticket} is cleaned up`,
        {
          parent: initiative.ticket,
          parentStage: parent ? stageOf(parent) : "missing",
        },
      );
    const active = (await ctx.state.list()).filter(
      (r) => r.ticket === initiative.ticket && r.phase !== null && !r.cleanedAt,
    );
    if (active.length > 0)
      fail("conflict", `another phase of ${initiative.ticket} is still active`, {
        active: active.map((r) => r.operationId),
      });
  }
  const specification = await verifiedSpecification(
    ctx,
    trusted,
    initiative.ticket,
    options,
    parent,
  );
  ctx.checkpoint();
  const { remote, baseBranch } = trusted.repository;
  if (trusted.lifecycle.remotePreflight) await remotePreflight(ctx, trusted, initiative.branch);

  const parentDir = ctx.host.checkoutParent ?? checkoutParent(trusted, repo.root);
  const checkout = ctx.host.checkoutParent
    ? path.join(parentDir, initiative.id.toLowerCase())
    : checkoutDir(trusted, repo.root, initiative);
  if (existsSync(checkout)) fail("would-overwrite", `${checkout} already exists`, { checkout });
  mkdirSync(parentDir, { recursive: true });
  const provisioning = createCheckout(ctx, trusted, checkout, {
    branch: initiative.branch,
    at: baseSha,
    fetch: [baseBranch],
    provision: options.provision !== false,
  });
  const fields = {
    ticket: initiative.ticket,
    phase: initiative.phase,
    branch: initiative.branch,
    checkout,
    primary: repo.root,
    base: { remote, branch: baseBranch, sha: baseSha },
    trustedConfig: digest,
    specification,
    validations: [],
    revisions: [],
    publications: [],
    completions: [],
    operations: [],
    cleanedAt: null,
    // cli 0.24.0: when this attempt started (a lifecycle event's time; absent in older records).
    startedAt: nowIso(ctx.rt.now()),
    provisioning,
    ...(ctx.host.checkoutParent ? { hostCheckoutParent: ctx.host.checkoutParent } : {}),
    ...(tddState ? { tdd: tddState } : {}),
  };
  let record: InitiativeRecord;
  try {
    record = existing
      ? await reopenAttempt(ctx, initiative.id, existing.version, fields)
      : await ctx.state.create(fields, initiative.id);
  } catch (error) {
    // Only what this invocation created is removed.
    ctx.host.remove(checkout);
    throw error;
  }
  return {
    result: {
      initiative: record.operationId,
      branch: record.branch,
      checkout,
      base: record.base,
      specification,
      provisioned: provisioning.map((p) => p.command),
      provisioning,
      primaryCheckout: primaryReport(ctx),
      ...(record.attempt ? { attempt: record.attempt } : {}),
      ...(record.tdd
        ? {
            tdd: {
              mode: record.tdd.mode,
              source: record.tdd.source,
              policyDigest: record.tdd.policyDigest,
              next: nextAction(record.tdd, record.operationId),
            },
          }
        : {}),
    },
  };
}

/**
 * Resolves the TDD policy from the trusted configuration and the per-task request, refusing a
 * request that would weaken the owner's policy or a policy that cannot run. Pinned on the record:
 * later edits to the working configuration do not change the policy this initiative runs under.
 */
function pinTddPolicy(trusted: ComforgeConfig, requested: TddMode | undefined): TddState | null {
  const policy = trusted.workflow.tdd;
  const resolved = resolveMode(policy.mode, requested);
  if ("refused" in resolved)
    return fail("policy-denied", resolved.refused, {
      reason: "tdd-policy-write",
      trustedMode: policy.mode,
    });
  if (resolved.mode === "off") return null;
  const problems = policyProblems(policy, resolved.mode);
  if (problems.length > 0)
    return fail("config-invalid", `the trusted workflow.tdd policy cannot run: ${problems[0]}`, {
      problems,
    });
  return initialState(policy, resolved.mode, resolved.source);
}

/**
 * Turns a cleaned initiative into its next attempt, by compare-and-swap on the version start
 * read: a concurrent reopen (or any other change) makes this one fail instead of both
 * succeeding. The finished attempt is archived verbatim; grant uses stay on the record, so a
 * grant's attempts are never refunded by reopening.
 */
async function reopenAttempt(
  ctx: CommandContext,
  id: string,
  expectedVersion: number,
  fields: Omit<InitiativeRecord, "version" | "schema" | "operationId">,
): Promise<InitiativeRecord> {
  return ctx.state.update(id, (r) => {
    if (r.version !== expectedVersion || !r.cleanedAt)
      fail("conflict", `${id} changed while it was being reopened; rerun`, { initiative: id });
    const { attempts = [], grantUses, version: _v, schema: _s, ...finished } = r;
    const attempt = (r.attempt ?? 1) + 1;
    const archived = {
      attempt: r.attempt ?? 1,
      archivedAt: nowIso(ctx.rt.now()),
      record: finished,
    };
    for (const key of Object.keys(r) as (keyof InitiativeRecord)[])
      if (key !== "version" && key !== "schema" && key !== "operationId") delete r[key];
    Object.assign(r, fields, {
      attempt,
      attempts: [...attempts, archived],
      ...(grantUses ? { grantUses } : {}),
    });
  });
}

/**
 * A new isolated checkout: a clone of the primary (no shared objects), pointed at the real
 * remote, on `branch` at `at`, provisioned. Anything this call created is removed on failure.
 */
function createCheckout(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  checkout: string,
  options: { branch: string; at: string; fetch: string[]; provision: boolean },
): ProvisionStep[] {
  const { rt, repo } = ctx;
  const { remote } = trusted.repository;
  const remoteUrl = git(rt, repo.root, ["config", "--get", `remote.${remote}.url`]);
  git(rt, repo.root, [
    "clone",
    "--quiet",
    "--no-hardlinks",
    "--no-checkout",
    "--origin",
    remote,
    repo.root,
    checkout,
  ]);
  try {
    git(rt, checkout, ["remote", "set-url", remote, remoteUrl]);
    git(rt, checkout, ["config", "--local", PRIMARY_CHECKOUT_KEY, repo.root]);
    carryBase(rt, repo.root, checkout, remote);
    for (const branch of options.fetch)
      git(rt, checkout, [
        "fetch",
        "--quiet",
        remote,
        `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
      ]);
    git(rt, checkout, ["checkout", "--quiet", "-b", options.branch, options.at]);
    ctx.host.prepareCheckout(checkout);
    return options.provision
      ? provision(rt, trusted, checkout, repo.root, credentialVariables(trusted))
      : [];
  } catch (error) {
    // Only what this invocation created is removed.
    ctx.host.remove(checkout);
    throw error;
  }
}

/** The primary checkout is only read (and fetched into); this reports that it was left alone. */
function primaryReport(ctx: CommandContext) {
  const lines = git(ctx.rt, ctx.repo.root, ["status", "--porcelain", "--untracked-files=normal"])
    .split("\n")
    .filter(Boolean);
  return {
    untouched: true,
    trackedChanges: lines.filter((l) => !l.startsWith("??")).length,
    untrackedFiles: lines.filter((l) => l.startsWith("??")).length,
  };
}

/** start refuses when the remote already has the branch, or GitHub a pull request for it. */
async function remotePreflight(ctx: CommandContext, trusted: ComforgeConfig, branch: string) {
  const { owner, name, remote } = trusted.repository;
  const remoteLine = git(ctx.rt, ctx.repo.root, ["ls-remote", remote, `refs/heads/${branch}`]);
  if (remoteLine)
    fail(
      "conflict",
      `${remote} already has ${branch}; revise its pull request or remove the branch`,
      {
        branch,
        sha: remoteLine.split(/\s/)[0] as string,
      },
    );
  const pulls = (await ctx
    .github(trusted)
    .transport.get(`/repos/${owner}/${name}/pulls`, {
      head: `${owner}:${branch}`,
      state: "all",
      per_page: "10",
    })
    .catch(githubError)) as unknown;
  if (Array.isArray(pulls) && pulls.length > 0)
    fail("conflict", `a pull request already exists for ${branch}`, {
      branch,
      pullRequests: pulls.map((p) => (p as { number?: unknown }).number as number),
    });
}

export const credentialVariables = (config: ComforgeConfig): string[] =>
  config.security.credentials.source === "env" ? [config.security.credentials.variable] : [];

/**
 * The verified specification kept beside the initiative state, addressed by its digest: the
 * exact ticket, title and text `start` verified, so a session without GitHub access (a sandbox
 * with no network) can still read the requirement. It is a copy, never the authority: every
 * read checks it against its digest, and the brief re-checks GitHub whenever it can reach it.
 */
const keptSpecificationFile = (ctx: CommandContext, digest: string) =>
  path.join(stateDir(ctx.repo.commonDir), "specifications", `${digest}.json`);

function keepSpecification(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  digest: string,
  copy: { ticketId: string; title: string; body: string },
): void {
  // An embedder that keeps state in its own store gets nothing under .git/comforge.
  if (ctx.embeddedState) return;
  try {
    const file = keptSpecificationFile(ctx, digest);
    const dir = path.dirname(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Never through a symlink: the copy stays inside the repository's Git directory.
    if (lstatSync(dir).isSymbolicLink()) return;
    if (existsSync(file) || isSymlink(file)) {
      if (isSymlink(file)) return;
      // A copy that verifies stays; one that does not is replaced by the verified text.
      if (keptSpecification(ctx, trusted, digest) !== null) return;
    }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(copy)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // A copy that cannot be kept only means a later brief needs GitHub to show the text.
  }
}

const isSymlink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function keptSpecification(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  digest: string,
): string | null {
  const protocol = specificationProtocol(trusted);
  if (!protocol || ctx.embeddedState) return null;
  try {
    const file = keptSpecificationFile(ctx, digest);
    if (isSymlink(file)) return null;
    const copy = JSON.parse(readFileSync(file, "utf8")) as {
      ticketId: string;
      title: string;
      body: string;
    };
    return protocol.specificationDigest(copy) === digest ? copy.body : null;
  } catch {
    return null;
  }
}

export async function verifiedSpecification(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  ticket: string,
  options: { issue?: number; expectDigest?: string },
  parent: InitiativeRecord | null,
  keep = true,
): Promise<{ issueNumber: number; digest: string } | null> {
  const protocol = specificationProtocol(trusted);
  if (options.issue === undefined) {
    if (protocol && trusted.specification?.required)
      fail(
        "specification-invalid",
        "this repository requires --issue N naming the published specification",
      );
    if (parent?.specification)
      fail(
        "specification-invalid",
        `the phase must name #${parent.specification.issueNumber}, as ${ticket} did`,
      );
    return null;
  }
  if (!protocol)
    fail("config-invalid", "--issue needs a specification section in the configuration");
  const read = await readSpecificationIssue(
    ctx.github(trusted).evidence,
    protocol as NonNullable<typeof protocol>,
    options.issue,
  ).catch(githubError);
  if (read.issue.isPullRequest)
    fail("specification-invalid", `#${options.issue} is a pull request`);
  if (read.issue.state !== "open") fail("stale", `#${options.issue} is ${read.issue.state}`);
  const v = read.verification;
  if (!v)
    fail(
      "specification-invalid",
      `#${options.issue} is not a published specification; a hand-written issue becomes one with comforge spec adopt ${ticket} --issue ${options.issue}, or publish a new one with comforge spec publish`,
    );
  const verification = v as NonNullable<typeof v>;
  if (verification.ticketId !== ticket)
    fail("conflict", `#${options.issue} specifies ${verification.ticketId}, not ${ticket}`);
  if (!verification.digestMatches)
    fail("stale", `#${options.issue} was edited after publication; its digest no longer matches`);
  if (options.expectDigest && options.expectDigest !== verification.digest)
    fail("conflict", "the specification digest is not the expected one", {
      expected: options.expectDigest,
      actual: verification.digest,
    });
  if (
    parent?.specification &&
    (parent.specification.issueNumber !== options.issue ||
      parent.specification.digest !== verification.digest)
  )
    fail("conflict", `${ticket} started from another specification; a phase keeps it`);
  if (keep && read.specification !== null)
    keepSpecification(ctx, trusted, verification.digest, {
      ticketId: ticket,
      title: read.issue.title.text,
      body: read.specification,
    });
  return { issueNumber: options.issue, digest: verification.digest };
}

// --- adopt --------------------------------------------------------------------------------

/**
 * Brings an existing pull request under the lifecycle in place: a new initiative whose branch is
 * the pull request's own, bound to its exact head (`--expect-head`), its repository, its base and
 * the current verified specification. Prospective only: the commits up to the adopted head are
 * recorded as made outside the lifecycle, and only later verification, evidence and delivery are
 * governed. The dry run (the default) writes nothing; `--execute` writes local state and an
 * isolated checkout, and no GitHub write at all. The pull request, its title and its branch are
 * kept: delivery updates that pull request; cleanup never deletes the branch.
 */
export async function adopt(
  ctx: CommandContext,
  options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    pr: number;
    expectHead: string;
    provision?: boolean;
    execute: boolean;
  },
): Promise<CommandResult> {
  const { rt, repo } = ctx;
  if (!/^[0-9a-f]{40}$/.test(options.expectHead))
    fail("usage", "--expect-head needs the pull request's full 40-hex head SHA");
  const { base: baseSha, config: trusted, digest } = trustedBase(rt, repo.root, ctx.working());
  const initiative = parseInitiative(options.id, trusted);
  if (initiative.phase)
    fail("usage", "a phase starts with comforge start; adopt takes a ticket id");
  if (await legacyUnmigrated(ctx, trusted, initiative.id))
    fail(
      "conflict",
      `${initiative.id} belongs to the earlier lifecycle; run comforge migrate first`,
    );
  const { owner, name, remote, baseBranch } = trusted.repository;
  const pull = await ctx.github(trusted).evidence.getPullRequest(options.pr).catch(githubError);
  const existing = await ctx.state.get(initiative.id);
  if (existing) {
    const same =
      existing.adoption?.pullRequest === options.pr &&
      existing.adoption.adoptedHead === options.expectHead &&
      !existing.cleanedAt;
    if (same)
      return {
        result: {
          initiative: existing.operationId,
          executed: options.execute,
          action: "replayed",
          branch: existing.branch,
          checkout: existing.checkout,
          adoption: summarizeAdoption(existing),
        },
      };
    fail(
      "conflict",
      `${initiative.id} already has local state; adoption never replaces an initiative`,
      { initiative: initiative.id, stage: stageOf(existing) },
    );
  }
  // The pull request: this repository's, open, against the trusted base, at the reviewed head.
  if (pull.head.repository !== `${owner}/${name}`)
    fail(
      "policy-denied",
      `#${options.pr} comes from another repository (a fork); adopt only same-repository pull requests`,
    );
  if (pull.state !== "open")
    fail("stale", `#${options.pr} is ${pull.merged ? "merged" : "closed"}`);
  if (pull.base.ref !== baseBranch)
    fail("conflict", `#${options.pr} targets ${pull.base.ref}, not the trusted base ${baseBranch}`);
  if (pull.head.ref === baseBranch)
    fail("policy-denied", "the base branch itself cannot be adopted");
  if (pull.head.sha !== options.expectHead)
    fail("stale", `#${options.pr} is not at the expected head; review the current head and retry`, {
      expected: options.expectHead,
      current: pull.head.sha,
    });
  const named = initiativeFromBranch(pull.head.ref, trusted);
  if (named && named.id !== initiative.id)
    fail("conflict", `${pull.head.ref} is the branch of ${named.id}, not ${initiative.id}`);
  const users = (await ctx.state.list()).filter((r) => r.branch === pull.head.ref && !r.cleanedAt);
  if (users.length > 0)
    fail("conflict", `${pull.head.ref} is already governed by ${users[0]?.operationId}`);
  // A dry run writes nothing, not even the kept copy of the specification.
  const specification = await verifiedSpecification(
    ctx,
    trusted,
    initiative.ticket,
    options,
    null,
    (options as { execute?: boolean }).execute === true,
  );
  // The remote branch is where GitHub says, and the adopted work forks from the trusted base.
  const remoteSha =
    git(rt, repo.root, ["ls-remote", remote, `refs/heads/${pull.head.ref}`]).split(/\s/)[0] ?? "";
  if (remoteSha !== options.expectHead)
    fail("stale", `${remote}/${pull.head.ref} is not at the expected head`, {
      remote: remoteSha || null,
      expected: options.expectHead,
    });
  git(rt, repo.root, [
    "fetch",
    "--quiet",
    remote,
    `+refs/heads/${pull.head.ref}:refs/remotes/${remote}/${pull.head.ref}`,
  ]);
  const mergeBase = git(rt, repo.root, ["merge-base", baseSha, options.expectHead]);
  const ungovernedCommits = Number(
    git(rt, repo.root, ["rev-list", "--count", `${mergeBase}..${options.expectHead}`]),
  );
  const actor = await ctx
    .github(trusted)
    .transport.get("/user")
    .then((u) => (u as { login?: string }).login ?? null)
    .catch(() => null);
  const adoption = {
    pullRequest: pull.number,
    url: pull.url,
    headRef: pull.head.ref,
    adoptedHead: options.expectHead,
    mergeBase,
    ungovernedCommits,
    originalBody: pull.body.text,
    actor,
    at: nowIso(rt.now()),
  };
  const parentDir = ctx.host.checkoutParent ?? checkoutParent(trusted, repo.root);
  const checkout = ctx.host.checkoutParent
    ? path.join(parentDir, initiative.id.toLowerCase())
    : checkoutDir(trusted, repo.root, initiative);
  const plan = {
    initiative: initiative.id,
    branch: pull.head.ref,
    checkout,
    base: { remote, branch: baseBranch, sha: baseSha },
    specification,
    adoption: { ...adoption, originalBody: `${adoption.originalBody.length} characters, kept` },
    boundary: `${ungovernedCommits} commit(s) ${mergeBase.slice(0, 12)}..${options.expectHead.slice(0, 12)} were made outside the lifecycle and stay labelled so; verify, evidence and delivery from here on are governed`,
    writes: "local state and an isolated checkout only; no GitHub write",
  };
  if (pull.body.truncated)
    fail("conflict", `#${options.pr}'s description is too long to keep safely`);
  if (!options.execute) return { result: { executed: false, action: "adopt", plan } };
  ctx.checkpoint();
  if (existsSync(checkout)) fail("would-overwrite", `${checkout} already exists`, { checkout });
  mkdirSync(parentDir, { recursive: true });
  const provisioning = createCheckout(ctx, trusted, checkout, {
    branch: pull.head.ref,
    at: options.expectHead,
    fetch: [baseBranch, pull.head.ref],
    provision: options.provision !== false,
  });
  let record: InitiativeRecord;
  try {
    git(rt, checkout, ["branch", "--quiet", "--set-upstream-to", `${remote}/${pull.head.ref}`]);
    record = await ctx.state.create(
      {
        ticket: initiative.ticket,
        phase: null,
        branch: pull.head.ref,
        checkout,
        primary: repo.root,
        base: { remote, branch: baseBranch, sha: baseSha },
        trustedConfig: digest,
        specification,
        validations: [],
        revisions: [],
        publications: [],
        completions: [],
        operations: [],
        cleanedAt: null,
        provisioning,
        adoption,
        ...(ctx.host.checkoutParent ? { hostCheckoutParent: ctx.host.checkoutParent } : {}),
      },
      initiative.id,
    );
  } catch (error) {
    ctx.host.remove(checkout);
    throw error;
  }
  return {
    result: {
      initiative: record.operationId,
      executed: true,
      action: "adopted",
      branch: record.branch,
      checkout,
      base: record.base,
      specification,
      adoption: summarizeAdoption(record),
      next: [
        `commit further work in ${checkout} with "${trusted.commits.trailer}: ${initiative.ticket}"`,
        `comforge verify ${initiative.id} (the adopted head is not verified until you do)`,
        `comforge deliver ${initiative.id} … updates #${pull.number}; it never opens a second pull request`,
      ],
      provisioned: provisioning.map((p) => p.command),
    },
  };
}

/** The adoption as reported: the boundary, without the kept description text. */
export function summarizeAdoption(record: InitiativeRecord) {
  const a = record.adoption;
  if (!a) return null;
  const { originalBody: _body, ...rest } = a;
  return { ...rest, governedFrom: a.adoptedHead };
}

/** The local initiative that adopted pull request `pr` on `headRef`, if any. */
export async function adoptedInitiative(
  ctx: CommandContext,
  pr: number,
  headRef: string,
): Promise<string | undefined> {
  const found = (await ctx.state.list()).find(
    (r) => r.adoption?.pullRequest === pr && r.branch === headRef,
  );
  return found?.operationId;
}

// --- revise -----------------------------------------------------------------------------

export async function revise(
  ctx: CommandContext,
  options: { pr: number; reviewedHead?: string; provision?: boolean },
): Promise<CommandResult> {
  const { rt } = ctx;
  const working = trustedBase(rt, ctx.repo.root, ctx.working()).config;
  const pull = await ctx.github(working).evidence.getPullRequest(options.pr).catch(githubError);
  const id =
    initiativeFromBranch(pull.head.ref, working)?.id ??
    (await adoptedInitiative(ctx, options.pr, pull.head.ref)) ??
    fail(
      "not-found",
      `#${options.pr} (${pull.head.ref}) is not an initiative branch; an existing pull request joins the lifecycle with comforge adopt`,
    );
  if (await legacyUnmigrated(ctx, working, id))
    fail("conflict", `${id} belongs to the earlier lifecycle; run comforge migrate first`, {
      initiative: id,
    });
  const { record, trusted } = await loadInitiative(ctx, id);
  if (pull.head.repository !== `${trusted.repository.owner}/${trusted.repository.name}`)
    fail("policy-denied", "the pull request head is not in this repository");
  if (pull.state !== "open")
    fail("stale", `#${options.pr} is ${pull.merged ? "merged" : "closed"}`);
  if (options.reviewedHead && options.reviewedHead !== pull.head.sha)
    fail("stale", "the review is of an older head than the pull request's", {
      reviewed: options.reviewedHead,
      current: pull.head.sha,
    });
  const { remote, baseBranch } = trusted.repository;
  ctx.checkpoint();

  // A missing checkout is re-created at the pull request head (the record keeps its path).
  let checkoutCreated = false;
  let provisioning: ProvisionStep[] | null = null;
  if (!existsSync(record.checkout)) {
    git(rt, ctx.repo.root, [
      "fetch",
      "--quiet",
      remote,
      `+refs/heads/${record.branch}:refs/remotes/${remote}/${record.branch}`,
    ]);
    const fetched = git(rt, ctx.repo.root, [
      "rev-parse",
      `refs/remotes/${remote}/${record.branch}`,
    ]);
    if (fetched !== pull.head.sha)
      fail("stale", "the remote branch is not at the pull request head; rerun", {
        remote: fetched,
        pullRequest: pull.head.sha,
      });
    mkdirSync(path.dirname(record.checkout), { recursive: true });
    provisioning = createCheckout(ctx, trusted, record.checkout, {
      branch: record.branch,
      at: pull.head.sha,
      fetch: [baseBranch, record.branch],
      provision: options.provision !== false,
    });
    git(rt, record.checkout, [
      "branch",
      "--quiet",
      "--set-upstream-to",
      `${remote}/${record.branch}`,
    ]);
    checkoutCreated = true;
  }
  const checkout = record.checkout;
  git(rt, checkout, [
    "fetch",
    "--quiet",
    remote,
    `+refs/heads/${record.branch}:refs/remotes/${remote}/${record.branch}`,
    `+refs/heads/${baseBranch}:refs/remotes/${remote}/${baseBranch}`,
  ]);
  if (!gitOk(rt, checkout, ["cat-file", "-e", `${pull.head.sha}^{commit}`]))
    fail("stale", "the pull request head is not on the remote branch; rerun", {
      pullRequest: pull.head.sha,
    });
  const head = git(rt, checkout, ["rev-parse", "HEAD"]);
  const contains = (a: string, b: string) =>
    gitOk(rt, checkout, ["merge-base", "--is-ancestor", a, b]);
  let relation: "in-sync" | "behind" | "ahead" | "diverged";
  if (head === pull.head.sha) relation = "in-sync";
  else if (contains(head, pull.head.sha)) relation = "behind";
  else if (contains(pull.head.sha, head)) relation = "ahead";
  else relation = "diverged";
  if (relation === "diverged")
    fail("stale", "the checkout and the pull request have diverged; reconcile them by hand", {
      checkout: head,
      pullRequest: pull.head.sha,
    });
  let fastForwarded = false;
  if (relation === "behind") {
    if (git(rt, checkout, ["status", "--porcelain", "--untracked-files=normal"]))
      fail("dirty-checkout", "the checkout is behind the pull request and has local changes", {
        checkout: head,
        pullRequest: pull.head.sha,
      });
    git(rt, checkout, ["merge", "--quiet", "--ff-only", pull.head.sha]);
    fastForwarded = true;
  }
  const now = git(rt, checkout, ["rev-parse", "HEAD"]);
  const unpublishedCommits = Number(
    git(rt, checkout, ["rev-list", "--count", `${pull.head.sha}..${now}`]),
  );
  const baseHead = git(rt, checkout, ["rev-parse", `refs/remotes/${remote}/${baseBranch}`]);
  const commitsBehindBase = Number(
    git(rt, checkout, ["rev-list", "--count", `${now}..${baseHead}`]),
  );
  const updated = await ctx.state.update(record.operationId, (r) => {
    r.revisions.push({
      prNumber: options.pr,
      reviewedHead: pull.head.sha,
      at: nowIso(rt.now()),
    });
    if (provisioning) r.provisioning = provisioning;
  });
  return {
    result: {
      initiative: updated.operationId,
      checkout,
      pullRequest: options.pr,
      reviewedHead: pull.head.sha,
      checkoutHead: now,
      checkoutCreated,
      relation,
      fastForwarded,
      unpublishedCommits,
      baseDivergence: { base: baseHead, commitsBehindBase },
    },
  };
}

// --- status -----------------------------------------------------------------------------

export function stageOf(record: InitiativeRecord): string {
  if (record.cleanedAt) return "cleaned";
  if (record.completions.length > 0) return "completed";
  if (record.publications.length > 0) return "published";
  if (record.validations.at(-1)?.status === "PASS") return "verified";
  return "started";
}

const summary = (r: InitiativeRecord) => ({
  initiative: r.operationId,
  stage: stageOf(r),
  branch: r.branch,
  checkout: r.checkout,
  base: r.base,
  specification: r.specification,
  lastValidation: r.validations.at(-1) ?? null,
  lastPublication: r.publications.at(-1) ?? null,
  lastCompletion: r.completions.at(-1) ?? null,
  cleanedAt: r.cleanedAt,
  ...(r.tdd ? { tdd: tddSummary(r.tdd, r.operationId) } : {}),
});

export async function status(
  ctx: CommandContext,
  options: { id?: string },
): Promise<CommandResult> {
  if (options.id) {
    const record = await ctx.state.get(options.id);
    if (!record) noLocalState(ctx.rt, ctx.repo.root, options.id, "");
    const r = record as InitiativeRecord;
    return {
      result: {
        ...summary(r),
        ...(r.adoption ? { adoption: summarizeAdoption(r) } : {}),
        validations: r.validations,
        publications: r.publications,
        completions: r.completions,
        revisions: r.revisions,
        operations: r.operations,
      },
    };
  }
  const all = await ctx.state.list();
  return { result: { initiatives: all.map(summary) } };
}

// --- brief ------------------------------------------------------------------------------

export const BRIEF_SCHEMA = "comforge-brief/v1";

/** Sections `brief` leaves out unless named in `expand`; each is one `status` call away. */
export const BRIEF_EXPANSIONS = [
  "validation",
  "delivery",
  "provisioning",
  "specification",
] as const;
/** The largest specification text a brief carries; a longer one is cut and says so. */
const BRIEF_SPEC_CHARS = 16_000;
/** The branch's newest commit subjects a brief lists, as their authors reported them. */
const BRIEF_COMMITS = 10;
export type BriefExpansion = (typeof BRIEF_EXPANSIONS)[number];

/**
 * The resume essentials of one initiative in one read: where it is, what its checkout holds,
 * whether the recorded validation, publication and completion are of the current head, what
 * blocks the next lifecycle step and which step that is. Everything comes from the local
 * record, the trusted configuration and local git; nothing is written, and nothing is fetched
 * unless `specification` is expanded: then the published specification is read from GitHub and
 * returned only when its digest still matches the one the initiative started from.
 *
 * Progress is what the branch's commit subjects report (their authors' words, untrusted), and
 * whether each requirement is done stays `unknown`: a commit or a passing validation never
 * proves a requirement. The specification is the authority; compare it with the code.
 *
 * It decides nothing: `verify` and `deliver` run their own checks again on every call, so a
 * blocker missed or misreported here can never let a write through. History (every validation,
 * publication and operation) stays in `status`; `omitted` counts what was left out.
 *
 * `known`: the digest of a brief the caller already holds. When the current brief has the same
 * digest, only `{unchanged: true, digest}` comes back. The digest covers every field, so any
 * change to the record, the checkout's head or its cleanliness yields the full brief again.
 */
export async function brief(
  ctx: CommandContext,
  options: { id: string; expand?: readonly BriefExpansion[]; known?: string },
): Promise<CommandResult> {
  const { rt } = ctx;
  const { record, trusted } = await loadInitiative(ctx, options.id);
  const expand = new Set(options.expand ?? []);
  const blockers: { code: string; message: string }[] = [];
  const present = existsSync(record.checkout);
  let head: string | null = null;
  let changes = 0;
  let withoutTrailer: string[] = [];
  let commits = 0;
  let briefBaseTip: string | null = null;
  if (present) {
    head = git(rt, record.checkout, ["rev-parse", "HEAD"]);
    const dirty = git(rt, record.checkout, ["status", "--porcelain", "--untracked-files=normal"]);
    changes = dirty ? dirty.split("\n").length : 0;
    briefBaseTip = lastVerifiedBaseTip(ctx, record);
    commits = Number(
      git(rt, record.checkout, [
        "rev-list",
        "--count",
        `${record.base.sha}..HEAD`,
        ...(briefBaseTip ? [`^${briefBaseTip}`] : []),
      ]),
    );
    withoutTrailer = commitsWithoutTrailer(ctx, trusted, record, record.checkout, briefBaseTip);
  } else
    blockers.push({
      code: "not-found",
      message: "the checkout is missing; revise re-creates it from the pull request",
    });
  const last = record.validations.at(-1) ?? null;
  const publication = record.publications.at(-1) ?? null;
  const completion = record.completions.at(-1) ?? null;
  const delivery = record.deliveries?.at(-1) ?? null;
  const validated = last !== null && last.commit === head;
  const uncertain = delivery?.outcome === "uncertain" || delivery?.outcome === "running";
  if (changes > 0)
    blockers.push({
      code: "dirty-checkout",
      message: `${changes} uncommitted change(s); verify and deliver act on a commit`,
    });
  if (withoutTrailer.length > 0)
    blockers.push({
      code: "policy-denied",
      message: `${withoutTrailer.length} commit(s) without "${trusted.commits.trailer}: ${record.ticket}"`,
    });
  if (uncertain)
    blockers.push({
      code: "ambiguous",
      message: "a delivery stopped where a write may have happened; recover settles it",
    });

  // The branch's newest commit subjects: what their authors report, never evidence that a
  // requirement is met.
  const reported = present
    ? git(rt, record.checkout, [
        "log",
        `--max-count=${BRIEF_COMMITS}`,
        "--format=%h %s",
        `${record.base.sha}..HEAD`,
      ])
        .split("\n")
        .filter(Boolean)
        .map((l) => l.slice(0, 120))
    : [];
  let specificationText: {
    text: string;
    truncated: boolean;
    source: "github" | "kept-copy";
  } | null = null;
  const fromText = (text: string, source: "github" | "kept-copy") => ({
    text: text.slice(0, BRIEF_SPEC_CHARS),
    truncated: text.length > BRIEF_SPEC_CHARS,
    source,
  });
  if (expand.has("specification") && record.specification) {
    const protocol = specificationProtocol(trusted);
    try {
      if (!protocol) throw new Error("the configuration has no specification section");
      const read = await readSpecificationIssue(
        ctx.github(trusted).evidence,
        protocol,
        record.specification.issueNumber,
      );
      const v = read.verification;
      const body = read.specification;
      if (read.issue.state !== "open")
        blockers.push({
          code: "stale",
          message: `#${record.specification.issueNumber} is ${read.issue.state}; its text is withheld`,
        });
      else if (!v || !v.digestMatches || v.digest !== record.specification.digest || body === null)
        blockers.push({
          code: "stale",
          message: `#${record.specification.issueNumber} no longer matches the specification digest this initiative started from; its text is withheld`,
        });
      else specificationText = fromText(body, "github");
    } catch (error) {
      // Only GitHub out of reach (no network, a sandbox, rate limits, a server error) falls back
      // to the copy verified at start; an answer from GitHub (too large, not found, forbidden,
      // not an issue) is a blocker, never hidden behind the copy.
      const code = (error as { code?: unknown })?.code;
      const status = (error as { detail?: { status?: unknown } })?.detail?.status;
      const unreachable =
        typeof code !== "string" ||
        code === "network" ||
        code === "rate-limited" ||
        (code === "http-error" && (typeof status !== "number" || status >= 500));
      const kept = unreachable
        ? keptSpecification(ctx, trusted, record.specification.digest)
        : null;
      if (kept !== null) specificationText = fromText(kept, "kept-copy");
      else
        blockers.push({
          code: unreachable ? "unavailable" : code === "not-found" ? "not-found" : "stale",
          message: `the specification could not be read: ${String((error as Error)?.message ?? error).slice(0, 160)}`,
        });
    }
  }

  const stage = stageOf(record);
  const completedHere = completion !== null && completion.commit === head;
  const next: { action: string; why: string } = !present
    ? { action: "revise", why: "the checkout must exist before anything else" }
    : uncertain
      ? { action: "recover", why: "settle the uncertain delivery before another write" }
      : changes > 0 || withoutTrailer.length > 0 || commits === 0
        ? {
            action: "commit",
            why:
              commits === 0 && changes === 0
                ? "nothing is committed on the branch yet"
                : "clear the blockers in the checkout, then verify",
          }
        : !validated || last?.status !== "PASS"
          ? {
              action: "verify",
              why:
                last && validated ? `validation is ${last.status}` : "this head is not validated",
            }
          : completedHere
            ? { action: "cleanup", why: "delivered; cleanup runs after the pull request merges" }
            : { action: "deliver", why: "the head is validated and has no completion" };

  const body: Record<string, unknown> = {
    schema: BRIEF_SCHEMA,
    initiative: record.operationId,
    stage,
    ...((record.attempt ?? 1) > 1 ? { attempt: record.attempt } : {}),
    branch: record.branch,
    base: { branch: record.base.branch, sha: record.base.sha },
    checkout: {
      path: record.checkout,
      present,
      head,
      uncommittedChanges: changes,
      commits,
      // cli 0.26.1+: what `commits` and the trailer check counted. The base tip is the last
      // verification's (this brief reads no network); null counts every commit after `from`.
      trailerRange: { from: trailerFrom(record), baseTip: briefBaseTip },
    },
    specification: record.specification
      ? {
          ...record.specification,
          ...(specificationText
            ? {
                ...specificationText,
                freshness:
                  specificationText.source === "github"
                    ? "checked against GitHub now"
                    : "as verified at start; GitHub not reachable now",
                trust: "untrusted",
              }
            : expand.has("specification")
              ? {}
              : { read: "expand specification (CLI --expand specification)" }),
        }
      : null,
    progress: {
      reported,
      trust: "untrusted",
      requirements: "unknown: compare the specification with the code and tests",
    },
    ...(record.adoption ? { adoption: summarizeAdoption(record) } : {}),
    validation: last
      ? {
          status: last.status,
          commit: last.commit,
          at: last.at,
          ofHead: validated,
          ...(last.reason ? { reason: last.reason } : {}),
          ...(expand.has("validation")
            ? { commands: last.commands, summary: last.summary ?? null }
            : {}),
        }
      : null,
    publication: publication
      ? {
          prNumber: publication.prNumber,
          url: publication.url,
          commit: publication.commit,
          ofHead: publication.commit === head,
        }
      : null,
    completion: completion
      ? {
          issueNumber: completion.issueNumber,
          commentId: completion.commentId,
          outcome: completion.outcome,
          commit: completion.commit,
          ofHead: completedHere,
        }
      : null,
    delivery: delivery
      ? {
          attempt: delivery.attempt,
          outcome: delivery.outcome,
          failedStage: delivery.failedStage,
          head: delivery.head,
          ...(expand.has("delivery") ? { stages: delivery.stages } : {}),
        }
      : null,
    ...(expand.has("provisioning") ? { provisioning: record.provisioning ?? [] } : {}),
    // What a fresh session cannot read from the record: the literals verify and deliver require.
    requires: {
      commitTrailer: trusted.commits.trailer
        ? `${trusted.commits.trailer}: ${record.ticket}`
        : null,
      completion: trusted.completion
        ? { contract: trusted.completion.scheme, runner: trusted.completion.runner.id }
        : null,
      authorization: trusted.security.authorization?.mode ?? null,
    },
    blockers,
    next,
    // History the brief leaves to `status`, as counts; and the sections `expand` would add.
    omitted: {
      ...Object.fromEntries(
        (["validations", "publications", "completions", "revisions", "operations"] as const)
          .map((k) => [k, record[k].length] as const)
          .filter(([, n]) => n > 0),
      ),
      expandable: BRIEF_EXPANSIONS.filter((e) => !expand.has(e)),
    },
  };
  const digest = createHash("sha256").update(canonical(body)).digest("hex");
  if (options.known !== undefined && options.known === digest)
    return {
      result: { schema: BRIEF_SCHEMA, initiative: record.operationId, unchanged: true, digest },
    };
  return { result: { ...body, digest } };
}

// --- verify -----------------------------------------------------------------------------

export async function verify(
  ctx: CommandContext,
  options: {
    id: string;
    commit?: string;
    with?: string[];
    keep?: boolean;
    /** Accepting policy-change findings: the owner's grant (owner-grant mode). */
    grant?: string;
    /** Accepting policy-change findings: why the change is safe (always required). */
    reason?: string;
    /**
     * 0.25.0 (issue #178 revision), for an embedder such as the dispatcher: the exact environment
     * the validation commands get, in place of this process's own (credential variables are still
     * removed). Absent: this process's environment, as before.
     */
    environment?: Readonly<Record<string, string>>;
    /** Values masked in what verification keeps and returns (its reason, note and summary). */
    redact?: readonly string[];
    /**
     * Issue #206: checks deferred to the owner, by name; each must be declared `defer: "owner"`
     * in the trusted configuration. They are not run; a result that would pass is UNAVAILABLE.
     */
    defer?: readonly string[];
  },
): Promise<CommandResult> {
  const { rt } = ctx;
  const { record, trusted } = await loadInitiative(ctx, options.id);
  const deferred = [...new Set(options.defer ?? [])];
  for (const name of deferred) {
    const c = trusted.validation.commands.find((x) => x.name === name);
    if (!c || c.defer !== "owner")
      fail(
        "usage",
        `--defer ${name}: only a validation command the trusted configuration declares "defer": "owner" can be deferred`,
        {
          deferrable: trusted.validation.commands
            .filter((x) => x.defer === "owner")
            .map((x) => x.name),
        },
      );
  }
  const mask = maskValues(options.redact ?? []);
  const checkout = requireCheckout(record);
  const dirty = git(rt, checkout, ["status", "--porcelain", "--untracked-files=normal"]);
  if (dirty)
    fail("dirty-checkout", "commit or remove local changes first; verification is of a commit", {
      changes: dirty.split("\n").slice(0, 20),
    });
  const head = git(rt, checkout, ["rev-parse", "HEAD"]);
  if (options.commit && options.commit !== head)
    fail("stale", "the checkout is not at the requested commit", {
      requested: options.commit,
      head,
    });
  const tree = git(rt, checkout, ["rev-parse", "HEAD^{tree}"]);
  const base = trusted.commits.trailer ? trustedBaseTip(ctx, trusted, checkout) : null;
  const trailerRange = base ? { from: trailerFrom(record), ...base } : null;
  const missingTrailer = commitsWithoutTrailer(
    ctx,
    trusted,
    record,
    checkout,
    base?.baseTip ?? null,
  );
  if (missingTrailer.length > 0)
    fail("policy-denied", `commits without "${trusted.commits.trailer}: ${record.ticket}"`, {
      commits: missingTrailer,
    });
  const optional = (options.with ?? []).map(
    (name) =>
      trusted.verification.optional.find((c) => c.name === name) ??
      fail("usage", `--with ${name} names no verification.optional command`, {
        known: trusted.verification.optional.map((c) => c.name),
      }),
  );
  // A host validation policy replaces the configured commands; optional ones still add.
  const commandsToRun = [
    ...(ctx.host.validation ?? trusted.validation.commands).filter(
      (c) => !deferred.includes(c.name),
    ),
    ...optional,
  ];
  const snapshot = trusted.verification.snapshot;
  // The TDD evidence must cover exactly this clean commit: judged before any command runs.
  const tdd = record.tdd
    ? {
        mode: record.tdd.mode,
        policyDigest: record.tdd.policyDigest,
        cycles: record.tdd.cycles.filter((c) => c.outcome === "complete").length,
        excused: excusals(record.tdd),
        findings: finalFindings(
          record.tdd,
          finalFacts(rt, checkout, record.base.sha, record.tdd.policy),
        ),
      }
    : undefined;
  ctx.checkpoint();

  // Validation runs the candidate's code: never with the GitHub credential, never with the
  // developer's gh login. The CLI is not a sandbox; see the README's security section.
  const scratch = mkdtempSync(path.join(tmpdir(), "comforge-verify-"));
  const ghHome = path.join(scratch, "gh");
  mkdirSync(ghHome);
  const runDir = snapshot ? path.join(scratch, "snapshot") : checkout;
  const commands: Validation["commands"] = [];
  let status: Validation["status"] = "FAIL";
  let reason: string | undefined;
  let summary: Validation["summary"] = null;
  let note: string | undefined;
  let securityResult: Validation["security"];
  try {
    if (snapshot) {
      // A fresh clone of exactly this commit: nothing from the working checkout's ignored files.
      try {
        git(rt, scratch, ["clone", "--quiet", "--no-hardlinks", "--no-checkout", checkout, runDir]);
        git(rt, runDir, ["checkout", "--quiet", "--detach", head]);
        // The same hand-over as an isolated checkout (a worker user runs validation here).
        if (ctx.host.prepares) {
          chmodSync(scratch, 0o711);
          ctx.host.prepareCheckout(runDir);
        }
        // An embedder's environment applies to the snapshot's provisioning as well: it may run
        // the candidate's own code (an install script).
        provision(
          options.environment ? { ...rt, env: options.environment } : rt,
          trusted,
          runDir,
          ctx.repo.root,
          credentialVariables(trusted),
          "snapshot",
        );
      } catch (error) {
        throw new Unavailable(
          `the snapshot could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const env = {
      ...childEnv(options.environment ?? rt.env, {
        dropCredentials: credentialVariables(trusted),
      }),
      GH_CONFIG_DIR: ghHome,
      COMFORGE_VERIFY: "1",
    };
    for (const command of commandsToRun) {
      ctx.checkpoint();
      const started = rt.now();
      const r = rt.run(command.run[0] as string, command.run.slice(1), {
        cwd: runDir,
        env,
        timeoutMs: trusted.validation.timeoutSeconds * 1000,
      });
      commands.push({
        name: command.name,
        exitStatus: r.status,
        timedOut: r.timedOut,
        durationMs: rt.now() - started,
      });
      if (
        r.status !== 0 &&
        !r.timedOut &&
        r.status !== null &&
        trusted.verification.unavailableExitStatuses.includes(r.status)
      )
        throw new Unavailable(`${command.name} reported that it could not run (exit ${r.status})`);
      if (r.status !== 0) break;
    }
    const after = git(rt, runDir, ["rev-parse", "HEAD"]);
    const changed = git(rt, runDir, ["status", "--porcelain", "--untracked-files=normal"]);
    const passed =
      commands.length === commandsToRun.length &&
      commands.every((c) => c.exitStatus === 0) &&
      after === head &&
      changed === "";
    if (after !== head || changed) note = "validation changed the checkout; the result is FAIL";
    const tddBlocks = tdd?.mode === "enforce" && tdd.findings.length > 0;
    if (passed && tddBlocks)
      note = `the TDD evidence does not cover this commit: ${tdd.findings[0]?.message}`;
    status = passed && !tddBlocks ? "PASS" : "FAIL";
    if (passed && trusted.verification.summary) {
      summary = readSummary(runDir, trusted.verification.summary);
      if (!summary)
        throw new Unavailable(`the summary ${trusted.verification.summary.path} was not written`);
    }
    if (passed && trusted.verification.security) {
      ctx.checkpoint();
      const started = rt.now();
      securityResult = await securityGate(
        rt,
        checkout,
        record.base.sha,
        head,
        trusted.verification.security.policy,
      );
      // Only policy-change findings can be accepted, and only by the owner's approval for this
      // exact head; any other blocking finding keeps the result FAIL.
      if (
        securityResult.outcome === "fail" &&
        securityResult.policyChangeOnly &&
        (options.grant !== undefined || options.reason !== undefined)
      ) {
        const approval = await authorizePolicyRelaxation(ctx, trusted, record, {
          head,
          ...(options.reason !== undefined ? { reason: options.reason } : {}),
          ...(options.grant !== undefined ? { grantFile: options.grant } : {}),
        });
        securityResult = {
          ...securityResult,
          approval: {
            ...approval,
            findings: securityResult.findings
              .filter((f) => f.type === "policy-change")
              .map((f) => f.id),
          },
        };
      }
      const accepted = securityResult.outcome === "fail" && securityResult.approval !== undefined;
      commands.push({
        name: "security",
        exitStatus:
          securityResult.outcome === "fail" && !accepted
            ? 1
            : securityResult.outcome === "incomplete"
              ? 4
              : 0,
        timedOut: false,
        durationMs: rt.now() - started,
      });
      if (securityResult.outcome === "fail" && !accepted) status = "FAIL";
      else if (securityResult.outcome === "incomplete")
        throw new Unavailable(
          "the security check is incomplete: required facts were missing (see security)",
        );
    }
  } catch (error) {
    if (!(error instanceof Unavailable)) throw error;
    status = "UNAVAILABLE";
    reason = error.message;
  } finally {
    rmSync(ghHome, { recursive: true, force: true });
    if (!options.keep) {
      // The snapshot holds files the candidate's commands wrote: the host removes exactly the
      // directory it prepared (a worker user cannot list the private scratch parent), then the
      // CLI removes its own scratch.
      if (snapshot && existsSync(runDir)) ctx.host.remove(runDir);
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  // Issue #206: a result that would pass with checks deferred to the owner is not a pass.
  if (status === "PASS" && deferred.length > 0) {
    status = "UNAVAILABLE";
    reason = `owner-pending: ${deferred.join(", ")} not run (deferred by the owner's approval); publish as a draft only`;
  }
  // Values the embedder named are never kept: masked in the reason and the summary.
  if (reason) reason = mask(reason);
  if (summary) summary = mask(summary);
  if (note) note = mask(note);
  if (securityResult) securityResult = mask(securityResult);
  const validation: Validation = {
    commit: head,
    tree,
    status,
    at: nowIso(rt.now()),
    commands,
    snapshot,
    ...(optional.length > 0 ? { optional: optional.map((c) => c.name) } : {}),
    ...(deferred.length > 0 ? { deferred } : {}),
    ...(trusted.verification.summary ? { summary } : {}),
    ...(reason ? { reason } : {}),
    ...(ctx.host.validation ? { policy: "host" as const } : {}),
    ...(trailerRange ? { trailerRange } : {}),
    ...(securityResult ? { security: securityResult } : {}),
    ...(tdd ? { tdd } : {}),
  };
  await ctx.state.update(record.operationId, (r) => {
    r.validations.push(validation);
  });
  return {
    result: {
      initiative: record.operationId,
      ...validation,
      ...(note ? { note } : {}),
      ...(options.keep && snapshot ? { kept: runDir } : {}),
    },
    exit: status === "PASS" ? EXIT.ok : status === "UNAVAILABLE" ? EXIT.failed : EXIT.refused,
  };
}

/** The environment could not run validation: not a test failure, recorded as UNAVAILABLE. */
class Unavailable extends Error {}

/**
 * Exact-value masking for what verification keeps (issue #178 revision). Values under 8
 * characters are not masked (the dispatcher refuses to pass them). Exact text only.
 */
function maskValues(values: readonly string[]): <T>(v: T) => T {
  const known = values.filter((x) => x.length >= 8).sort((a, b) => b.length - a.length);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      let out = v;
      for (const k of known) out = out.split(k).join("[redacted]");
      return out;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k) as string, walk(x)]));
    return v;
  };
  return <T>(v: T) => (known.length === 0 ? v : (walk(v) as T));
}

/**
 * verification.security: `security check` of base..head in the checkout, from Git objects only
 * (nothing the candidate's commands wrote is read), with the policy taken from the base. The
 * initiative's base is the trusted revision it started from, so the candidate cannot choose the
 * policy it is judged by.
 */
async function securityGate(
  rt: CommandContext["rt"],
  checkout: string,
  base: string,
  head: string,
  policyPath: string,
): Promise<NonNullable<Validation["security"]>> {
  let v: Awaited<ReturnType<typeof loadSecurity>>;
  try {
    v = await loadSecurity();
  } catch (error) {
    throw new Unavailable(
      `verification.security needs @comforge/validation with the security engine: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const repo = v.openRepository(checkout, {
    git: (args) => {
      const r = rt.run("git", args, { cwd: checkout, env: rt.env });
      return { status: r.status, stdout: r.stdout };
    },
  });
  let report: Record<string, unknown>;
  try {
    report = (await v.runSecurity({
      repo,
      mode: "check",
      base,
      head,
      policyPath,
      requireTrustedPolicy: true,
    })) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof v.PolicyError || error instanceof v.SecurityInputError)
      throw new Unavailable(`the security check could not run: ${error.message}`);
    throw error;
  }
  const binding = report.binding as { policy: { path: string; digest: string; source: string } };
  const findings = (
    report.findings as {
      id: string;
      rule: string;
      type: string;
      code: string;
      path?: string;
      status: string;
      blocking: boolean;
    }[]
  ).filter((f) => f.blocking || f.status === "unknown");
  const blocking = findings.filter((f) => f.blocking);
  return {
    outcome: report.outcome as NonNullable<Validation["security"]>["outcome"],
    base,
    head,
    policy: binding.policy,
    blocking: (report.summary as { blocking: number }).blocking,
    policyChangeOnly: blocking.length > 0 && blocking.every((f) => f.type === "policy-change"),
    findings: findings.slice(0, 50).map((f) => ({
      id: f.id,
      rule: f.rule,
      type: f.type,
      code: f.code,
      ...(f.path !== undefined && { path: f.path }),
      status: f.status,
    })),
    reportSha256: createHash("sha256").update(canonical(report)).digest("hex"),
  };
}

function readSummary(
  dir: string,
  config: { path: string; maxBytes: number },
): NonNullable<Validation["summary"]> | null {
  const file = path.join(dir, config.path);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > config.maxBytes)
    throw new Unavailable(
      `the summary ${config.path} is not a regular file of at most ${config.maxBytes} bytes`,
    );
  const bytes = readFileSync(file);
  try {
    return {
      path: config.path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      content: JSON.parse(bytes.toString("utf8")),
    };
  } catch {
    throw new Unavailable(`the summary ${config.path} is not JSON`);
  }
}

/** Where the initiative's own commits start: its base, or an adopted pull request's head. */
const trailerFrom = (record: InitiativeRecord) => record.adoption?.adoptedHead ?? record.base.sha;

/** The lifecycle's own ref in a checkout: the trusted base tip the last verification fetched. */
const TRUSTED_BASE_REF = "refs/comforge/trusted-base";

/**
 * The trusted base branch's tip, as the remote has it now, present in the checkout. It is fetched
 * the way every trusted read is (`fetchBase`, into the primary checkout, from the owner's remote),
 * then copied into the checkout under the lifecycle's own ref and checked to be that same commit:
 * a remote-tracking ref found in the checkout, which anyone writing the checkout can move, is
 * never trusted. When the base cannot be read, nothing is exempted, and the reason is returned.
 */
function trustedBaseTip(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  checkout: string,
): { baseTip: string | null; reason?: string } {
  const { remote, baseBranch } = trusted.repository;
  let tip: string;
  try {
    tip = fetchBase(ctx.rt, ctx.repo.root, trusted);
  } catch (error) {
    return {
      baseTip: null,
      reason: `the base branch could not be read: ${(error as Error).message}`.slice(0, 300),
    };
  }
  const copied = gitRun(ctx.rt, checkout, [
    "fetch",
    "--quiet",
    "--no-tags",
    ctx.repo.root,
    `+refs/remotes/${remote}/${baseBranch}:${TRUSTED_BASE_REF}`,
  ]);
  if (copied.status !== 0)
    return {
      baseTip: null,
      reason: `the base tip could not be brought into the checkout: ${copied.stderr.trim().slice(0, 200)}`,
    };
  const present = gitRun(ctx.rt, checkout, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${TRUSTED_BASE_REF}^{commit}`,
  ]);
  if (present.status !== 0 || present.stdout.trim() !== tip)
    return {
      baseTip: null,
      reason: "the base tip in the checkout is not the commit fetched from the remote",
    };
  return { baseTip: tip };
}

/** The base tip the last verification used, if this checkout still has exactly that commit. */
function lastVerifiedBaseTip(ctx: CommandContext, record: InitiativeRecord): string | null {
  const tip = record.validations.at(-1)?.trailerRange?.baseTip ?? null;
  if (!tip) return null;
  const present = gitRun(ctx.rt, record.checkout, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${tip}^{commit}`,
  ]);
  return present.status === 0 && present.stdout.trim() === tip ? tip : null;
}

function commitsWithoutTrailer(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  record: InitiativeRecord,
  checkout: string,
  baseTip: string | null,
): string[] {
  const trailer = trusted.commits.trailer;
  if (!trailer) return [];
  const log = git(ctx.rt, checkout, [
    "log",
    "--no-merges",
    `--format=%H%x1f%(trailers:key=${trailer},valueonly,separator=%x1e)%x1d`,
    // An adopted pull request's earlier commits were made outside the lifecycle: only the
    // commits after the adoption boundary are bound to carry the trailer.
    `${trailerFrom(record)}..HEAD`,
    // cli 0.26.1: commits already on the trusted base branch (a merge of the base brought them
    // in) were reviewed and merged by the owner; they are not this initiative's work.
    ...(baseTip ? [`^${baseTip}`] : []),
  ]);
  return log
    .split("\x1d")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .filter((entry) => {
      const [sha, values = ""] = entry.split("\x1f");
      return (
        !values
          .split("\x1e")
          .map((v) => v.trim())
          .includes(record.ticket) && sha
      );
    })
    .map((entry) => entry.split("\x1f")[0] as string);
}

// --- cleanup ----------------------------------------------------------------------------

type CleanupStep = { id: string; action: string };

/**
 * R8: after a merge, the initiative's local and (optionally) remote leftovers, resumable.
 *
 * Proof first: the pull request is merged, its head is the published commit (or that commit
 * brought up to date with the base by clean merges only, named in the result as `accepted`; see
 * `acceptBaseUpdates`), and the merge reached the base branch (its merge commit, or for a fast-forward the head, is an ancestor of
 * the fetched base). The checkout must be this initiative's isolated clone (under the
 * checkout parent, a repository root), clean, without stashes or extra worktrees, and every
 * local branch in it must be published or on the base. No write of the initiative may be
 * unresolved: its identities are kept in the write ledger either way.
 *
 * Steps run in order and each is journalled when done, so an interrupted cleanup resumes
 * where it stopped. Remote branch deletion needs `branches:delete` and an authorization, and
 * uses a lease on the published commit (a moved branch is never deleted). Nothing restores a
 * removed checkout; a deleted branch can be pushed again from the published commit the
 * journal records.
 */
/**
 * cli 0.24.0 (issue #175 revision, R4): records that an initiative's pull request was observed
 * merged, verified on its own: it is the initiative's last publication, merged on the provider at
 * exactly the published commit, and the merge (or that commit) is on the base. Nothing a cleanup
 * also requires (completion, isolated clone, resolved writes, other pull requests) is needed, and
 * nothing is removed. Recorded once; a repeat is a no-op. Embedder only (never a flag).
 */
export async function observeMerge(
  ctx: CommandContext,
  options: { initiative: string; pullRequest: number; mergedHead: string },
): Promise<{ recorded: boolean; mergeCommit: string | null }> {
  const { rt, repo } = ctx;
  const { record, trusted } = await loadInitiative(ctx, options.initiative);
  const last = record.publications.at(-1) ?? null;
  const published =
    last && last.prNumber === options.pullRequest
      ? last
      : fail(
          "conflict",
          `#${options.pullRequest} is not ${options.initiative}'s published pull request`,
        );
  if (published.commit !== options.mergedHead)
    fail("stale", "the merged head is not the published one", { published: published.commit });
  const gh = ctx.github(trusted);
  const { owner, name, baseBranch } = trusted.repository;
  const raw = (await gh.transport
    .get(`/repos/${owner}/${name}/pulls/${published.prNumber}`)
    .catch(githubError)) as {
    merged_at?: string | null;
    merge_commit_sha?: string | null;
    head?: { sha?: string };
  };
  if (!raw.merged_at) fail("policy-denied", `#${published.prNumber} is not merged`);
  if ((raw.head?.sha ?? null) !== published.commit)
    fail("stale", "the merged head is not the published one", { published: published.commit });
  const base = fetchBase(rt, repo.root, trusted);
  const onBase = (sha: string) =>
    gitOk(rt, repo.root, ["cat-file", "-e", `${sha}^{commit}`]) &&
    gitOk(rt, repo.root, ["merge-base", "--is-ancestor", sha, base]);
  const mergeCommit = raw.merge_commit_sha ?? null;
  if (!(mergeCommit !== null && onBase(mergeCommit)) && !onBase(published.commit))
    fail("stale", `the merge of #${published.prNumber} is not on ${baseBranch} yet`);
  let recorded = false;
  await ctx.state.update(options.initiative, (r) => {
    r.observations ??= {};
    if (r.observations.merge) return;
    recorded = true;
    r.observations.merge = {
      at: nowIso(rt.now()),
      prNumber: published.prNumber,
      headSha: published.commit,
    };
  });
  return { recorded: recorded || record.observations?.merge !== undefined, mergeCommit };
}

export async function cleanup(
  ctx: CommandContext,
  options: {
    target: string;
    execute: boolean;
    allowMissingCompletion?: boolean;
    grantFile?: string;
    /**
     * Embedder only (cli 0.24.0, never a flag): the step ids it approved. A pending step outside
     * them is refused before any step runs, so what runs is what was approved.
     */
    allowSteps?: readonly string[];
    /** Embedder only (cli 0.24.0): the initiative the pull request must resolve to. */
    expectInitiative?: string;
  },
): Promise<CommandResult> {
  const { rt, repo } = ctx;
  let id = options.target;
  if (/^\d+$/.test(options.target)) {
    const working = trustedBase(rt, repo.root, ctx.working()).config;
    const pull = await ctx
      .github(working)
      .evidence.getPullRequest(Number(options.target))
      .catch(githubError);
    id =
      initiativeFromBranch(pull.head.ref, working)?.id ??
      (await adoptedInitiative(ctx, Number(options.target), pull.head.ref)) ??
      fail("not-found", `#${options.target} is not an initiative's pull request`);
  }
  if (options.expectInitiative !== undefined && id !== options.expectInitiative)
    fail("conflict", `#${options.target} is another initiative's pull request`, {
      expected: options.expectInitiative,
    });
  const { record, trusted } = await loadInitiative(ctx, id);
  const policy = trusted.cleanup;
  const { remote, baseBranch } = trusted.repository;
  const published = record.publications.at(-1) ?? null;
  let mergeCommit: string | null = null;
  // The merged pull request's head: the published commit, or that commit brought up to date
  // with the base branch by merges cleanup accepted (`baseUpdates`, oldest first).
  let merged: string | null = published?.commit ?? null;
  let baseUpdates: BaseUpdate[] = [];
  if (published) {
    const gh = ctx.github(trusted);
    const { owner, name } = trusted.repository;
    const raw = (await gh.transport
      .get(`/repos/${owner}/${name}/pulls/${published.prNumber}`)
      .catch(githubError)) as {
      merged_at?: string | null;
      merge_commit_sha?: string | null;
      state?: string;
      head?: { sha?: string };
    };
    if (!raw.merged_at)
      fail("policy-denied", `#${published.prNumber} is not merged; cleanup follows a merge`, {
        state: raw.state ?? null,
      });
    const base = fetchBase(rt, repo.root, trusted);
    const onBase = (sha: string) =>
      gitOk(rt, repo.root, ["cat-file", "-e", `${sha}^{commit}`]) &&
      gitOk(rt, repo.root, ["merge-base", "--is-ancestor", sha, base]);
    mergeCommit = raw.merge_commit_sha ?? null;
    const mergeOnBase = mergeCommit !== null && onBase(mergeCommit);
    if (!mergeOnBase && !onBase(published.commit))
      fail(
        "stale",
        `the merge of #${published.prNumber} is not on ${baseBranch} yet; fetch and retry`,
        {
          mergeCommit,
          base,
        },
      );
    const mergedHead = raw.head?.sha ?? null;
    if (mergedHead !== published.commit) {
      const head =
        mergedHead ??
        fail("stale", "the merged head is not the published one", {
          merged: null,
          published: published.commit,
        });
      // Accepted only as clean merges of the base on top of the published head ("Update branch").
      // Once merged, everything the pull request held is on the base, so a merged-in commit is
      // checked against the base as it was before this merge: the merge commit's first parent.
      const before = mergeOnBase
        ? git(rt, repo.root, ["rev-parse", "--verify", `${mergeCommit}^1`])
        : fail(
            "stale",
            `the merged head is not the published one, and #${published.prNumber} has no merge commit on ${baseBranch} to tell its base updates apart`,
            { merged: head, published: published.commit, mergeCommit },
          );
      baseUpdates = acceptBaseUpdates(ctx, trusted, {
        prNumber: published.prNumber,
        branch: record.branch,
        published: published.commit,
        merged: head,
        base: before,
      });
      merged = head;
    }
    const open = (await gh.transport
      .get(`/repos/${owner}/${name}/pulls`, { head: `${owner}:${record.branch}`, state: "open" })
      .catch(githubError)) as unknown[];
    if (Array.isArray(open) && open.length > 0)
      fail("conflict", `another open pull request uses ${record.branch}`, {
        pullRequests: open.map((p) => (p as { number?: number }).number ?? null),
      });
    await requireResolvedWrites(ctx, trusted, record);
  }
  const delivered = published?.commit ?? null;
  const completion = record.completions.find((c) => delivered === null || c.commit === delivered);
  if (!completion && !options.allowMissingCompletion)
    fail(
      "policy-denied",
      "no completion record for the delivered head; run comforge complete, or pass --allow-missing-completion",
      { head: delivered },
    );
  if (existsSync(record.checkout)) checkIsolatedClone(ctx, trusted, record, delivered, merged);
  // Named in every result: nothing after the published head is trusted silently.
  const accepted =
    baseUpdates.length > 0 ? { accepted: { published: delivered, merged, baseUpdates } } : {};

  const done = record.cleanup?.steps ?? {};
  const steps: CleanupStep[] = [];
  if (existsSync(record.checkout))
    steps.push({ id: "remove-checkout", action: `remove ${record.checkout}` });
  // An adopted pull request's branch existed before the lifecycle: it is never deleted here.
  const ownsBranch = !record.adoption;
  if (policy.deleteRemoteBranch && delivered && ownsBranch) {
    if (!trusted.security.capabilities.includes("branches:delete"))
      fail("config-invalid", "cleanup.deleteRemoteBranch needs the branches:delete capability");
    steps.push({
      id: "delete-remote-branch",
      action: `delete ${remote}/${record.branch} at ${merged}`,
    });
  }
  if (policy.deleteLocalBranch && delivered && ownsBranch)
    steps.push({ id: "delete-local-branch", action: `delete the primary's ${record.branch}` });
  if (policy.fastForwardPrimary)
    steps.push({ id: "fast-forward-primary", action: `fast-forward the primary's ${baseBranch}` });
  for (const command of policy.after)
    steps.push({ id: `after:${command.name}`, action: `run ${command.name} in the primary` });
  steps.push({ id: "mark-cleaned", action: "mark the initiative cleaned" });
  const pending = steps.filter((st) => !done[st.id]);
  const actions = pending.map((st) => st.action);
  // cli 0.24.0: the same steps by id, for an embedder that gates which may run (dispatch).
  const stepIds = pending.map((st) => st.id);
  const unapproved = options.allowSteps
    ? stepIds.filter((s) => !options.allowSteps?.includes(s))
    : [];
  if (unapproved.length > 0)
    fail("policy-denied", `cleanup steps not approved by the caller: ${unapproved.join(", ")}`, {
      steps: unapproved,
    });
  if (!options.execute)
    return {
      result: {
        initiative: id,
        executed: false,
        actions,
        stepIds,
        resumed: Object.keys(done),
        ...accepted,
      },
    };

  // Remote deletion is a remote side effect: authorized before any step runs.
  const authorization = pending.some((st) => st.id === "delete-remote-branch")
    ? await authorizeWrites(ctx, trusted, record, {
        head: delivered as string,
        grantFile: options.grantFile,
        command: "cleanup",
        // Proved above: merged, and the merge reached the base.
        pullRequest: {
          number: published?.prNumber as number,
          headSha: delivered as string,
          open: false,
          merged: true,
        },
      })
    : null;
  await ctx.state.update(id, (r) => {
    r.cleanup ??= {
      prNumber: published?.prNumber ?? null,
      mergeCommit,
      mergeObservedAt: nowIso(rt.now()),
      steps: {},
      completedAt: null,
    };
  });
  const results: { step: string; detail: string }[] = [];
  for (const step of pending) {
    ctx.checkpoint();
    let detail: string;
    try {
      detail = runCleanupStep(ctx, trusted, record, step.id, delivered, merged);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        result: {
          initiative: id,
          executed: true,
          cleanup: "incomplete",
          stepIds,
          failedStep: step.id,
          error: message,
          steps: results,
          authorization,
          ...accepted,
        },
        exit: EXIT.incomplete,
      };
    }
    results.push({ step: step.id, detail });
    const at = nowIso(rt.now());
    await ctx.state.update(id, (r) => {
      r.cleanup ??= {
        prNumber: published?.prNumber ?? null,
        mergeCommit,
        mergeObservedAt: nowIso(rt.now()),
        steps: {},
        completedAt: null,
      };
      r.cleanup.steps[step.id] = { at, detail };
      if (step.id === "mark-cleaned") {
        r.cleanedAt = at;
        r.cleanup.completedAt = at;
      }
    });
  }
  return {
    result: {
      initiative: id,
      executed: true,
      actions,
      stepIds,
      steps: results,
      authorization,
      ...accepted,
    },
  };
}

/** A merge of the base branch into the pull request after publication: `commit` merged `base`. */
type BaseUpdate = { commit: string; base: string };

/** More base updates than any pull request plausibly gets: a bound on the walk, not a policy. */
const MAX_BASE_UPDATES = 100;

/**
 * The merged head differs from the published commit: accepted only when every commit after the
 * published head is a base update, the merge GitHub's "Update branch" adds. Walking first parents
 * from the merged head down to the published commit, each commit must be a merge of exactly two
 * parents whose first parent descends from the published commit and whose second parent is
 * on the base branch as it was before this pull request merged (`base`: the merge commit's first
 * parent, from the base fetched for this check), and its tree must be exactly the
 * clean merge of those parents: a merge that resolved a conflict or added a change is refused, so
 * nothing reaches the base that was not published, verified or already on the base.
 *
 * Returns the base updates, oldest first. Refuses with `stale` otherwise.
 */
function acceptBaseUpdates(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  pr: { prNumber: number; branch: string; published: string; merged: string; base: string },
): BaseUpdate[] {
  const { rt, repo } = ctx;
  const { remote, baseBranch } = trusted.repository;
  const refuse = (message: string, detail: Record<string, unknown> = {}): never =>
    fail("stale", `the merged head is not the published one: ${message}`, {
      merged: pr.merged,
      published: pr.published,
      ...detail,
    });
  const has = (sha: string) => gitOk(rt, repo.root, ["cat-file", "-e", `${sha}^{commit}`]);
  const isAncestor = (a: string, b: string) =>
    gitOk(rt, repo.root, ["merge-base", "--is-ancestor", a, b]);
  // A merge commit's head is on the base already; a squash or rebase merge's is fetched.
  for (const ref of [`refs/pull/${pr.prNumber}/head`, `refs/heads/${pr.branch}`]) {
    if (has(pr.merged)) break;
    gitRun(rt, repo.root, ["fetch", "--quiet", "--no-tags", remote, ref]);
  }
  if (!has(pr.merged)) refuse("the merged head cannot be fetched to check it");
  if (!has(pr.published) || !isAncestor(pr.published, pr.merged))
    refuse("the merged head does not contain the published commit");

  const updates: BaseUpdate[] = [];
  let commit = pr.merged;
  while (commit !== pr.published) {
    if (updates.length >= MAX_BASE_UPDATES)
      refuse(`more than ${MAX_BASE_UPDATES} commits after the published head`);
    const [, ...parents] = git(rt, repo.root, ["rev-list", "--parents", "-n", "1", commit]).split(
      " ",
    );
    const [first, second] = parents as [string, string];
    if (parents.length !== 2)
      refuse(`${commit} after the published head is not a merge of the base branch`, {
        commit,
        parents: parents.length,
      });
    if (!isAncestor(pr.published, first))
      refuse(`${commit} does not merge into the published head`, { commit, firstParent: first });
    if (!isAncestor(second, pr.base))
      refuse(`${commit} merges commits that are not on ${baseBranch}`, {
        commit,
        secondParent: second,
        base: pr.base,
      });
    // The clean merge of the two parents; a conflict (exit 1) or a different tree is new content.
    const clean = gitRun(rt, repo.root, ["merge-tree", "--write-tree", first, second]);
    const tree = git(rt, repo.root, ["rev-parse", `${commit}^{tree}`]);
    if (clean.status !== 0 || clean.stdout.split("\n")[0]?.trim() !== tree)
      refuse(
        clean.status === 1
          ? `${commit} resolves a merge conflict`
          : `${commit} is not the clean merge of its parents`,
        { commit },
      );
    updates.push({ commit, base: second });
    commit = first;
  }
  return updates.reverse();
}

async function requireResolvedWrites(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  record: InitiativeRecord,
): Promise<void> {
  if (record.operations.length === 0) return;
  const gh = ctx.github(trusted);
  const open: string[] = [];
  for (const opId of record.operations) {
    const op = await gh.ledger.get(opId).catch(githubError);
    if (op && ["reserved", "sending", "indeterminate"].includes(op.state)) open.push(opId);
  }
  if (open.length > 0)
    fail(
      "ambiguous",
      "writes of this initiative are unresolved; run comforge recover before cleanup",
      {
        operations: open,
      },
    );
}

/** The recorded checkout is this initiative's own, disposable clone, with nothing unpublished. */
function checkIsolatedClone(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  record: InitiativeRecord,
  delivered: string | null,
  merged: string | null,
): void {
  const { rt } = ctx;
  const checkout = record.checkout;
  // A checkout made under a host policy is removed only under that same policy.
  if (record.hostCheckoutParent && record.hostCheckoutParent !== ctx.host.checkoutParent)
    fail(
      "conflict",
      "the checkout was created under a host checkout parent this caller does not hold",
      {
        checkout,
        hostCheckoutParent: record.hostCheckoutParent,
      },
    );
  const parent = record.hostCheckoutParent ?? checkoutParent(trusted, ctx.repo.root);
  // Real paths: Git reports the top level through symlinks (a temporary directory, for example).
  const real = (p: string) => (existsSync(p) ? realpathSync(p) : path.resolve(p));
  if (path.dirname(real(checkout)) !== real(parent))
    fail(
      "conflict",
      "the recorded checkout is not under the checkout parent; refusing to remove it",
      {
        checkout,
        parent,
      },
    );
  const top = git(rt, checkout, ["rev-parse", "--show-toplevel"]);
  if (real(top) !== real(checkout))
    fail("conflict", "the recorded checkout is not a repository root; refusing to remove it");
  const dirty = git(rt, checkout, ["status", "--porcelain", "--untracked-files=normal"]);
  if (dirty)
    fail("dirty-checkout", "the checkout has uncommitted changes", {
      changes: dirty.split("\n").slice(0, 20),
    });
  if (git(rt, checkout, ["stash", "list"]))
    fail("dirty-checkout", "the checkout has stashes; keep or drop them first");
  const worktrees = git(rt, checkout, ["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((l) => l.startsWith("worktree "));
  if (worktrees.length > 1)
    fail("dirty-checkout", "the checkout has other worktrees", { worktrees: worktrees.length });
  const head = git(rt, checkout, ["rev-parse", "HEAD"]);
  // The checkout may have pulled the accepted base-update merges; nothing beyond them.
  if (delivered && head !== delivered && head !== merged)
    fail("dirty-checkout", "the checkout has commits that were never published", {
      head,
      published: delivered,
    });
  const { remote, baseBranch } = trusted.repository;
  const base = gitRun(rt, checkout, [
    "rev-parse",
    "--verify",
    `refs/remotes/${remote}/${baseBranch}`,
  ]);
  const kept = (tip: string) =>
    [delivered, merged].some(
      (head) => head !== null && gitOk(rt, checkout, ["merge-base", "--is-ancestor", tip, head]),
    ) ||
    (base.status === 0 &&
      gitOk(rt, checkout, ["merge-base", "--is-ancestor", tip, base.stdout.trim()]));
  const unpublished = git(rt, checkout, [
    "for-each-ref",
    "--format=%(refname:short) %(objectname)",
    "refs/heads",
  ])
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(" ") as [string, string])
    .filter(([, tip]) => !kept(tip))
    .map(([name]) => name);
  if (unpublished.length > 0)
    fail("dirty-checkout", "the checkout has branches with unpublished commits", {
      branches: unpublished,
    });
}

function runCleanupStep(
  ctx: CommandContext,
  trusted: ComforgeConfig,
  record: InitiativeRecord,
  step: string,
  delivered: string | null,
  merged: string | null,
): string {
  const { rt, repo } = ctx;
  const { remote, baseBranch } = trusted.repository;
  if (step === "remove-checkout") {
    ctx.host.remove(record.checkout);
    return `removed ${record.checkout}`;
  }
  if (step === "delete-remote-branch") {
    const line = git(rt, repo.root, ["ls-remote", remote, `refs/heads/${record.branch}`]);
    if (!line) return "already absent";
    // The lease: deleted only while the remote branch is exactly the merged head (the published
    // commit, or its accepted base-update merges).
    git(rt, repo.root, [
      "push",
      "--quiet",
      "--no-verify",
      `--force-with-lease=refs/heads/${record.branch}:${merged}`,
      remote,
      `:refs/heads/${record.branch}`,
    ]);
    return `deleted at ${merged}`;
  }
  if (step === "delete-local-branch") {
    const tip = gitRun(rt, repo.root, ["rev-parse", "--verify", `refs/heads/${record.branch}`]);
    if (tip.status !== 0) return "absent";
    const at = tip.stdout.trim();
    if (at !== delivered && at !== merged) return `kept: at ${at}, not the published commit`;
    if (git(rt, repo.root, ["rev-parse", "--abbrev-ref", "HEAD"]) === record.branch)
      return "kept: checked out in the primary";
    git(rt, repo.root, ["branch", "--quiet", "-D", record.branch]);
    return `deleted at ${at}`;
  }
  if (step === "fast-forward-primary") {
    if (git(rt, repo.root, ["rev-parse", "--abbrev-ref", "HEAD"]) !== baseBranch)
      return `skipped: the primary is not on ${baseBranch}`;
    if (git(rt, repo.root, ["status", "--porcelain", "--untracked-files=no"]))
      return "skipped: the primary has local changes";
    const base = fetchBase(rt, repo.root, trusted);
    const head = git(rt, repo.root, ["rev-parse", "HEAD"]);
    if (head === base) return "up to date";
    if (!gitOk(rt, repo.root, ["merge-base", "--is-ancestor", head, base]))
      return `skipped: the primary's ${baseBranch} has its own commits`;
    git(rt, repo.root, ["merge", "--quiet", "--ff-only", base]);
    return `fast-forwarded to ${base}`;
  }
  if (step.startsWith("after:")) {
    const command = trusted.cleanup.after.find((c) => `after:${c.name}` === step);
    if (!command) return "skipped: no longer configured";
    const r = rt.run(command.run[0] as string, command.run.slice(1), {
      cwd: repo.root,
      env: childEnv(rt.env, { dropCredentials: credentialVariables(trusted) }),
      timeoutMs: trusted.validation.timeoutSeconds * 1000,
    });
    if (r.status !== 0)
      throw new Error(`${command.name} exited ${r.status}: ${r.stderr.trim().slice(-300)}`);
    return "ok";
  }
  if (step === "mark-cleaned") return "cleaned";
  throw new Error(`unknown cleanup step ${step}`);
}
