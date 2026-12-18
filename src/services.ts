import { complete, deliver, publish, recover } from "./commands/delivery.ts";
import {
  adoptSpecification,
  advisoryReviews,
  artifact,
  issueComments,
  publishComment,
  publishReview,
  publishSpecification,
  pullRequests,
} from "./commands/governance.ts";
import {
  adopt,
  brief,
  type CommandResult,
  cleanup,
  revise,
  start,
  status,
  verify,
} from "./commands/lifecycle.ts";
import { migrate } from "./commands/migrate.ts";
import { report } from "./commands/report.ts";
import { tdd } from "./commands/tdd.ts";
import { type ContextOptions, openContext } from "./context.ts";
import { CliError, ERROR_CODES, type ErrorCode, EXIT, type ExitStatus } from "./errors.ts";
import type { Repository } from "./repository.ts";
import type { Runtime } from "./runtime.ts";
import type { DeliveryAttempt, ProvisionStep, Validation } from "./state.ts";

/**
 * R10: the lifecycle as callable services, for embedders such as a future MCP server.
 *
 * Every dependency is injected: the runtime (environment, clock, `fetch`, child processes),
 * the repository, the credential provider, the initiative store and write ledger, and a
 * cancellation signal. A service never exits the process, never prints, never reads
 * `process.cwd()` or `process.env`, never changes the working directory or the environment,
 * and keeps no credential beyond the call. It returns a typed value or a structured error
 * with the same stable codes and exit classes the CLI uses; the CLI is a thin layer that
 * prints exactly these values (`runCommand`).
 *
 * Authorization is unchanged: writes still need the trusted configuration's authorization
 * (owner grants or operator mode). A service caller cannot authorize itself by calling.
 */

export interface LifecycleServicesOptions extends ContextOptions {
  runtime: Runtime;
  /** Required here (unlike the CLI): a service never discovers its repository from a cwd. */
  repository: Repository;
}

export type ServiceError = {
  code: ErrorCode | "internal";
  message: string;
  detail: Record<string, unknown>;
  exit: ExitStatus;
};
export type ServiceResult<T> =
  | { ok: true; value: T; exit: ExitStatus }
  | { ok: false; error: ServiceError };

export interface StartResult {
  initiative: string;
  branch: string;
  checkout: string;
  base: { remote: string; branch: string; sha: string };
  specification: { issueNumber: number; digest: string } | null;
  provisioned: string[];
  provisioning: ProvisionStep[];
  primaryCheckout: { untouched: boolean; trackedChanges: number; untrackedFiles: number };
  /** Present from attempt 2 on (`reopen`); a first attempt omits it. */
  attempt?: number;
}
export interface ReviseResult {
  initiative: string;
  checkout: string;
  pullRequest: number;
  reviewedHead: string;
  checkoutHead: string;
  checkoutCreated: boolean;
  relation: "in-sync" | "behind" | "ahead";
  fastForwarded: boolean;
  unpublishedCommits: number;
  baseDivergence: { base: string; commitsBehindBase: number };
}
export type VerifyResult = Validation & { initiative: string; note?: string; kept?: string };
export interface DeliverResult {
  initiative: string;
  executed: boolean;
  delivery: "planned" | "complete" | "incomplete";
  attempt?: number;
  pullRequest?: number | null;
  failedStage?: string;
  stages: Record<string, unknown>;
  error?: { code?: string; message: string; detail?: unknown };
}
/** Commands whose result shape is open-ended evidence (plans, GitHub read-backs). */
export type EvidenceResult = Record<string, unknown>;

/**
 * A service caller cannot hand in an authorization: it is always established from the trusted
 * configuration (and a grant file for owner grants) inside the call. The commands' internal
 * `authorized` option (deliver authorizing a whole delivery once) is not part of this API.
 */
export type NoSelfAuthorization<O> = Omit<O, "authorized">;

export interface LifecycleServices {
  start(options: Parameters<typeof start>[1]): Promise<ServiceResult<StartResult>>;
  /** Adopts an existing pull request in place as an initiative (dry run unless `execute`). */
  adopt(options: Parameters<typeof adopt>[1]): Promise<ServiceResult<EvidenceResult>>;
  revise(options: Parameters<typeof revise>[1]): Promise<ServiceResult<ReviseResult>>;
  status(options: Parameters<typeof status>[1]): Promise<ServiceResult<EvidenceResult>>;
  /** One initiative's resume essentials in one read (0.10.0); `status` keeps the history. */
  brief(options: Parameters<typeof brief>[1]): Promise<ServiceResult<EvidenceResult>>;
  verify(options: Parameters<typeof verify>[1]): Promise<ServiceResult<VerifyResult>>;
  publish(
    options: NoSelfAuthorization<Parameters<typeof publish>[1]>,
  ): Promise<ServiceResult<EvidenceResult>>;
  complete(
    options: NoSelfAuthorization<Parameters<typeof complete>[1]>,
  ): Promise<ServiceResult<EvidenceResult>>;
  deliver(options: Parameters<typeof deliver>[1]): Promise<ServiceResult<DeliverResult>>;
  recover(options: Parameters<typeof recover>[1]): Promise<ServiceResult<EvidenceResult>>;
  cleanup(options: Parameters<typeof cleanup>[1]): Promise<ServiceResult<EvidenceResult>>;
  migrate(options: Parameters<typeof migrate>[1]): Promise<ServiceResult<EvidenceResult>>;
  /** Publishes (or replays) a specification issue; owner-grant needs a publish-specification grant. */
  publishSpecification(
    options: Parameters<typeof publishSpecification>[1],
  ): Promise<ServiceResult<EvidenceResult>>;
  /** Adopts an existing hand-written issue, in place, as a ticket's specification (dry run first). */
  adoptSpecification(
    options: Parameters<typeof adoptSpecification>[1],
  ): Promise<ServiceResult<EvidenceResult>>;
  /** Publishes an advisory review comment bound to the reviewed head; never a native review. */
  /** Publishes (or replays) a discussion comment on a published specification issue (0.6.0). */
  publishComment(
    options: Parameters<typeof publishComment>[1],
  ): Promise<ServiceResult<Record<string, unknown>>>;
  publishReview(
    options: Parameters<typeof publishReview>[1],
  ): Promise<ServiceResult<EvidenceResult>>;
  issueComments(
    options: Parameters<typeof issueComments>[1],
  ): Promise<ServiceResult<EvidenceResult>>;
  pullRequests(options: Parameters<typeof pullRequests>[1]): Promise<ServiceResult<EvidenceResult>>;
  advisoryReviews(
    options: Parameters<typeof advisoryReviews>[1],
  ): Promise<ServiceResult<EvidenceResult>>;
  artifact(options: Parameters<typeof artifact>[1]): Promise<ServiceResult<EvidenceResult>>;
  /**
   * Observes, generates, manifests or verifies an initiative's report. Local files in the
   * checkout only; never a publication and never an approval.
   */
  report(options: Parameters<typeof report>[1]): Promise<ServiceResult<EvidenceResult>>;
  /**
   * The test-driven cycle of an initiative started with a TDD policy: status, begin, red, green,
   * refactor, reset, exception. RED and GREEN execute the pinned runner; local state only.
   */
  tdd(options: Parameters<typeof tdd>[1]): Promise<ServiceResult<EvidenceResult>>;
}

