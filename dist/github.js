import path from "node:path";
import { createFetchTransport, createGitHubEvidence, createGitHubWriter, GitHubAdapterError, } from "@comforge/github";
import { createFileLedger } from "@comforge/ledger/file";
import { CLI_CAPABILITIES, GOVERNANCE_CAPABILITIES } from "./config.js";
import { CliError, fail } from "./errors.js";
import { childEnv } from "./runtime.js";
import { stateDir } from "./state.js";
function credential(rt, config, provider) {
    let token = null;
    return () => {
        if (token)
            return token;
        if (provider) {
            const value = provider(config);
            if (!value)
                fail("credential-missing", "the credential provider returned no token");
            token = value;
            return token;
        }
        const source = config.security.credentials;
        if (source.source === "env") {
            const value = rt.env[source.variable];
            if (!value)
                fail("credential-missing", `${source.variable} is not set`, { variable: source.variable });
            token = value;
        }
        else {
            const r = rt.run("gh", ["auth", "token", "--hostname", ghHost(config.repository.apiOrigin)], {
                cwd: rt.cwd,
                env: childEnv(rt.env),
            });
            if (r.status !== 0 || !r.stdout.trim())
                fail("credential-missing", "gh has no login (gh auth login)", {});
            token = r.stdout.trim();
        }
        return token;
    };
}
/**
 * The host whose login `gh` gives for an API origin. Said each time: without it `gh` gives the login of its
 * own default host, and that one would go to another.
 */
export function ghHost(apiOrigin) {
    const host = new URL(apiOrigin).hostname;
    return host === "api.github.com" ? "github.com" : host.replace(/^api\./, "");
}
/** Artifacts are kept through GitHub's public API only; a token of another host is not for it. */
export function requirePublicApi(apiOrigin) {
    if (new URL(apiOrigin).origin === "https://api.github.com")
        return;
    throw new CliError("config-invalid", `artifacts work with github.com only, and this repository's API is at ${new URL(apiOrigin).host}; its credential is not sent anywhere else`, { reason: "ARTIFACTS_NEED_GITHUB_COM" });
}
export function githubError(error) {
    if (error instanceof CliError)
        throw error;
    if (error instanceof GitHubAdapterError) {
        const mapped = {
            unauthorized: "unauthorized",
            forbidden: "unauthorized",
            "not-found": "not-found",
            stale: "stale",
            "wrong-target": "stale",
            conflict: "conflict",
            "invalid-input": "policy-denied",
            "capability-denied": "policy-denied",
            "authorization-denied": "policy-denied",
            "unapproved-origin": "policy-denied",
            "ledger-failure": "ledger",
        };
        throw new CliError(mapped[error.code] ?? "github-failed", `GitHub: ${error.message}`, {
            githubCode: error.code,
            ...(error.detail.status !== undefined ? { status: error.detail.status } : {}),
        });
    }
    throw error;
}
export function openGitHub(rt, config, commonDir, provider, ledgerFactory) {
    const ledger = ledgerFactory?.(config) ??
        createFileLedger({
            directory: writeLedgerDir(commonDir, config),
            namespace: config.security.ledgerNamespace,
            validate: (record) => {
                if (record.schema !== "comforge-github-operation/v1")
                    fail("ledger", "the write ledger holds a record of another kind");
            },
        });
    return createGitHubAccess({
        config,
        token: credential(rt, config, provider),
        ledger,
        now: rt.now,
        ...(rt.fetchImpl ? { fetchImpl: rt.fetchImpl } : {}),
    });
}
const GITHUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$/;
/**
 * GitHub access from a credential and a write ledger alone (0.6.0): what `openGitHub` builds for a
 * checkout, for a host that has no checkout and supplies both itself.
 */
export function createGitHubAccess(options) {
    const { config, token, ledger } = options;
    const rt = { now: options.now, fetchImpl: options.fetchImpl };
    const { owner, name, apiOrigin } = config.repository;
    // Resolved now: the SDK transport reports a failing token provider as a network error.
    token();
    const transport = createFetchTransport({
        token,
        fetchImpl: rt.fetchImpl,
        apiOrigin,
        userAgent: "comforge-cli",
    });
    const evidence = createGitHubEvidence({ transport, repository: { owner, name } });
    if (options.login !== undefined && !GITHUB_LOGIN.test(options.login))
        fail("config-invalid", "the host-supplied login is not a GitHub login");
    let viewer = options.login ?? null;
    const login = async () => {
        if (viewer)
            return viewer;
        const user = (await transport.get("/user").catch(githubError));
        if (typeof user?.login !== "string")
            fail("github-failed", "GitHub returned no login for the credential");
        viewer = user.login;
        return viewer;
    };
    const writer = (authorized) => createGitHubWriter({
        repository: { owner, name },
        token,
        // Only SDK capabilities reach the writer; host capabilities are checked by their adapter.
        capabilities: config.security.capabilities.filter((c) => CLI_CAPABILITIES.includes(c) ||
            GOVERNANCE_CAPABILITIES.includes(c)),
        authorize: (descriptor) => authorized !== null && descriptor.digest === authorized
            ? { allow: true, descriptorDigest: descriptor.digest, expiresAt: rt.now() + 60_000 }
            : { allow: false, reason: "not the operation this command prepared" },
        ledger,
        clock: rt.now,
        markers: { namespace: options.markerNamespace ?? config.security.markerNamespace },
        expectedAuthor: viewer ?? undefined,
        fetchImpl: rt.fetchImpl,
        apiOrigin,
        userAgent: "comforge-cli",
    });
    return {
        repository: `${owner}/${name}`,
        evidence,
        transport,
        login,
        ledger,
        async write(operation) {
            await login();
            try {
                const descriptor = await writer(null).prepare(operation);
                return await writer(descriptor.digest).execute(operation);
            }
            catch (error) {
                return githubError(error);
            }
        },
        async reconcile(operationId) {
            await login();
            return writer(null).reconcile(operationId).catch(githubError);
        },
        async abandon(operationId, reason) {
            await login();
            return writer(null).abandon(operationId, reason).catch(githubError);
        },
    };
}
/** The audited host adapter: assignment through `gh`, which the SDK does not offer. */
export function assignWithGh(rt, config, prNumber, login) {
    // Bounded: only with the pulls:assign capability, only the configured login, only this PR.
    if (!config.security.capabilities.includes("pulls:assign"))
        return { assigned: false, detail: "skipped: pulls:assign is not a configured capability" };
    if (login !== config.security.delivery.assignee)
        return { assigned: false, detail: "skipped: not the configured assignee" };
    const slug = `${config.repository.owner}/${config.repository.name}`;
    const r = rt.run("gh", ["pr", "edit", String(prNumber), "--repo", slug, "--add-assignee", login], {
        cwd: rt.cwd,
        env: childEnv(rt.env),
    });
    return r.status === 0
        ? { assigned: true, detail: `assigned ${login} with gh` }
        : { assigned: false, detail: `gh pr edit failed: ${r.stderr.trim().slice(0, 200)}` };
}
/** The write ledger's directory: `comforge/`, or an earlier lifecycle's shared one (`state`). */
export const writeLedgerDir = (commonDir, config) => config.state.writeLedgerDirectory === "comforge"
    ? stateDir(commonDir)
    : path.join(commonDir, config.state.writeLedgerDirectory);
export const ledgerLocation = (commonDir, config) => path.join(writeLedgerDir(commonDir, config), config.security.ledgerNamespace);
