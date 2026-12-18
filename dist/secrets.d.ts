import type { DispatchConfig } from "./config.ts";
import type { Reason } from "./model.ts";
/**
 * 0.5.0 (issue #178): explicit, repository-scoped secret passthrough. The operator names the
 * development credentials one repository's dispatched agent may have (`agentPolicy.secrets`),
 * and the dispatcher puts exactly those values in the agent process's own environment at launch,
 * where the agent's permitted subprocesses (`bun run test:llm`, a commit hook) inherit them.
 *
 * What it is: direct passthrough. The agent, and everything it runs, can read these values and
 * send them anywhere its network allows. It is not a broker that hides them from code, and the
 * agent policy's command allowlist is not a sandbox. Use dedicated, least-privilege development
 * keys with a provider spend limit and a short life, and revoke them after use.
 *
 * What it guarantees:
 *
 * - **Named, never implied.** Absent or empty: no secret, exactly as before. No wildcard, no
 *   prefix, no "all of the environment". Each name is resolved from one operator-chosen source:
 *   the dispatcher's own environment, an operator env file read as data, or a host's provider.
 * - **Never the control plane's.** GitHub and publication tokens, Comforge's own variables,
 *   webhook secrets and loader variables are refused as names and as sources, and a resolved
 *   value equal to one of the dispatcher's control-plane credentials is refused at launch.
 * - **Approved by scope.** A grant names the scope digest it approves (names and sources, never
 *   values); a changed scope needs a new grant. Nothing read from a checkout, an issue, an agent
 *   or an answer is an input to the scope.
 * - **Kept out of records.** Values exist in memory between resolution and spawn, and in the
 *   child's environment. Never in the job, the journal, events, grants, diagnostics or arguments;
 *   exact values are masked in the output and outcome the dispatcher keeps and reports (values
 *   under 8 characters are refused, so every passed value can be masked). What the agent writes
 *   into the checkout, a commit or a pull request is not masked, nor is an escaped, encoded or
 *   split copy: masking cannot stop deliberate or encoded leakage.
 */
export declare const SECRET_SCOPE_SCHEMA = "comforge-dispatch-secret-scope/v1";
export declare const SECRETS_ACKNOWLEDGEMENT = "agent-reads-values";
export declare const MAX_SECRETS = 16;
/** Shorter values could not be masked reliably in kept output: refused (`too-short`). */
export declare const MIN_SECRET_LENGTH = 8;
export type SecretSource = "environment" | "file" | "provider";
/**
 * Where a secret may be used (issue #178 revision, R1): in the agent's process (`agent`, the
 * default) and/or in the dispatcher's independent verification of the agent's work (`verify`).
 */
export declare const SECRET_PHASES: readonly ["agent", "verify"];
export type SecretPhase = (typeof SECRET_PHASES)[number];
/** Why a variable may not be passed, or null. `role`: the agent's name for it, or its source. */
export declare function secretNameProblem(name: string, role: "name" | "from"): string | null;
export interface SecretEntry {
    /** The variable the agent sees. */
    name: string;
    /** Where its value is read: a variable of the source (the same name unless aliased). */
    from: string;
    required: boolean;
    /** Where it may be used: the agent, the verification, or both (sorted). */
    phases: SecretPhase[];
}
/** One repository's secret scope: names and sources only. Its digest is what a grant approves. */
export interface SecretScope {
    schema: typeof SECRET_SCOPE_SCHEMA;
    repository: string;
    repositoryKey: string;
    source: SecretSource;
    file: string | null;
    entries: SecretEntry[];
    names: string[];
    /** The names the agent is given, and the names verification is given. */
    agentNames: string[];
    verifyNames: string[];
    digest: string;
}
/** The secret scope of one configured repository, or null when it passes none. */
export declare function secretScope(config: DispatchConfig, repositoryKey: string): SecretScope | null;
/** What a grant says about secrets: the scope digest it approves and the names in it. */
export interface ApprovedSecrets {
    scope: string;
    names: readonly string[];
    /** The names approved for verification as well (absent: none). */
    verify?: readonly string[];
}
/** Whether a grant approves exactly this scope (null scope: nothing needs approving). */
export declare function scopeApproved(scope: SecretScope | null, approved?: ApprovedSecrets): boolean;
/** What a client can do with a scope: carry it, refuse it, or have its own login changed by it. */
export interface ClientSecretSupport {
    client: "none" | "supported" | "unsupported" | "conflict";
    /** Names that would change the client's own sign-in (its provider's variables). */
    conflicts: string[];
}
export declare function clientSecretSupport(scope: SecretScope | null, capability: {
    clientLogin: readonly string[];
} | undefined): ClientSecretSupport;
/**
 * An env file as data: `NAME=value` lines, an optional `export `, `#` comments. A value wrapped
 * in matching quotes loses them and is otherwise literal: no expansion, no escapes, no commands.
 * Lines of any other shape are ignored.
 */
