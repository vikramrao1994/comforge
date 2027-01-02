/**
 * Owner-grant artifact attachments (`publish-artifacts`): the digest a grant binds and the
 * verified live state it is checked against. Kept apart from `commands/artifacts.ts` so these
 * exports carry no type of the optional `@comforge/artifacts` package: a consumer that does not
 * install it still type-checks against the CLI's declarations.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "@comforge/core";
import { readSpecificationIssue } from "@comforge/github";
import {
  type Authorized,
  authorizeGovernanceWrite,
  commandGrantTemplate,
} from "./authorization.ts";
import type { ComforgeConfig } from "./config.ts";
import { openContext } from "./context.ts";
import { fail } from "./errors.ts";
import { githubError } from "./github.ts";
import { specificationProtocol } from "./protocols.ts";
import { establish, type Repository } from "./repository.ts";
import type { Runtime } from "./runtime.ts";

/** An attachment's destination (structurally `@comforge/artifacts`' `Target`). */
export interface BatchTarget {
  kind: "issue" | "pull-request";
  number: number;
}

/** One planned file, as the exchange's dry run reports it (its `PlannedFile`). */
export interface BatchFile {
  id: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  provider: string;
  access: string;
  deletable: boolean;
}

/** The schema of the digest a `publish-artifacts` grant binds (`batch`). */
export const ARTIFACT_BATCH_SCHEMA = "comforge-artifact-batch/v1";

/**
 * The digest of one exact attachment: destination, operation, publication options and every
 * planned file (name, type, size, SHA-256, storage and visibility). Recomputed from the plan at
 * execution, so changed bytes, an added file or a different storage is a different batch.
 */
export function artifactBatchDigest(
  repository: string,
  target: BatchTarget,
  request: {
    purpose: string;
    commit: string | null;
    note?: string | undefined;
    expiresAt: string | null;
    supersedes: string | null;
    native: boolean;
    deletable: boolean;
    audience: "writers" | "readers";
  },
  plan: { operation: string; files: readonly BatchFile[] },
): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        schema: ARTIFACT_BATCH_SCHEMA,
        repository,
        target: { kind: target.kind, number: target.number },
        operation: plan.operation,
        purpose: request.purpose,
        commit: request.commit,
        note: request.note ?? null,
        expiresAt: request.expiresAt,
        supersedes: request.supersedes,
        native: request.native,
        deletable: request.deletable,
        audience: request.audience,
        files: plan.files.map((f) => ({
          id: f.id,
          filename: f.filename,
          mime: f.mime,
          bytes: f.bytes,
          sha256: f.sha256,
          provider: f.provider,
          access: f.access,
          deletable: f.deletable,
        })),
      }),
    )
    .digest("hex");
}

/** A grant's claimed ticket and issue, read only to know what to verify; core checks the signature. */
function grantClaims(file: string): { ticket: string; issue: number } | null {
  try {
    const g = (JSON.parse(readFileSync(file, "utf8")) as { grant?: Record<string, unknown> }).grant;
    return typeof g?.ticket === "string" && typeof g.issue === "number"
      ? { ticket: g.ticket, issue: g.issue }
      : null;
  } catch {
    return null;
  }
}

/** The specification issue a pull request names in its body ("Specification: #N"), unverified. */
function specificationHint(body: string): number | null {
  const m = /Specification:\s*#(\d{1,9})\b/.exec(body);
  return m ? Number(m[1]) : null;
}

/**
 * The owner-grant side of an attachment: verified live state for `publish-artifacts`. An issue
 * target must be a published, unmodified specification; a pull request must be open and on the
 * branch of the grant's ticket, whose specification issue is verified the same way. A dry run
 * returns the unsigned template; an execution returns the spent authorization.
 */
export async function artifactAttachGrant(
  rt: Runtime,
  repo: Repository | null,
  trusted: ComforgeConfig,
  target: BatchTarget,
  batch: string,
  options: { execute: boolean; grantFile?: string },
): Promise<{
  template?: Record<string, unknown> | null;
  authorization?: Authorized;
  reason?: string;
}> {
  const ctx = openContext(rt, repo ? { repository: repo } : {});
  // The caller read it from the trusted base: `artifacts attach` here, the host's own binding over MCP.
  const evidence = ctx.github(establish(trusted)).evidence;
  const spec = specificationProtocol(trusted);
  if (!spec)
    return fail("config-invalid", "owner-grant artifact writes need a specification section");
  const branchOf = (ticket: string) => `${trusted.tickets.branchPrefix}${ticket.toLowerCase()}`;
  let pr: { number: number; headSha: string; open: boolean; merged: boolean } | undefined;
  let branch: string | undefined;
  let issue: number | null;
  let claimedTicket: string | null = null;
  if (target.kind === "issue") issue = target.number;
  else {
    const p = await evidence.getPullRequest(target.number).catch(githubError);
    pr = { number: p.number, headSha: p.head.sha, open: p.state === "open", merged: p.merged };
    branch = p.head.ref;
    const claims = options.grantFile ? grantClaims(options.grantFile) : null;
    issue = options.execute ? (claims?.issue ?? null) : specificationHint(p.body.text ?? "");
    claimedTicket = claims?.ticket ?? null;
  }
  if (issue === null)
    return options.execute
      ? fail("authorization-required", "the grant names no specification issue")
      : {
          template: null,
          reason:
            "the pull request names no specification issue (Specification: #N); attach to the specification issue, or use operator mode",
        };
  const read = await readSpecificationIssue(evidence, spec, issue).catch(githubError);
  const verification = read.verification;
  if (!verification) {
    if (options.execute) return fail("conflict", `#${issue} is not a published specification`);
    return { template: null, reason: `#${issue} is not a published specification` };
  }
  if (!options.execute) {
    if (target.kind === "pull-request" && branch !== branchOf(verification.ticketId))
      return {
        template: null,
        reason: `the pull request is not on ${branchOf(verification.ticketId)}, the branch of ${verification.ticketId}`,
      };
    return {
      template: commandGrantTemplate(trusted, {
        ticket: verification.ticketId,
        issue,
        specDigest: verification.digest,
        scope: {
          command: "publish-artifacts",
          target: { kind: target.kind, number: target.number },
          batch,
        },
        now: rt.now(),
      }),
    };
  }
  const authorization = await authorizeGovernanceWrite(ctx, trusted, {
    ...(options.grantFile ? { grantFile: options.grantFile } : {}),
    // The retry of an uncertain attachment is the same operation: it reconciles, never resends.
    reuse: batch,
    context: {
      command: "publish-artifacts",
      ticket: claimedTicket ?? verification.ticketId,
      issue,
      specification: verification,
      ...(pr ? { pullRequest: pr } : {}),
      ...(branch !== undefined ? { branch } : {}),
      artifacts: { target: { kind: target.kind, number: target.number }, batch },
    },
  });
  return { authorization };
}
