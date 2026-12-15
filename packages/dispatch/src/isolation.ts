import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import type { DispatchConfig } from "./config.ts";

/**
 * What the dispatcher can say about the machine it runs unattended on.
 *
 * The limit it cannot remove: an agent with a shell runs as the dispatcher's operating-system
 * user. The agent's environment carries no credential and its client's permission system and the
 * repository's hooks are in force, but a shell command can still read any file that user can
 * read, including the Git metadata of the checkout and the stored sign-in the lifecycle delivers
 * with. Hooks and permission lists are checks, never a sandbox.
 *
 * So the unattended loop is refused unless a deployment that bounds that exposure is declared
 * and what can be checked about it holds:
 * - `dedicated-user`: an account used for nothing else. Checked: not root, and no other
 *   credential stores in its home (SSH keys, cloud, registry, container and cluster credentials).
 * - `container`: a Linux container whose filesystem holds only this work. Checked: a container
 *   marker. Not available on macOS or Windows.
 * Not checked, because it cannot be read: how narrow the delivering credential is. The guide
 * says what it must be (one repository, contents and pull requests only).
 */

export interface HostFacts {
  platform: string;
  uid: number | undefined;
  home: string;
  exists(file: string): boolean;
  /** The directory's entries; empty when it does not exist; null when it cannot be read. */
  list(dir: string): string[] | null;
}

export const systemHost = (env: Readonly<Record<string, string | undefined>>): HostFacts => ({
  platform: process.platform,
  uid: typeof process.getuid === "function" ? process.getuid() : undefined,
  // The account's own home, not whatever HOME says.
  home: (() => {
    try {
      return userInfo().homedir || env.HOME || "";
    } catch {
      return env.HOME ?? "";
    }
  })(),
  exists: (file) => existsSync(file),
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch (error) {
      return (error as { code?: string }).code === "ENOENT" ? [] : null;
    }
  },
});

/** Credential stores that have no business in a dispatcher account's home. Names, never contents. */
const STORES: readonly { id: string; present(h: HostFacts): boolean }[] = [
  {
    id: "ssh-keys",
    // Anything in ~/.ssh that is not a public key or one of its bookkeeping files may be a key;
    // a directory that cannot be read counts as holding one.
    present: (h) =>
      (h.list(path.join(h.home, ".ssh")) ?? ["unreadable"]).some(
        (f) => !/\.pub$|^known_hosts|^config$|^authorized_keys|^\.|^environment$/i.test(f),
      ),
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

export interface IsolationReport {
  deployment: DispatchConfig["isolation"]["deployment"];
  /** Whether the unattended loop may run here. */
  unattended: boolean;
  /** Short codes of what failed (empty when `unattended`). */
  problems: string[];
  /** Credential stores found in the home directory (ids only). */
  stores: string[];
  /** Allowed agents that have an unrestricted shell by configuration. */
  unrestrictedShell: string[];
  /** What was checked for this deployment, and what cannot be. */
  checked: string[];
  notChecked: string[];
}

/** One sentence per problem code, for a person. */
export function isolationProblem(code: string): string {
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

export function isolationReport(config: DispatchConfig, host: HostFacts): IsolationReport {
  const deployment = config.isolation.deployment;
  const stores = host.home ? STORES.filter((s) => s.present(host)).map((s) => s.id) : [];
  const unrestrictedShell = config.agents.allowed.filter((id) =>
    (config.agents.clients[id]?.allowedTools ?? []).some((t) =>
      /^Bash(?:\((?:\*|:\*|\*:\*)?\))?$/.test(t),
    ),
  );
  const problems: string[] = [];
  if (host.platform === "win32") problems.push("platform-unsupported");
  if (deployment === "attended") problems.push("deployment-not-declared");
  if (deployment === "dedicated-user") {
    if (host.uid === undefined) problems.push("user-unknown");
    if (host.uid === 0) problems.push("runs-as-root");
    if (!host.home) problems.push("home-unknown");
    for (const s of stores) problems.push(`credential-store:${s}`);
  }
  if (deployment === "container") {
    const marked =
      host.platform === "linux" &&
      (host.exists("/.dockerenv") || host.exists("/run/.containerenv"));
    if (!marked) problems.push("container-not-detected");
    // A container that holds other credentials bounds nothing.
    for (const s of stores) problems.push(`credential-store:${s}`);
    if (host.exists("/var/run/docker.sock")) problems.push("docker-socket");
  }
  const checked =
    deployment === "dedicated-user"
      ? ["not root", "no other credential stores in the home directory"]
      : deployment === "container"
        ? [
            "a Linux container marker",
            "no other credential stores in the home directory",
            "no Docker socket",
          ]
        : [];
  const notChecked =
    deployment === "attended"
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
