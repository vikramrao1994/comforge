/**
 * The shapes the window reads. They are the pinned engine's own results (`comforge dispatch …
 * --json`), typed loosely on purpose: a state or a reason this build does not know is kept and
 * shown as it is, never mapped to something else.
 */
export interface Prefs {
  notifyApproval: boolean;
  notifyQuestion: boolean;
  notifyBlocked: boolean;
  notifyFinished: boolean;
  /** A draft pull request is ready for review. */
  notifyDelivered: boolean;
  /** An application update is offered. */
  notifyUpdate: boolean;
  /** The dispatcher this application started stopped by itself. */
  notifyRuntime: boolean;
  /** Name the repository and issue in a notification (off: "A job needs your approval"). */
  notifyDetail: boolean;
  /** Also notify while the window is focused. */
  notifyWhenFocused: boolean;
  closeBehavior: "ask" | "tray" | "drain-quit";
  extraPath: string[];
  /** Ask the update feed shortly after the start and at a long interval. */
  updateCheck: boolean;
  /** Opt-in: download an offered update, and install it when the application quits. */
  updateInstall: boolean;
}

/** What the native side knows about updates (src-tauri/src/update.rs). */
export interface UpdateState {
  status:
    | "unavailable"
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "downloaded"
    | "installing"
    | "installed"
    | "failed";
  current: string;
  /** Why this build cannot update itself, and what to do instead. */
  reason: string | null;
  /** Notes are text from the feed: untrusted, shown as text. */
  available: { version: string; notes: string | null; published: string | null } | null;
  progress: { received: number; total: number | null } | null;
  problem: { code: string; message: string } | null;
  checkedAt: string | null;
  /** What the last start found: an update that was applied, or one that was not. */
  notice: string | null;
  /** Why a downloaded update is not installed yet. */
  waiting: string | null;
  automatic: { check: boolean; install: boolean };
}

export interface Bootstrap {
  desktop: string;
  engine: {
    protocol: string;
    versions: { desktop: string; cli: string; dispatch: string; runtime: string };
  } | null;
  engineProblem: { code: string; message: string } | null;
  verification: string;
  signing: string;
  platform: { os: string; arch: string; supported: boolean };
  prefs: Prefs;
  focusJob: string | null;
  /** The sanitized record the last run left when it stopped on a panic (native crashlog.rs). */
  /** native crashlog.rs, schema v2: allowlisted facts only, never a message. */
  lastCrash?: {
    at: string | null;
    version: string | null;
    category: string;
    location: string | null;
  } | null;
}

export type RuntimeName =
  | "not-configured"
  | "stopped"
  | "starting"
  | "listening"
  | "paused"
  | "draining"
  | "stopping"
  | "crashed"
  | "external"
  /** Issue #206: a recent heartbeat whose writer cannot be checked from here (another host or user). */
  | "unverified"
  | "unknown";

export interface RuntimeState {
  state: RuntimeName | string;
  process: {
    phase: string;
    attended: boolean;
    pid: number | null;
    ok?: boolean;
    error?: { message?: string; detail?: { reason?: string } } | null;
    code?: number | null;
  };
  paused: boolean | null;
  enabled: boolean | null;
  heartbeat: { at: string | null; ageSeconds: number | null; stale: boolean } | null;
  stale: boolean;
  focusJob?: string | null;
  /** Issue #211: whether a change of the record is said as it happens (`changesListen`). */
  live?: boolean;
  /** The queue as the native side just read it for `state`; null when it could not. */
  record?: StatusResult | null;
}

export interface Intervention {
  requestId: string;
  kind: string;
  state: string;
  text?: string | null;
  options?: string[] | null;
  expiresAt?: string | null;
  answered?: boolean;
  untrusted?: boolean;
}

export interface JobSummary {
  jobId: string;
  repository: string;
  kind: string;
  ticket: string | null;
  issue: number | null;
  pullRequest: number | null;
  state: string;
  reason: string | null;
  agent: string | null;
  attempts: number;
  /**
   * Where the job durably was when it last wrote. `launch-recorded` is written, with the state
   * `running`, the runner and the spent launch, before the process is spawned; `process-recorded`
   * once it was (#227, R2: presentation.ts `launchProof`).
   */
  checkpoint?: string | null;
  authorized: boolean;
  authorization: {
    source: string;
    authorizationId: string;
    delivery: string;
    expiresAt: string;
  } | null;
  reviewedHead: string | null;
  launches: {
    used: number;
    authorized: number;
    remaining: number;
    /** Attempts whose spawn is not known to have failed: one that is still launching counts too. */
    started?: number;
  } | null;
  intervention: Intervention | null;
  nextAction: { code: string; detail: string | null } | null;
  /** The last refused launch's one finding (`dispatch status`), not a list (issue #214). */
  preflight: {
    check?: string;
    reason?: string;
    source?: string;
    retryable?: boolean;
    remediation?: string;
    at?: string;
  } | null;
  needsOwner: boolean;
  grants: { outcome: string; reason?: string; at?: string }[];
  cleanup: { state?: string } | string | null;
  cancelRequested?: boolean;
  updatedAt: string;
  /** dispatch 0.7.0+: the delivered head's classified checks (names only; untrusted). */
  ci?: JobChecks | null;
  /** dispatch 0.7.0+: the follow-up budget this job's grant carries, and what it has used. */
  followUp?: FollowUpView | null;
  /** dispatch 0.7.0+: on a follow-up round's job, where its authority comes from. */
  followUpOf?: { root: string; round: number; trigger: "ci" | "review"; evidence: string[] } | null;
  /** dispatch 0.9.0+ (issue #216, R2): a person continues the job in their own terminal. */
  manual?: {
    state: "active" | "returned";
    takenAt: string;
    head: string;
    returnedAt: string | null;
  } | null;
  /** dispatch 0.9.0+: the model, effort and limits its approval names. */
  profile?: { client: string; modelId?: string; effort?: string } | null;
  /** dispatch 0.9.0+: the last launch's token usage, as its client reported it. */
  usage?:
    | (import("./profiles.ts").Observed & { attempt: number; requestedModel: string | null })
    | null;
}

