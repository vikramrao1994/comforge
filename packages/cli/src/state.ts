import path from "node:path";
import { isLedgerError, type Ledger, LedgerError } from "@comforge/ledger";
import { createFileLedger, type FileLedger } from "@comforge/ledger/file";
import type { PolicyApproval } from "./authorization.ts";
import { CliError, fail } from "./errors.ts";
import type { excusals, TddReason, TddState } from "./tdd/policy.ts";

/**
 * Local state, outside every committed artifact: `<git common dir>/comforge/`. Each
 * initiative is one versioned record in the `initiatives` namespace of a @comforge/ledger
 * file ledger, so concurrent commands on one machine update it by compare-and-swap and a
 * crash leaves the last complete version. The GitHub write ledger lives beside it, in the
 * namespace the trusted configuration names. Nothing here is a credential.
 */

export const INITIATIVE_SCHEMA = "comforge-initiative/v1";
const INDEX_ID = "comforge-initiative-index";

export interface Validation {
  commit: string;
  tree: string;
  /** UNAVAILABLE: the environment could not run validation (not a test failure). */
  status: "PASS" | "FAIL" | "UNAVAILABLE";
  at: string;
  commands: { name: string; exitStatus: number | null; timedOut: boolean; durationMs: number }[];
  /** Validated in a fresh clone of the exact commit (verification.snapshot). */
  snapshot?: boolean;
  /** Optional commands requested with --with. */
  optional?: string[];
  /** Issue #206: checks deferred to the owner (`verify --defer`): not run. */
  deferred?: string[];
  /** The configured summary artifact, as read after the commands ran. */
  summary?: { path: string; sha256: string; bytes: number; content: unknown } | null;
  /** Why the status is UNAVAILABLE. */
  reason?: string;
  /** "host": the embedder's trusted validation policy ran instead of the configuration's. */
  policy?: "host";
  /**
   * The commits the trailer check covered (cli 0.26.1+): those after `from` that are not on the
   * trusted base branch at `baseTip`, fetched from the remote at verification time. `baseTip` is
   * null when the base could not be read; then every commit after `from` counted, and `reason`
   * says why.
   */
  trailerRange?: { from: string; baseTip: string | null; reason?: string };
  /** The security check of verification.security, bound to the base and head it judged. */
  security?: {
    outcome: "pass" | "fail" | "incomplete" | "skipped";
    base: string;
    head: string;
    policy: { path: string; digest: string; source: string };
    blocking: number;
    /** Rule type of each finding (absent in records written before 0.20.0). */
    findings: {
      id: string;
      rule: string;
      type?: string;
      code: string;
      path?: string;
      status: string;
    }[];
    reportSha256: string;
    /** Every blocking finding is a policy-change finding, so the owner may accept them. */
    policyChangeOnly?: boolean;
    /**
     * The owner's acceptance of the policy-change findings for this exact head: a rationale
     * (evidence) and the authority that accepted it (an owner grant, or the operator).
     */
    approval?: PolicyApproval & { findings: string[] };
  };
  /**
   * Final TDD verification of this commit (workflow.tdd): the findings that keep the cycles'
   * evidence from covering it. In enforce mode any finding makes the result FAIL.
   */
  tdd?: {
    mode: "observe" | "enforce";
    policyDigest: string;
    cycles: number;
    /** Work let through without test-first evidence, with its authority: never counted as verified. */
    excused?: ReturnType<typeof excusals>;
    findings: { reason: TddReason; message: string }[];
  };
}

/** One provisioning step: a configured command and what it reported (verification evidence). */
export interface ProvisionStep {
  command: string;
  /** From the command's `comforge-provision-result/v1` file, when it wrote one. */
  steps: { name: string; detail: string; digest?: string }[];
}

/**
 * A host-adapter write. `sending` is written before the command runs; the outcome is decided by
 * what GitHub then shows, never by the adapter's exit status alone. A later run that finds a
 * `sending` entry (the process died) reconciles it from GitHub before doing anything.
 */
