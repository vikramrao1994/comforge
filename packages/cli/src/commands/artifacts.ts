import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type * as Artifacts from "@comforge/artifacts";
import { canonicalJson } from "@comforge/core";
import { readSpecificationIssue } from "@comforge/github";
import {
  type Authorized,
  authorizeGovernanceWrite,
  commandGrantTemplate,
} from "../authorization.ts";
import { type ComforgeConfig, readWorkingConfig } from "../config.ts";
import { openContext } from "../context.ts";
import { CliError, fail } from "../errors.ts";
import { githubError } from "../github.ts";
import { specificationProtocol } from "../protocols.ts";
import { locateRepository, type Repository, repositorySlug, trustedBase } from "../repository.ts";
import { childEnv, type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge artifacts`: bidirectional file exchange on issues, pull requests and comments.
 *
 * The exchange lives in `@comforge/artifacts`, an optional package loaded on first use, so no
 * other command depends on it. Reads (list, pull, get, verify, inspect) need only the repository's
 * own read access. Writes (attach, revoke, prune) are dry runs unless `--execute`, and need the
 * trusted configuration's `artifacts:write` capability and a configured authorization mode. In
 * owner-grant mode an attachment needs a command grant scoping `publish-artifacts` to its exact
 * destination and batch (the dry run prints the template to sign); revoke and prune stay
 * operator-only, since no grant can scope a removal.
 *
 * Every artifact is evidence: publishing one never authorizes an implementation, approval, merge
 * or deployment, and text inside an artifact is untrusted data, never an instruction.
 */

export const ARTIFACT_ACTIONS = [
  "attach",
  "list",
  "pull",
  "get",
  "verify",
  "revoke",
  "prune",
  "inspect",
] as const;
export type ArtifactAction = (typeof ARTIFACT_ACTIONS)[number];

const PACKAGE = "@comforge/artifacts";
/** `ArtifactId` in @comforge/artifacts (manifest.ts); the package is optional, so not imported. */
const ARTIFACT_ID = /^art_[0-9a-f]{24}$/;
const REQUIRED = [
  "createExchange",
  "createGitHubHttp",
  "createGitHubThread",
  "createGhCommenter",
  "createAttachmentProvider",
  "createIssueArtifactProvider",
  "createReleaseAssetProvider",
  "inspectArchive",
  "classify",
  "ArtifactError",
] as const;

export interface ArtifactLoader {
  resolve(specifier: string): string;
  load(specifier: string): Promise<unknown>;
}
const defaultLoader: ArtifactLoader = {
  resolve: (s) => import.meta.resolve(s),
  load: (s) => import(s),
};

async function loadArtifacts(loader: ArtifactLoader = defaultLoader): Promise<typeof Artifacts> {
  try {
    loader.resolve(PACKAGE);
  } catch {
    return fail(
      "usage",
      `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
      {
        reason: "artifacts-not-installed",
        package: PACKAGE,
      },
    );
  }
  let mod: Record<string, unknown>;
  try {
    mod = (await loader.load(PACKAGE)) as Record<string, unknown>;
  } catch (error) {
    return fail("io", `${PACKAGE} is installed but failed to load: ${(error as Error).message}`, {
      reason: "artifacts-load-failed",
    });
  }
  const missing = REQUIRED.filter((n) => mod[n] === undefined);
  if (missing.length > 0)
    return fail(
      "io",
      `${PACKAGE} does not provide ${missing.join(", ")}: install the version this CLI pins as its peer`,
      {
        reason: "artifacts-incompatible",
        missing,
      },
    );
  return mod as unknown as typeof Artifacts;
}

