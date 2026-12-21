/**
 * Issue #206 §1: a repository is named to the engine by its dispatch configuration key, which is
 * not its GitHub `owner/name` (onboarding makes a short key such as `widgets` for
 * `example/widgets`). Studio 0.1.4 and 0.1.5 sent `owner/name` to `dispatch policy` and
 * `dispatch doctor`, which look the key up in `repositories` and refuse anything else: the
 * effective policy and the repository's doctor failed for every default route.
 *
 * These run the pinned CLI on a real state directory, exactly as the packaged app does.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { call } from "../host.ts";
import { fixture, REPO, REPO_ID } from "./fixture.ts";

const ok = (r: Awaited<ReturnType<typeof call>>) => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.result as Record<string, unknown>;
};
const refused = (r: Awaited<ReturnType<typeof call>>) => {
  if (r.ok) throw new Error("expected a refusal");
  return r.error;
};

/** Two repositories whose names end alike, routed under distinct keys. */
function twoRepositories() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-identity-")));
  chmodSync(root, 0o700);
  mkdirSync(path.join(root, "widgets-other"), { mode: 0o700 });
  return fixture({
    root,
    over: {
      sources: [{ kind: "github-poll", repositories: ["widgets", "widgets-2"], pollIntervalSeconds: 60, bootstrap: "record" }],
      repositories: {
        widgets: { repository: REPO, repositoryId: REPO_ID, checkout: path.join(root, "widgets") },
        "widgets-2": { repository: "other/widgets", repositoryId: REPO_ID + 1, checkout: path.join(root, "widgets-other") },
      },
    },
  });
}

describe("a repository is named to the engine by its configuration key", () => {
  test("the effective policy of a default short key is read (it failed with owner/name)", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    const r = ok(await call("p", "policy", { repositoryKey: "widgets" }, options)) as {
      policies: { repository: string; agent: string; digest: string }[];
    };
    expect(r.policies.length).toBeGreaterThan(0);
    expect(r.policies.every((p) => p.repository === "widgets")).toBe(true);
    expect(r.policies.every((p) => /^[0-9a-f]{64}$/.test(p.digest))).toBe(true);
  });

  test("the doctor of one repository runs by its key", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    const r = await call("d", "doctor", { offline: true, repositoryKey: "widgets" }, options);
    // The key is found: the doctor goes on to the checkout itself (a plain folder in this
    // fixture, so it says so), never "no repository … in the dispatch configuration".
    if (!r.ok) {
      expect(r.error.code).not.toBe("params-invalid");
      expect(r.error.message).not.toContain("in the dispatch configuration");
      expect(r.error.message).toContain("Git repository");
    } else expect(Array.isArray((r.result as { checks?: unknown }).checks)).toBe(true);
  });

  test("owner/name is not a key: refused before it reaches the engine", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    expect(refused(await call("p", "policy", { repositoryKey: REPO }, options)).code).toBe("params-invalid");
    // The 0.1.5 parameter is gone: it cannot be sent by a stale window either.
    expect(refused(await call("p", "policy", { repository: REPO }, options)).code).toBe("params-invalid");
  });

  test("an unknown key is the engine's own refusal, never another repository's policy", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    const error = refused(await call("p", "policy", { repositoryKey: "gadgets" }, options));
    expect(error.code).not.toBe("params-invalid");
    expect(error.message).toContain("gadgets");
  });

  test("two repositories with the same short name are kept apart by key", async () => {
    const f = twoRepositories();
    const options = { env: f.env, configFile: f.configFile };
    const one = ok(await call("p", "policy", { repositoryKey: "widgets" }, options)) as { policies: { repository: string }[] };
    const two = ok(await call("p", "policy", { repositoryKey: "widgets-2" }, options)) as { policies: { repository: string }[] };
    expect(one.policies.map((p) => p.repository)).toEqual(one.policies.map(() => "widgets"));
    expect(two.policies.map((p) => p.repository)).toEqual(two.policies.map(() => "widgets-2"));
  });

  test("readiness is asked by key; the pinned CLI without it refuses, and nothing is called ready", async () => {
    const f = fixture();
    const options = { env: f.env, configFile: f.configFile };
    const r = await call("r", "readiness", { repositoryKey: "widgets" }, options);
    if (r.ok) {
      // cli 0.28.0+: the engine's own answer for this key.
      const answer = r.result as { readiness: { repository: string }[] };
      expect(answer.readiness.every((x) => x.repository === "widgets")).toBe(true);
    } else expect(r.error.code).toBe("usage");
    expect(refused(await call("r", "readiness", { repositoryKey: REPO }, options)).code).toBe("params-invalid");
  });
});