export interface HostOperation {
  kind: "pulls:ready" | "pulls:assign";
  prNumber: number;
  head: string;
  /** The assignee, for pulls:assign. */
  login?: string;
  state: "sending" | "succeeded" | "not-applied";
  at: string;
  detail: string;
}

/** One run of `deliver --execute`, recorded before its first remote side effect. */
export interface DeliveryAttempt {
  attempt: number;
  head: string;
  startedAt: string;
  finishedAt: string | null;
  /** `running` until it ends; `uncertain` when it stopped where a write may have happened. */
  outcome: "running" | "complete" | "incomplete" | "uncertain";
  stages: string[];
  failedStage: string | null;
}

/** Cleanup steps already done, so an interrupted cleanup resumes instead of repeating them. */
export interface CleanupJournal {
  prNumber: number | null;
  mergeCommit: string | null;
  /** cli 0.24.0: when cleanup first recorded the merge it verified (absent before). */
  mergeObservedAt?: string;
  steps: Record<string, { at: string; detail: string }>;
  completedAt: string | null;
}
export interface Publication {
  commit: string;
  prNumber: number;
  url: string;
  at: string;
}
export interface Completion {
  commit: string;
  issueNumber: number;
  commentId: number;
  completionDigest: string;
  outcome: string;
  prNumber: number | null;
  at: string;
}

export interface InitiativeRecord {
  schema: typeof INITIATIVE_SCHEMA;
  operationId: string;
  version: number;
  ticket: string;
  phase: string | null;
  branch: string;
  checkout: string;
  primary: string;
  base: { remote: string; branch: string; sha: string };
  /** SHA-256 of the trusted configuration sections at `base.sha`. */
  trustedConfig: string;
  specification: { issueNumber: number; digest: string } | null;
  validations: Validation[];
  revisions: { prNumber: number; reviewedHead: string; at: string }[];
  publications: Publication[];
  completions: Completion[];
  /** Ids of GitHub write operations made for this initiative (see `recover`). */
  operations: string[];
  /** Owner grants this initiative used: an attempt each, at most the grant's maxAttempts. */
  grantUses?: {
    grantId: string;
    envelopeDigest: string;
    head: string;
    command: string;
    at: string;
  }[];
  cleanedAt: string | null;
  /** cli 0.24.0: when `start` created this attempt; absent in records written before it. */
  startedAt?: string;
  /**
   * The revision whose committed configuration governs this initiative when it is not
   * `base.sha` (an initiative imported by `migrate`, whose base predates the configuration).
   */
  trustedConfigRevision?: string;
  /** Set by `migrate`: where the record came from, exactly. */
  migratedFrom?: {
    format: string;
    directory: string;
    file: string;
    sha256: string;
    importedAt: string;
    /** Set by `migrate --rollback`; the record is then refused and may be imported again. */
    retiredAt?: string;
  };
  provisioning?: ProvisionStep[];
  deliveries?: DeliveryAttempt[];
  /** Writes made through a host adapter (gh), recorded before they run and settled by reading GitHub. */
  hostOperations?: HostOperation[];
  cleanup?: CleanupJournal;
  /**
   * cli 0.24.0 (issue #175 revision, R4): what the lifecycle observed outside its own writes,
   * recorded once each. `merge`: the pull request merged at its published head and reached the
   * base, observed (and verified) without running cleanup.
   */
  observations?: { merge?: { at: string; prNumber: number; headSha: string } };
  /** Set when the checkout was created under a host policy's checkout parent (not checkout.parent). */
  hostCheckoutParent?: string;
  /**
   * Set by `adopt`: this initiative governs an existing pull request in place. Its branch is the
   * pull request's own (externally owned: cleanup never deletes it), and everything up to
   * `adoptedHead` was made outside the lifecycle. Only later verification, evidence and delivery
   * are governed; nothing before the adoption is represented as governed.
   */
  adoption?: Adoption;
  /** The attempt this record is on: absent = 1. A cleaned initiative reopened by start is 2, … */
  attempt?: number;
  /** Earlier attempts of a reopened initiative, each exactly as it ended (append-only). */
  attempts?: ArchivedAttempt[];
  /**
   * The test-driven development policy pinned at start and its cycles (workflow.tdd). Absent when
   * the initiative runs with TDD off, so records written before it existed read unchanged.
   */
  tdd?: TddState;
}