export interface JobChecks {
  state: string;
  verdict: "none" | "pending" | "passing" | "failing" | "infrastructure" | "unknown" | null;
  /** Every required check reported and the statuses were read: only then can "passing" mean ready. */
  complete: boolean;
  requiredKnown: boolean;
  head: string;
  checkedAt: string;
  actionable: string[];
  infrastructure: string[];
}

export interface FollowUpView {
  ci: boolean;
  reviews: boolean;
  reviewers: string[] | null;
  rounds: { used: number; authorized: number };
  launches: { reserved: number; authorized: number };
  expiresAt: string;
  stopped: { reason: string; at: string } | null;
  jobs: { jobId: string; round: number; trigger: "ci" | "review"; head: string; at: string }[];
}

/** dispatch 0.7.0+: what may follow a delivery in one repository (`repositories.KEY.followUp`). */
export interface FollowUpSetting {
  ci?: "off" | "observe" | "correct";
  reviews?: "manual" | "authorized";
  requiredChecks?: string[];
  watchHours?: number;
  rounds?: number;
  hours?: number;
}

/**
 * cli 0.28.0+ (issue #206): who wrote the heartbeat. Null from an older engine, which says only
 * when someone last beat.
 */
export interface HeartbeatRuntime {
  pid: number;
  instance: string | null;
  mode: string | null;
  startedAt: string | null;
  /** The configuration revision (sha256 of the file) the writer loaded; null when unknown. */
  configRevision: string | null;
  /** cli 0.28.0+: saved changes the running watch could not take on (they need a restart). */
  restartRequired?: string[];
  sameHost: boolean;
  process: "running" | "exited" | "unknown";
  stoppedAt: string | null;
}

export interface StatusResult {
  enabled: boolean;
  paused: boolean;
  heartbeat: {
    at: string | null;
    ageSeconds: number | null;
    stale: boolean;
    stopped?: boolean;
    runtime?: HeartbeatRuntime | null;
  };
  polls: Record<string, { lastOkAt: string | null; lastErrorAt: string | null; failures: number }>;
  active: number;
  counts: Record<string, number>;
  jobs: JobSummary[];
  webhooks: { id?: string; status?: string }[];
  at?: string;
}

export interface DispatchEvent {
  eventId: string;
  jobId: string;
  sequence: number;
  at: string;
  type: string;
  repository: string;
  ticket: string | null;
  from?: string;
  to?: string;
  reasonCode?: string;
}

export interface EventsPage {
  events: DispatchEvent[];
  nextCursor: string | null;
  more: boolean;
}

export interface DoctorCheck {
  id: string;
  status: "pass" | "warn" | "fail" | string;
  detail: string;
}

export interface DoctorResult {
  ok: boolean;
  checks: DoctorCheck[];
  next?: string;
}

export interface ConfigRead {
  file: string;
  exists: boolean;
  revision: string | null;
  config: DispatchConfig | null;
  problem?: { code: string; message: string; detail?: { issues?: string[] } };
  stateDirectory?: string;
}

export interface SecretPass {
  name: string;
  from?: string;
  required?: boolean;
  phases?: string[];
}

export interface RepositoryEntry {
  repository: string;
  repositoryId: number;
  checkout: string;
  agent?: string;
  agentPolicy?: {
    mode?: string;
    commands?: string[];
    secrets?: { acknowledge?: string; source?: string; pass?: SecretPass[] };
    /** dispatch 0.7.0+: the client's research tools under an enforced policy. */
    research?: { webSearch?: boolean; webFetch?: boolean };
    unenforced?: Record<string, Record<string, string>>;
    [key: string]: unknown;
  };
  /** dispatch 0.7.0+: the test-first mode new jobs here ask for (raise only). */
  tdd?: "observe" | "enforce";
  /** dispatch 0.7.0+: what may follow a delivery (each round still needs a follow-up budget). */
  followUp?: FollowUpSetting;
  [key: string]: unknown;
}