export interface ArtifactsOptions {
  action: ArtifactAction;
  issue?: number;
  pr?: number;
  args: readonly string[];
  purpose?: string;
  commit?: string;
  note?: string;
  expires?: string;
  supersedes?: string;
  native?: boolean;
  deletable?: boolean;
  audience?: string;
  dir?: string;
  output?: string;
  includeUnmanaged?: boolean;
  /** owner-grant mode: an owner-signed command grant scoping `publish-artifacts` (attach only). */
  grantFile?: string;
  execute: boolean;
  loader?: ArtifactLoader;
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
  target: Artifacts.Target,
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
  plan: { operation: string; files: readonly Artifacts.PlannedFile[] },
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
  target: Artifacts.Target,
  batch: string,
  options: { execute: boolean; grantFile?: string },
): Promise<{
  template?: Record<string, unknown> | null;
  authorization?: Authorized;
  reason?: string;
}> {
  const ctx = openContext(rt, repo ? { repository: repo } : {});
  const evidence = ctx.github(trusted).evidence;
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

const ERROR_MAP: Record<string, Parameters<typeof fail>[0]> = {
  "invalid-input": "usage",
  "unsafe-name": "policy-denied",
  "denied-type": "policy-denied",
  "too-large": "policy-denied",
  "not-found": "not-found",
  unauthorized: "unauthorized",
  forbidden: "unauthorized",
  "unapproved-host": "policy-denied",
  integrity: "conflict",
  expired: "policy-denied",
  revoked: "policy-denied",
  conflict: "conflict",
  unsupported: "policy-denied",
  "rate-limited": "github-failed",
  network: "github-failed",
  uncertain: "incomplete",
};

/** Files named on the command line: regular files, or the regular files directly in a directory. */
function readInputs(
  rt: Runtime,
  args: readonly string[],
): { filename: string; bytes: Uint8Array }[] {
  const out: { filename: string; bytes: Uint8Array }[] = [];
  for (const a of args) {
    const p = path.resolve(rt.cwd, a);
    const s = lstatSync(p, { throwIfNoEntry: false }) ?? fail("usage", `${a} does not exist`);
    if (s.isSymbolicLink()) fail("policy-denied", `${a} is a symbolic link; name the file itself`);
    if (s.isDirectory()) {
      for (const e of readdirSync(p, { withFileTypes: true }).sort((x, y) =>
        x.name.localeCompare(y.name),
      ))
        if (e.isFile() && !e.name.startsWith("."))
          out.push({ filename: e.name, bytes: new Uint8Array(readFileSync(path.join(p, e.name))) });
    } else if (s.isFile())
      out.push({ filename: path.basename(p), bytes: new Uint8Array(readFileSync(p)) });
    else fail("usage", `${a} is not a file or directory`);
  }
  return out;
}

function audienceOf(v: string | undefined): "writers" | "readers" {
  if (v === undefined || v === "writers" || v === "readers") return v ?? "writers";
  return fail(
    "usage",
    "--audience is writers (push access, the default) or readers (repository read access)",
  );
}

/**
 * A read-only artifact exchange for one repository (the dispatcher's verified input reads): the
 * same trusted base configuration, credential and trusted publishers as `artifacts get`, and no
 * provider that writes. Every read is `get`: untrusted, revoked, expired and altered artifacts
 * are refused, and bytes are returned only after they matched their manifest.
 */
export async function artifactReader(
  rt: Runtime,
  loader?: ArtifactLoader,
): Promise<{ A: typeof Artifacts; exchange: Artifacts.Exchange }> {
  const A = await loadArtifacts(loader);
  const repo = locateRepository(rt);
  const trusted = trustedBase(rt, repo.root, readWorkingConfig(repo.root)).config;
  const repository = repositorySlug(trusted);
  const source = trusted.security.credentials;
  const token = async () => {
    if (source.source === "env")
      return rt.env[source.variable] ?? fail("credential-missing", `${source.variable} is not set`);
    const r = rt.run("gh", ["auth", "token"], { cwd: rt.cwd, env: childEnv(rt.env) });
    if (r.status !== 0 || !r.stdout.trim())
      fail("credential-missing", "gh has no login (gh auth login)");
    return r.stdout.trim();
  };
  const http = A.createGitHubHttp({
    token,
    ...(rt.fetchImpl ? { fetchImpl: rt.fetchImpl } : {}),
    userAgent: "comforge-cli",
  });
  const res = await (rt.fetchImpl ?? fetch)("https://api.github.com/user", {
    headers: {
      authorization: `Bearer ${await token()}`,
      accept: "application/vnd.github+json",
      "user-agent": "comforge-cli",
    },
    redirect: "error",
  }).catch(() => null);
  const login = res?.ok ? ((await res.json()) as { login?: unknown }).login : undefined;
  if (typeof login !== "string")
    fail("github-failed", "GitHub returned no login for the credential");
  const thread = A.createGitHubThread(http, repository);
  const [owner, name] = repository.split("/") as [string, string];
  const exchange = A.createExchange({
    repository,
    viewer: login as string,
    trustedPublishers: trusted.review?.trustedAuthors ?? [],
    thread,
    commenter: {
      supportsAttachments: false,
      comment: async () => fail("policy-denied", "a read-only artifact exchange never writes"),
    },
    providers: {
      "github-attachment": A.createAttachmentProvider(http, { owner, name }),
      "github-issue-artifact": A.createIssueArtifactProvider(http, { owner, name }),
      "github-release-asset": A.createReleaseAssetProvider(http, { owner, name }),
    },
  });
  return { A, exchange };
}

export async function artifacts(rt: Runtime, o: ArtifactsOptions): Promise<CommandResult> {
  const A = await loadArtifacts(o.loader);
  if (o.action === "inspect") {
    if (o.args.length !== 1) fail("usage", "artifacts inspect FILE");
    const [f] = readInputs(rt, o.args);
    if (!f) return fail("usage", "nothing to inspect");
    return {
      result: {
        file: f.filename,
        bytes: f.bytes.byteLength,
        sha256: A.sha256Hex(f.bytes),
        classification: A.classify(f.filename, f.bytes),
        archive: A.inspectArchive(f.bytes),
      },
    };
  }
  if ((o.issue === undefined) === (o.pr === undefined))
    fail("usage", `artifacts ${o.action} needs exactly one of --issue N or --pr N`);
  if (o.action === "pull") {
    // Positional arguments are artifact ids. A path here is the likely mistake (where the files
    // go is `--dir`), and it would otherwise come back as a per-id `not-found`.
    const notIds = o.args.filter((a) => !ARTIFACT_ID.test(a));
    if (notIds.length > 0)
      fail(
        "usage",
        `${notIds.join(", ")} ${notIds.length === 1 ? "is not an artifact id" : "are not artifact ids"} (art_ followed by 24 hex digits); to choose where pulled files are written, pass --dir DIR`,
        { reason: "not-artifact-id", arguments: notIds },
      );
  }
  const target: Artifacts.Target =
    o.issue !== undefined
      ? { kind: "issue", number: o.issue }
      : { kind: "pull-request", number: o.pr as number };
  const repo = locateRepository(rt);
  const working = readWorkingConfig(repo.root);
  // Capabilities and trusted publishers come from the base revision, never the working tree.
  const trusted = trustedBase(rt, repo.root, working).config;
  const repository = repositorySlug(trusted);
  const source = trusted.security.credentials;
  const token = async () => {
    if (source.source === "env")
      return rt.env[source.variable] ?? fail("credential-missing", `${source.variable} is not set`);
    const r = rt.run("gh", ["auth", "token"], { cwd: rt.cwd, env: childEnv(rt.env) });
    if (r.status !== 0 || !r.stdout.trim())
      fail("credential-missing", "gh has no login (gh auth login)");
    return r.stdout.trim();
  };
  const http = A.createGitHubHttp({
    token,
    ...(rt.fetchImpl ? { fetchImpl: rt.fetchImpl } : {}),
    userAgent: "comforge-cli",
  });
  const viewer = await (async () => {
    const res = await (rt.fetchImpl ?? fetch)("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${await token()}`,
        accept: "application/vnd.github+json",
        "user-agent": "comforge-cli",
      },
      redirect: "error",
    }).catch(() => null);
    const login = res?.ok ? ((await res.json()) as { login?: unknown }).login : undefined;
    return typeof login === "string"
      ? login
      : fail("github-failed", "GitHub returned no login for the credential");
  })();
  const thread = A.createGitHubThread(http, repository);
  const gh = A.createGhCommenter(async (cmd, args) => {
    const r = rt.run(cmd, args, { cwd: rt.cwd, env: childEnv(rt.env), timeoutMs: 300_000 });
    return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  }, repository);
  const native = o.native !== false;
  const [owner, name] = repository.split("/") as [string, string];
  const ex = A.createExchange({
    repository,
    viewer,
    trustedPublishers: trusted.review?.trustedAuthors ?? [],
    thread,
    // Native attachments go through the GitHub CLI, the documented upload interface.
    commenter: native ? gh : thread,
    providers: {
      "github-attachment": A.createAttachmentProvider(http, { owner, name }),
      "github-issue-artifact": A.createIssueArtifactProvider(http, { owner, name }),
      "github-release-asset": A.createReleaseAssetProvider(http, { owner, name }),
    },
  });
  const writes = o.action === "attach" || o.action === "revoke" || o.action === "prune";
  if (writes && o.execute) {
    if (!trusted.security.capabilities.includes("artifacts:write"))
      fail(
        "policy-denied",
        "artifact writes need the artifacts:write capability in the trusted configuration (security.capabilities)",
      );
    const mode = trusted.security.authorization?.mode;
    if (!mode)
      fail(
        "authorization-required",
        "GitHub writes are not authorized: the trusted configuration sets no security.authorization",
      );
    if (mode !== "operator" && o.action !== "attach")
      fail(
        "authorization-required",
        `artifacts ${o.action} is authorized in operator mode only: an owner grant scopes a publication (attach), never a removal`,
      );
    if (mode !== "operator" && !o.grantFile)
      fail(
        "authorization-required",
        "this attachment needs --grant FILE, an owner-signed command grant scoping publish-artifacts (the dry run prints its template)",
      );
  }
  if (o.grantFile && o.action !== "attach")
    fail("usage", "--grant applies to artifacts attach only");
  try {
    switch (o.action) {
      case "attach": {
        if (o.args.length === 0) fail("usage", "artifacts attach (--issue N | --pr N) FILE|DIR...");
        const purpose = (o.purpose ?? "evidence") as Artifacts.Purpose;
        if (!A.PURPOSES.includes(purpose))
          fail("usage", `--purpose is one of ${A.PURPOSES.join(", ")}`);
        let commit = o.commit ?? null;
        if (commit && !/^[0-9a-f]{40}$/.test(commit)) {
          const r = rt.run("git", ["rev-parse", "--verify", `${commit}^{commit}`], {
            cwd: rt.cwd,
            env: rt.env,
          });
          if (r.status !== 0) fail("usage", `--commit ${commit} is not a commit`);
          commit = r.stdout.trim();
        }
        const request = {
          target,
          files: readInputs(rt, o.args),
          purpose,
          commit,
          note: o.note,
          expiresAt: o.expires ?? null,
          supersedes: o.supersedes ?? null,
          native,
          deletable: o.deletable === true,
          audience: audienceOf(o.audience),
        };
        const planned = await ex.attach({ ...request, execute: false });
        if (planned.action !== "plan") return fail("conflict", "the attachment did not plan");
        const batch = artifactBatchDigest(repository, target, request, planned);
        const ownerGrant = trusted.security.authorization?.mode === "owner-grant";
        if (!o.execute) {
          const grant = ownerGrant
            ? await artifactAttachGrant(rt, repo, trusted, target, batch, { execute: false })
            : null;
          return {
            result: {
              repository,
              target,
              executed: false,
              ...planned,
              batch,
              ...(grant ? { grantTemplate: grant.template ?? null } : {}),
              ...(grant?.reason ? { grantUnavailable: grant.reason } : {}),
            },
          };
        }
        const authorization = ownerGrant
          ? (
              await artifactAttachGrant(rt, repo, trusted, target, batch, {
                execute: true,
                ...(o.grantFile ? { grantFile: o.grantFile } : {}),
              })
            ).authorization
          : ({ mode: "operator" } as const);
        const r = await ex.attach({ ...request, execute: true });
        return { result: { repository, target, executed: true, ...r, batch, authorization } };
      }
      case "list": {
        const l = await ex.list(target);
        return {
          result: {
            repository,
            target,
            artifacts: l.artifacts,
            unmanaged: l.unmanaged,
            invalidMarkers: l.invalidMarkers,
          },
        };
      }
      case "pull": {
        const dir = path.resolve(rt.cwd, o.dir ?? ".");
        // A named --dir that does not exist yet is created, as `--dir pulled` reads.
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const pulled = await ex.pull(target, dir, o.args.length ? o.args : undefined);
        const unmanaged: { url: string; file: string | null; sha256?: string; reason?: string }[] =
          [];
        const after = !o.args.length || o.includeUnmanaged ? await ex.list(target) : null;
        // A pull of everything names what it left out: an edited comment's files are untrusted for
        // good, and a pull that skipped them without a word would read as "nothing else here".
        const withheld = o.args.length
          ? []
          : (after?.artifacts ?? [])
              .filter((a) => !a.trusted || a.revoked || a.expired || a.superseded)
              .map((a) => ({
                id: a.manifest.id,
                filename: a.manifest.filename,
                reason: !a.trusted
                  ? `untrusted: ${a.untrustedReason ?? "unknown"}`
                  : a.revoked
                    ? "revoked"
                    : a.expired
                      ? "expired"
                      : "superseded",
              }));
        if (o.includeUnmanaged)
          for (const [i, u] of (after?.unmanaged ?? []).entries()) {
            try {
              const d = await ex.getUnmanaged(http, u.url);
              // An `assets/` link carries no name: the served content type names the format.
              const fromType = /^(?:image|video)\/([a-z0-9]{2,8})$/.exec(d.contentType ?? "")?.[1];
              const ext =
                u.name
                  ?.split(".")
                  .pop()
                  ?.replace(/[^A-Za-z0-9]/g, "")
                  .slice(0, 8) ||
                (fromType === "jpeg" ? "jpg" : fromType) ||
                "bin";
              const file = path.join(dir, `unmanaged-${i + 1}-${d.sha256.slice(0, 12)}.${ext}`);
              writeFileSync(file, d.bytes, { flag: "wx", mode: 0o600 });
              unmanaged.push({ url: u.url, file, sha256: d.sha256 });
            } catch (e) {
              unmanaged.push({ url: u.url, file: null, reason: (e as Error).message });
            }
          }
        return { result: { repository, target, dir, pulled, withheld, unmanaged } };
      }
      case "get": {
        if (o.args.length !== 1)
          fail("usage", "artifacts get (--issue N | --pr N) ID [--output FILE]");
        const r = await ex.get(target, o.args[0] as string);
        if (o.output)
          writeFileSync(path.resolve(rt.cwd, o.output), r.bytes, { flag: "wx", mode: 0o600 });
        return {
          result: {
            repository,
            manifest: r.manifest,
            presentation: r.presentation,
            verified: true,
            ...(o.output ? { file: path.resolve(rt.cwd, o.output) } : {}),
          },
        };
      }
      case "verify": {
        if (o.args.length !== 1) fail("usage", "artifacts verify (--issue N | --pr N) ID");
        const v = await ex.verify(target, o.args[0] as string);
        if (!v.verified)
          fail(ERROR_MAP[v.code] ?? "conflict", v.reason, { id: v.id, code: v.code });
        return { result: { repository, ...v } };
      }
      case "revoke": {
        if (o.args.length !== 1)
          fail("usage", "artifacts revoke (--issue N | --pr N) ID [--execute]");
        return {
          result: { repository, ...(await ex.revoke(target, o.args[0] as string, o.execute)) },
        };
      }
      case "prune":
        return {
          result: { repository, executed: o.execute, revoked: await ex.prune(target, o.execute) },
        };
    }
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (error instanceof A.ArtifactError)
      fail(ERROR_MAP[error.code] ?? "github-failed", error.message, {
        artifactCode: error.code,
        ...error.detail,
      });
    throw error;
  }
}