export interface Adoption {
  pullRequest: number;
  url: string;
  headRef: string;
  /** The pull request head bound at adoption (`--expect-head`): the governance boundary. */
  adoptedHead: string;
  /** Where the adopted work forks from the base branch. */
  mergeBase: string;
  /** `mergeBase..adoptedHead`: commits made outside the lifecycle, never re-labelled. */
  ungovernedCommits: number;
  /** The pull request description at adoption, kept below the governed summary on publish. */
  originalBody: string;
  actor: string | null;
  at: string;
}

/** One finished attempt of an initiative, kept verbatim when start reopens it. */
export interface ArchivedAttempt {
  attempt: number;
  archivedAt: string;
  record: Omit<InitiativeRecord, "attempts" | "grantUses" | "version" | "schema">;
}

interface IndexRecord {
  schema: "comforge-initiative-index/v1";
  operationId: typeof INDEX_ID;
  version: number;
  ids: string[];
}

/**
 * cli 0.24.0 (issue #175, owner revision 2, R9): what refused or failed lifecycle actions an
 * initiative met, kept apart from the initiative's own record (which a refusal never changes).
 * Closed codes only: the command, the error code and the outcome, with when and how often. No
 * message, detail or anything the caller supplied. Bounded; a repeat of the same kind is counted.
 */
export const AUDIT_SCHEMA = "comforge-initiative-audit/v1";
export const MAX_AUDIT_ENTRIES = 100;
export interface AuditEntry {
  command: string;
  code: string;
  outcome: "refused" | "failed" | "incomplete";
  /** The first time this kind was met in a row, and the last. */
  at: string;
  lastAt: string;
  count: number;
}
interface AuditRecord {
  schema: typeof AUDIT_SCHEMA;
  operationId: string;
  version: number;
  initiative: string;
  entries: AuditEntry[];
}
const auditId = (id: string) => `audit.${id}`;

export type StoredRecord = InitiativeRecord | IndexRecord | AuditRecord;

export const stateDir = (commonDir: string) => path.join(commonDir, "comforge");

function wrap<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((error: unknown) => {
    if (error instanceof CliError) throw error;
    if (isLedgerError(error))
      throw new CliError("ledger", `local state is unusable: ${error.message}`, {
        code: (error as LedgerError).code,
        ...(error as LedgerError).detail,
      });
    throw error;
  });
}

export interface StateStore {
  get(id: string): Promise<InitiativeRecord | null>;
  create(
    record: Omit<InitiativeRecord, "version" | "schema" | "operationId">,
    id: string,
  ): Promise<InitiativeRecord>;
  /** Applies `change` by compare-and-swap, retrying on a concurrent update. */
  update(id: string, change: (record: InitiativeRecord) => void): Promise<InitiativeRecord>;
  list(): Promise<InitiativeRecord[]>;
  /** cli 0.24.0: the initiative's refusal audit, oldest first (empty when none). */
  audit(id: string): Promise<AuditEntry[]>;
  /**
   * cli 0.24.0: records a refused or failed action of an initiative that exists (nothing for an
   * unknown one). A repeat of the newest kind within a minute is counted, not added.
   */
  recordAudit(
    id: string,
    entry: { command: string; code: string; outcome: AuditEntry["outcome"]; at: string },
  ): Promise<void>;
}

export function openState(commonDir: string): StateStore {
  const ledger: FileLedger<StoredRecord> = createFileLedger<StoredRecord>({
    directory: stateDir(commonDir),
    namespace: "initiatives",
    validate: (record) => {
      if (
        record.schema !== INITIATIVE_SCHEMA &&
        record.schema !== "comforge-initiative-index/v1" &&
        record.schema !== AUDIT_SCHEMA
      )
        throw new LedgerError("foreign", "not a comforge initiative record");
    },
  });
  return stateStoreOn(ledger);
}