export type { DeliveryAttempt };

/** A thrown command error as a value; anything that is not a CliError is `internal`. */
export function toServiceError(error: unknown): ServiceError {
  if (error instanceof CliError)
    return { code: error.code, message: error.message, detail: error.detail, exit: error.exit };
  return {
    code: "internal",
    message: error instanceof Error ? error.message : String(error),
    detail: {},
    exit: EXIT.failed,
  };
}

/** The lifecycle actions whose refusals are audited (revision 2, R9). */
export const AUDITED_COMMANDS = [
  "start",
  "adopt",
  "revise",
  "verify",
  "publish",
  "complete",
  "deliver",
  "recover",
  "cleanup",
  "migrate",
  "tdd",
] as const;
export type AuditedCommand = (typeof AUDITED_COMMANDS)[number];

export function createLifecycleServices(options: LifecycleServicesOptions): LifecycleServices {
  const { runtime, ...context } = options;
  /**
   * Revision 2 (R9): a refused or failed action of a known initiative is recorded at this
   * boundary, for every caller (the CLI and embedders). Only actions that act are audited; a usage
   * error or an unknown initiative is not. The audit never fails the call it describes.
   */
  const auditFailure = async (
    name: AuditedCommand | undefined,
    o: unknown,
    failure: ServiceError,
    resolved: string | undefined,
  ) => {
    // The initiative the command itself resolved (whatever names its target: an id, a pull
    // request, a result); else the id the caller gave, which records nothing when unknown.
    if (!name || failure.code === "usage" || (failure.code === "not-found" && !resolved)) return;
    const id =
      resolved ??
      (o && typeof o === "object"
        ? ((o as { id?: unknown }).id ?? (o as { initiative?: unknown }).initiative)
        : undefined);
    if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,99}$/.test(id)) return;
    const outcome =
      failure.exit === EXIT.refused
        ? "refused"
        : failure.exit === EXIT.incomplete
          ? "incomplete"
          : "failed";
    try {
      await openContext(runtime, context).state.recordAudit(id, {
        command: name,
        code: Object.hasOwn(ERROR_CODES, failure.code) ? failure.code : "internal",
        outcome,
        at: new Date(runtime.now()).toISOString(),
      });
    } catch {
      // The audit is evidence about the call; its own failure is not the call's.
    }
  };
  // A fresh context per call: no state, credential or GitHub access is shared between calls.
  const call =
    <O, T>(
      command: (ctx: ReturnType<typeof openContext>, o: O) => Promise<CommandResult>,
      name?: AuditedCommand,
    ) =>
    async (o: O): Promise<ServiceResult<T>> => {
      let ctx: ReturnType<typeof openContext> | null = null;
      try {
        ctx = openContext(runtime, context);
        // Stripped at run time too: a JavaScript caller is not held by the types.
        const safe =
          o !== null && typeof o === "object" && "authorized" in o
            ? (({ authorized: _ignored, ...rest }) => rest)(o as Record<string, unknown>)
            : o;
        const { result, exit = EXIT.ok } = await command(ctx, safe as O);
        return { ok: true, value: result as T, exit: exit as ExitStatus };
      } catch (error) {
        const failure = toServiceError(error);
        await auditFailure(name, o, failure, ctx?.resolvedInitiative);
        return { ok: false, error: failure };
      }
    };
  return {
    start: call(start, "start"),
    adopt: call(adopt, "adopt"),
    revise: call(revise, "revise"),
    status: call(status),
    brief: call(brief),
    verify: call(verify, "verify"),
    publish: call(publish, "publish"),
    complete: call(complete, "complete"),
    deliver: call(deliver, "deliver"),
    recover: call(recover, "recover"),
    cleanup: call(cleanup, "cleanup"),
    migrate: call(migrate, "migrate"),
    publishSpecification: call(publishSpecification),
    adoptSpecification: call(adoptSpecification),
    publishReview: call(publishReview),
    publishComment: call(publishComment),
    issueComments: call(issueComments),
    pullRequests: call(pullRequests),
    advisoryReviews: call(advisoryReviews),
    artifact: call(artifact),
    report: call(report),
    tdd: call(tdd, "tdd"),
  };
}
