/**
 * A dispatcher state directory with real jobs in it, for the engine's contract tests. The jobs
 * are queued by the pinned `@comforge/dispatch` itself (its own scan and authorization), over a
 * fake tracker: no network, no credential, no model. The engine under test then reads and
 * controls that state through the pinned CLI, exactly as the packaged app does.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  agentRegistryFor,
  createDispatcher,
  createDispatchStore,
  type LifecyclePort,
  parseDispatchConfig,
  systemProcesses,
  type TrackerPort,
} from "@comforge/dispatch";

export const REPO = "example/widgets";
export const REPO_ID = 4242;
export const DIGEST = "a".repeat(64);
export const DIGEST_2 = "b".repeat(64);

export interface Fixture {
  root: string;
  configFile: string;
  stateDirectory: string;
  env: Record<string, string>;
  config: Record<string, unknown>;
  /** The seeding dispatcher: the same engine, with a fake tracker in place of GitHub. */
  seed: ReturnType<typeof createDispatcher>;
  clock: { now: number };
}

export function configOf(root: string, over: Record<string, unknown> = {}) {
  return {
    schema: "comforge-dispatch-config/v1",
    enabled: true,
    stateDirectory: path.join(root, "state"),
    sources: [
      {
        kind: "github-poll",
        repositories: ["widgets"],
        pollIntervalSeconds: 60,
        bootstrap: "record",
      },
    ],
    repositories: {
      widgets: { repository: REPO, repositoryId: REPO_ID, checkout: path.join(root, "widgets") },
    },
    agents: { default: "claude-code", allowed: ["claude-code"] },
    ...over,
  };
}

export function fixture(options: { issues?: Record<number, string>; over?: Record<string, unknown>; root?: string } = {}): Fixture {
  const root = realpathSync(options.root ?? mkdtempSync(path.join(tmpdir(), "comforge-desktop-test-")));
  chmodSync(root, 0o700);
  const configDir = path.join(root, "config", "comforge");
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  mkdirSync(path.join(root, "widgets"), { mode: 0o700 });
  const config = configOf(root, options.over);
  const configFile = path.join(configDir, "dispatch.json");
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  const stateDirectory = path.join(root, "state");
  const env = {
    HOME: root,
    PATH: process.env.PATH ?? "",
    XDG_CONFIG_HOME: path.join(root, "config"),
    XDG_STATE_HOME: path.join(root, "xdg-state"),
  };
  const issues = options.issues ?? { 42: DIGEST, 18: DIGEST_2 };
  const clock = { now: Date.parse("2026-12-18T10:00:00Z") };
  const tracker: TrackerPort = {
    async identity() {
      return { repository: REPO, repositoryId: REPO_ID, defaultBranch: "main" };
    },
    async checks() {
      throw new Error("no checks in this fixture");
    },
    async discover() {
      return Object.keys(issues).map((n) => ({
        repositoryId: REPO_ID,
        kind: "initial" as const,
        issue: Number(n),
      }));
    },
    async specification(issue: number) {
      const digest = issues[issue];
      return {
        issue,
        open: digest !== undefined,
        digestMatches: digest !== undefined,
        ticket: digest === undefined ? null : `WIDGET-${issue}`,
        digest: digest ?? null,
        isPullRequest: false,
      };
    },
    async pullRequest() {
      throw new Error("no pull requests in this fixture");
    },
    async latestReview() {
      return null;
    },
    async comments() {
      return [];
    },
    async trustedKeys() {
      return [];
    },
  } as unknown as TrackerPort;
  const lifecycle = new Proxy(
    {},
    {
      get: (_t, name) => async () => {
        throw new Error(`the fixture lifecycle does not run ${String(name)}`);
      },
    },
  ) as LifecyclePort;
  const parsed = parseDispatchConfig(config);
  const seed = createDispatcher({
    config: parsed,
    store: createDispatchStore({ directory: stateDirectory, clock: () => clock.now }),
    agents: agentRegistryFor(parsed),
    repositories: () => ({ tracker, lifecycle }),
    processes: systemProcesses,
    clock: () => clock.now,
    env,
  });
  return { root, configFile, stateDirectory, env, config, seed, clock };
}