export declare function parseEnvFile(text: string): Map<string, string>;
/**
 * Reads an operator env file: a regular file (never a link), owned by this user, readable by
 * nobody else, outside every configured and governed checkout. Problems carry codes only.
 */
export declare function readSecretFile(file: string, forbiddenRoots: readonly string[]): {
    ok: true;
    values: Map<string, string>;
} | {
    ok: false;
    missing: boolean;
    problem: string;
};
/** A host's secret provider (a vault, a keychain): asked for one name at each launch. */
export type SecretProvider = (ref: {
    repository: string;
    repositoryKey: string;
    name: string;
    from: string;
}) => string | null | undefined | Promise<string | null | undefined>;
export interface SecretResolution {
    ok: boolean;
    reason: Extract<Reason, "secrets-missing" | "secrets-refused" | "secrets-unapproved"> | null;
    remediation: string;
    /** Names and codes only. */
    detail: Record<string, string | number | boolean | null>;
    /** The values, by the agent's names. Never recorded; empty unless `ok`. */
    values: Record<string, string>;
}
/**
 * Why this client cannot be given the repository's secrets, from the configuration alone, or
 * null. Checked before a checkout is made, and again at launch.
 */
export declare function secretClientRefusal(support: ClientSecretSupport, agent: string): SecretResolution | null;
/**
 * The launch's secrets: checked against the client, the grant and the control plane, then
 * resolved fresh from their source. Pure except for the file read and the provider call.
 */
export declare function resolveSecrets(input: {
    scope: SecretScope | null;
    support: ClientSecretSupport;
    agent: string;
    approved: ApprovedSecrets | undefined;
    env: Readonly<Record<string, string | undefined>>;
    provider?: SecretProvider;
    forbiddenRoots: readonly string[];
    /** Variables of the dispatcher's own that are control-plane credentials beyond the patterns. */
    controlPlaneNames: readonly string[];
    /** Which phase's entries to resolve (default `agent`). The approval is always the whole scope's. */
    phase?: SecretPhase;
    /**
     * Revision review: the allowed clients' login patterns. A verification entry may not read one
     * of those variables under another name (the dispatcher's provider login, renamed).
     */
    loginPatterns?: readonly string[];
}): Promise<SecretResolution>;
/**
 * The environment of the dispatcher's independent verification (issue #178 revision, R1): the
 * dispatcher's own environment without any secret-looking or control-plane variable and without
 * any variable a repository's secrets policy names (as a name or a source), plus exactly the
 * verification-phase values the job's grant approves. Never the agent's secrets, never the
 * dispatcher's publication, signing, webhook or Git credentials.
 *
 * What it cannot see: a credential the operator keeps under a name that looks like neither
 * (`DATABASE_URL`). Do not keep such variables in the dispatcher's environment, or name them in a
 * secrets policy, which removes them.
 */
export declare function verificationEnvironment(env: Readonly<Record<string, string | undefined>>, config: DispatchConfig, secretLooking: RegExp, values: Readonly<Record<string, string>>): Record<string, string>;
/** Masks every exact value in every string of a JSON-like structure. */
export declare function redactDeep<T>(value: T, secrets: readonly string[]): T;
