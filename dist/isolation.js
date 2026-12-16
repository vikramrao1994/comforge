import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
export const systemHost = (env) => ({
    platform: process.platform,
    uid: typeof process.getuid === "function" ? process.getuid() : undefined,
    // The account's own home, not whatever HOME says.
    home: (() => {
        try {
            return userInfo().homedir || env.HOME || "";
        }
        catch {
            return env.HOME ?? "";
        }
    })(),
    exists: (file) => existsSync(file),
    list: (dir) => {
        try {
            return readdirSync(dir);
        }
        catch (error) {
            return error.code === "ENOENT" ? [] : null;
        }
    },
});
/** Credential stores that have no business in a dispatcher account's home. Names, never contents. */
const STORES = [
    {
        id: "ssh-keys",
        // Anything in ~/.ssh that is not a public key or one of its bookkeeping files may be a key;
        // a directory that cannot be read counts as holding one.
        present: (h) => (h.list(path.join(h.home, ".ssh")) ?? ["unreadable"]).some((f) => !/\.pub$|^known_hosts|^config$|^authorized_keys|^\.|^environment$/i.test(f)),
    },
    { id: "git-credentials", present: (h) => h.exists(path.join(h.home, ".git-credentials")) },
    { id: "gh", present: (h) => h.exists(path.join(h.home, ".config", "gh", "hosts.yml")) },
    { id: "pypi", present: (h) => h.exists(path.join(h.home, ".pypirc")) },
    { id: "cargo", present: (h) => h.exists(path.join(h.home, ".cargo", "credentials.toml")) },
    { id: "aws", present: (h) => h.exists(path.join(h.home, ".aws", "credentials")) },
    { id: "gcloud", present: (h) => h.exists(path.join(h.home, ".config", "gcloud")) },
    { id: "azure", present: (h) => h.exists(path.join(h.home, ".azure")) },
    { id: "npm", present: (h) => h.exists(path.join(h.home, ".npmrc")) },
    { id: "netrc", present: (h) => h.exists(path.join(h.home, ".netrc")) },
    { id: "docker", present: (h) => h.exists(path.join(h.home, ".docker", "config.json")) },
    { id: "kube", present: (h) => h.exists(path.join(h.home, ".kube", "config")) },
    {
        id: "gnupg",
        present: (h) => (h.list(path.join(h.home, ".gnupg", "private-keys-v1.d")) ?? ["?"]).length > 0,
    },
];
/** One sentence per problem code, for a person. */
export function isolationProblem(code) {
    if (code.startsWith("credential-store:"))
        return `the home directory holds other credentials (${code.slice("credential-store:".length)}): a dedicated account has none`;
    switch (code) {
        case "deployment-not-declared":
            return 'isolation.deployment is "attended" (the default): set it to "dedicated-user" or "container" in the dispatch configuration';
        case "platform-unsupported":
            return "unattended dispatch is not supported on Windows";
        case "runs-as-root":
            return "a dedicated user is not root";
        case "user-unknown":
            return "the operating-system user could not be read";
        case "home-unknown":
            return "HOME is not set";
        case "docker-socket":
            return "the Docker socket is mounted: the container can start others on the host";
        case "container-not-detected":
            return "no Linux container was detected (/.dockerenv or /run/.containerenv)";
        default:
            return code;
    }
}
export function isolationReport(config, host) {
    const deployment = config.isolation.deployment;
    const stores = host.home ? STORES.filter((s) => s.present(host)).map((s) => s.id) : [];
    const unrestrictedShell = config.agents.allowed.filter((id) => (config.agents.clients[id]?.allowedTools ?? []).some((t) => /^Bash(?:\((?:\*|:\*|\*:\*)?\))?$/.test(t)));
    const problems = [];
    if (host.platform === "win32")
        problems.push("platform-unsupported");
    if (deployment === "attended")
        problems.push("deployment-not-declared");
    if (deployment === "dedicated-user") {
        if (host.uid === undefined)
            problems.push("user-unknown");
        if (host.uid === 0)
            problems.push("runs-as-root");
        if (!host.home)
            problems.push("home-unknown");
        for (const s of stores)
            problems.push(`credential-store:${s}`);
    }
    if (deployment === "container") {
        const marked = host.platform === "linux" &&
            (host.exists("/.dockerenv") || host.exists("/run/.containerenv"));
        if (!marked)
            problems.push("container-not-detected");
        // A container that holds other credentials bounds nothing.
        for (const s of stores)
            problems.push(`credential-store:${s}`);
        if (host.exists("/var/run/docker.sock"))
            problems.push("docker-socket");
    }
    const checked = deployment === "dedicated-user"
        ? ["not root", "no other credential stores in the home directory"]
        : deployment === "container"
            ? [
                "a Linux container marker",
                "no other credential stores in the home directory",
                "no Docker socket",
            ]
            : [];
    const notChecked = deployment === "attended"
        ? []
        : [
            "that nothing else uses this account or container",
            "how narrow the delivering GitHub credential is",
        ];
    return {
        deployment,
        unattended: problems.length === 0,
        problems,
        stores,
        unrestrictedShell,
        checked,
        notChecked,
    };
}