export interface DispatchConfig {
  schema: string;
  enabled?: boolean;
  sources?: { kind: string; repositories: string[]; [key: string]: unknown }[];
  repositories: Record<string, RepositoryEntry>;
  agents?: { default?: string; allowed?: string[]; [key: string]: unknown };
  isolation?: { deployment?: string };
  limits?: Record<string, unknown>;
  events?: { webhooks?: Webhook[]; [key: string]: unknown };
  [key: string]: unknown;
}

export interface RepositoryHandle {
  handle: string;
  path: string;
  repository: string | null;
  remote: "github" | "other" | "none";
  head: string | null;
  branch: string | null;
}

export interface Capability {
  id: string;
  status: string;
  reason?: string;
  reasonCode?: string;
  remediation?: string;
  prerequisites?: string[];
}

export interface Onboarding {
  state: string;
  next: string[];
  repository: {
    languages: string[];
    layout?: string;
    defaultBranch?: string | null;
    branchStatus?: string;
    ambiguity?: string[];
  };
  trustedBaseline?: { status?: string; ref?: string | null };
  capabilities: Capability[];
}

/** An event target of the dispatch configuration (`events.webhooks[]`); unknown keys are kept. */
export interface Webhook {
  id?: string;
  url?: string;
  secretEnv?: string;
  repositories?: string[];
  lifecycle?: boolean;
  interventionDetail?: {
    recipientKeyId: string;
    recipientPublicKeyPem: string;
    signingKeyFile?: string;
  };
  [key: string]: unknown;
}

// ── Knowledge, specifications and artifacts: the pinned CLI's own results ─────────────────────

/** The knowledge index's freshness: only current, refreshed and snapshot results are evidence. */
export interface KnowledgeFreshness {
  status: "current" | "refreshed" | "stale" | "snapshot" | "behind" | "unknown" | string;
  checkedAt: string;
  head: string | null;
  branch: string | null;
  indexedHead: string | null;
  indexedAt: string | null;
  error?: string;
}

export interface KnowledgeDocument {
  path: string;
  title: string;
  ticketId: string | null;
  docType: string;
  domain: string;
  isArchive: boolean;
  gitState: string;
  contentOid: string;
  lastCommit: { oid: string; date: string } | null;
  bytes: number;
  redactions: number;
}

export interface KnowledgeHitSection {
  sectionId: string;
  heading: string;
  headingPath: string;
  lines: { start: number; end: number };
  /** Repository text: untrusted, shown as text only. */
  snippet: string;
}

export interface KnowledgeHit {
  rank: number;
  matchedBy: string[];
  document: KnowledgeDocument;
  sections: KnowledgeHitSection[];
}

export interface KnowledgeSearch {
  kind: "search";
  freshness: KnowledgeFreshness;
  results: KnowledgeHit[];
  truncated: boolean;
  note: string;
}

export interface KnowledgeGet {
  kind: "get";
  status: "ok" | "ambiguous" | "not_found";
  freshness: KnowledgeFreshness;
  document?: KnowledgeDocument;
  mode?: "outline" | "sections" | "full";
  outline?: {
    sectionId: string;
    heading: string;
    headingPath: string;
    depth: number;
    lines: { start: number; end: number };
    bytes: number;
  }[];
  sections?: {
    sectionId: string;
    heading: string;
    headingPath: string;
    lines: { start: number; end: number };
    content: string;
    truncated: boolean;
  }[];
  note: string;
}

export interface KnowledgeStatus {
  kind: "status";
  freshness: KnowledgeFreshness;
  index?: { documents: number; sections: number } & Record<string, unknown>;
}

/** `spec publish` without --execute: the digest and whether it creates, replaces or replays. */
export interface SpecPlan {
  ticket: string;
  digest: string;
  executed: boolean;
  action: "create" | "update" | "replayed";
  issueNumber: number | null;
  url?: string;
  /** Present in owner-grants mode: the grant the owner signs for this exact publication. */
  grantTemplate?: Record<string, unknown>;
}

/** A file the person picked in the native picker: a handle, never a path. */
export interface PickedFile {
  handle: string;
  name: string;
  bytes: number;
}

export interface ArtifactPlanFile {
  id: string;
  filename: string;
  mime: string;
  sha256: string;
  bytes?: number;
  provider: string;
}

export interface ArtifactManifestView {
  manifest: {
    id: string;
    filename: string;
    mime: string;
    bytes: number;
    sha256: string;
    purpose: string;
    createdAt: string;
    publisher: string;
  };
  trusted: boolean;
  untrustedReason?: string | null;
  revoked: boolean;
  expired: boolean;
  superseded: boolean;
}

export interface AdvisoryReviewView {
  commentId?: number;
  verdict?: string;
  head?: string;
  author?: string;
  state?: string;
  actionable?: boolean;
  stale?: boolean;
  integrity?: string;
  [key: string]: unknown;
}
