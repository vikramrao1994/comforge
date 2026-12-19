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
  authorized: boolean;
  authorization: {
    source: string;
    authorizationId: string;
    delivery: string;
    expiresAt: string;
  } | null;
  reviewedHead: string | null;
  launches: { used: number; authorized: number; remaining: number } | null;
  intervention: Intervention | null;
  nextAction: { code: string; detail: string | null } | null;
  preflight: { check?: string; reason?: string; remediation?: string }[] | null;
  needsOwner: boolean;
  grants: { outcome: string; reason?: string; at?: string }[];
  cleanup: { state?: string } | string | null;
  cancelRequested?: boolean;
  updatedAt: string;
}

export interface StatusResult {
  enabled: boolean;
  paused: boolean;
  heartbeat: { at: string | null; ageSeconds: number | null; stale: boolean };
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
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface DispatchConfig {
  schema: string;
  enabled?: boolean;
  sources?: { kind: string; repositories: string[]; [key: string]: unknown }[];
  repositories: Record<string, RepositoryEntry>;
  agents?: { default?: string; allowed?: string[]; [key: string]: unknown };
  isolation?: { deployment?: string };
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
