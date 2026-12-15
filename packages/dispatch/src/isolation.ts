import { existsSync, readdirSync } from "node:fs";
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
  list(dir: string): string[];
}

export const systemHost = (env: Readonly<Record<string, string | undefined>>): HostFacts => ({
  platform: process.platform,
  uid: typeof process.getuid === "function" ? process.getuid() : undefined,
  home: env.HOME ?? "",
  exists: (file) => existsSync(file),
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
});

/** Credential stores that have no business in a dispatcher account's home. Names, never contents. */
const STORES: readonly { id: string; present(h: HostFacts): boolean }[] = [
  {
    id: "ssh-keys",
    present: (h) =>
      h
        .list(path.join(h.home, ".ssh"))
        .some((f) => /^id_[a-z0-9_]+$/i.test(f) || /\.pem$/i.test(f)),
  },
  { id: "aws", present: (h) => h.exists(path.join(h.home, ".aws", "credentials")) },
  { id: "gcloud", present: (h) => h.exists(path.join(h.home, ".config", "gcloud")) },
  { id: "azure", present: (h) => h.exists(path.join(h.home, ".azure")) },
  { id: "npm", present: (h) => h.exists(path.join(h.home, ".npmrc")) },
  { id: "netrc", present: (h) => h.exists(path.join(h.home, ".netrc")) },
  { id: "docker", present: (h) => h.exists(path.join(h.home, ".docker", "config.json")) },
  { id: "kube", present: (h) => h.exists(path.join(h.home, ".kube", "config")) },
  {
    id: "gnupg",
    present: (h) => h.list(path.join(h.home, ".gnupg", "private-keys-v1.d")).length > 0,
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
}

export function isolationReport(config: DispatchConfig, host: HostFacts): IsolationReport {
  const deployment = config.isolation.deployment;
  const stores = host.home ? STORES.filter((s) => s.present(host)).map((s) => s.id) : [];
  const unrestrictedShell = config.agents.allowed.filter((id) =>
    (config.agents.clients[id]?.allowedTools ?? []).some((t) => /^Bash(?:\(\*?\))?$/.test(t)),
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
  }
  return { deployment, unattended: problems.length === 0, problems, stores, unrestrictedShell };
}