/** Records stored by an embedding service's own @comforge/ledger (for example SQLite). */
export type StateLedger = Ledger<StoredRecord>;

/** The initiative store over any @comforge/ledger: the file ledger above, or an injected one. */
export function stateStoreOn(ledger: Ledger<StoredRecord>): StateStore {
  const getInitiative = async (id: string): Promise<InitiativeRecord | null> => {
    const record = await ledger.get(id);
    if (record && record.schema !== INITIATIVE_SCHEMA)
      fail("ledger", `${id} is not an initiative record`);
    return record as InitiativeRecord | null;
  };
  const addToIndex = async (id: string) => {
    for (let attempt = 0; attempt < 16; attempt++) {
      const index = (await ledger.get(INDEX_ID)) as IndexRecord | null;
      if (!index) {
        const created: IndexRecord = {
          schema: "comforge-initiative-index/v1",
          operationId: INDEX_ID,
          version: 1,
          ids: [id],
        };
        if (await ledger.create(created)) return;
        continue;
      }
      if (index.ids.includes(id)) return;
      const next: IndexRecord = {
        ...index,
        version: index.version + 1,
        ids: [...index.ids, id].sort(),
      };
      if (await ledger.replace(INDEX_ID, index.version, next)) return;
    }
    fail("ledger", "the initiative index is changing too fast; rerun");
  };
  return {
    get: (id) => wrap(() => getInitiative(id)),
    create: (fields, id) =>
      wrap(async () => {
        const record: InitiativeRecord = {
          ...fields,
          schema: INITIATIVE_SCHEMA,
          operationId: id,
          version: 1,
        };
        if (!(await ledger.create(record)))
          fail("conflict", `${id} already has local state`, { initiative: id });
        await addToIndex(id);
        return record;
      }),
    update: (id, change) =>
      wrap(async () => {
        for (let attempt = 0; attempt < 16; attempt++) {
          const current = await getInitiative(id);
          if (!current) fail("not-found", `${id} has no local state; run comforge start`);
          const next = structuredClone(current as InitiativeRecord);
          change(next);
          next.version = (current as InitiativeRecord).version + 1;
          next.operationId = id;
          next.schema = INITIATIVE_SCHEMA;
          if (await ledger.replace(id, (current as InitiativeRecord).version, next)) return next;
        }
        return fail("ledger", `${id} is changing too fast; rerun`);
      }),
    list: () =>
      wrap(async () => {
        const index = (await ledger.get(INDEX_ID)) as IndexRecord | null;
        const records = await Promise.all((index?.ids ?? []).map((id) => getInitiative(id)));
        return records.filter((r): r is InitiativeRecord => r !== null);
      }),
    audit: (id) =>
      wrap(async () => {
        const r = (await ledger.get(auditId(id))) as AuditRecord | null;
        return r?.schema === AUDIT_SCHEMA ? r.entries : [];
      }),
    recordAudit: (id, entry) =>
      wrap(async () => {
        // Only for an initiative that exists: an unknown id stores nothing and says nothing.
        if (!(await getInitiative(id))) return;
        for (let attempt = 0; attempt < 16; attempt++) {
          const current = (await ledger.get(auditId(id))) as AuditRecord | null;
          const entries = [...(current?.entries ?? [])];
          const last = entries.at(-1);
          if (
            last &&
            last.command === entry.command &&
            last.code === entry.code &&
            last.outcome === entry.outcome &&
            Date.parse(entry.at) - Date.parse(last.lastAt) < 60_000
          )
            entries[entries.length - 1] = { ...last, lastAt: entry.at, count: last.count + 1 };
          else entries.push({ ...entry, lastAt: entry.at, count: 1 });
          const next: AuditRecord = {
            schema: AUDIT_SCHEMA,
            operationId: auditId(id),
            version: (current?.version ?? 0) + 1,
            initiative: id,
            entries: entries.slice(-MAX_AUDIT_ENTRIES),
          };
          if (
            current
              ? await ledger.replace(auditId(id), current.version, next)
              : await ledger.create(next)
          )
            return;
        }
      }),
  };
}

export const nowIso = (now: number) => new Date(now).toISOString();
