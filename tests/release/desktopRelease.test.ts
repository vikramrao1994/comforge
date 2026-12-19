import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DESKTOP_TARGETS } from "../../tooling/ci/impact";

/**
 * The desktop release workflow (docs/decisions/0016-desktop-release-and-updates.md): it starts only
 * after a CI run on main (or as a retry by hand), plans without a secret whether the commit carries
 * a release intent, builds and signs only inside the protected environment, calls a build only what
 * was verified of it, never ships an unsigned update archive, never widens its own token, stages a
 * draft on the exact commit and publishes only what it read back, with the owner's release
 * credential.
 */
type Step = { id?: string; if?: string; name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = {
  if?: string;
  needs?: string | string[];
  environment?: string;
  permissions?: Record<string, string>;
  steps: Step[];
  strategy?: { "fail-fast"?: boolean; matrix?: { include?: { os: string; target: string }[] } };
};
/** A GitHub Actions expression as it appears in the workflow text. */
const expr = (body: string) => `${"$"}{{ ${body} }}`;
const REPO = path.resolve(import.meta.dir, "../..");
const text = readFileSync(path.join(REPO, ".github/workflows/desktop-release.yml"), "utf8");
const wf = Bun.YAML.parse(text) as {
  on: unknown;
  env: Record<string, string>;
  permissions: Record<string, string>;
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
};
const runs = (job: Job | undefined) => (job?.steps ?? []).map((s) => s.run ?? "");
const at = (job: Job | undefined, needle: string) => (job?.steps ?? []).findIndex((s) => `${s.name ?? ""}\n${s.run ?? ""}\n${s.uses ?? ""}`.includes(needle));
const secretsOf = (job: Job | undefined) => [...new Set(JSON.stringify(job).match(/secrets\.[A-Z_]+/g) ?? [])].sort();

describe("desktop-release.yml", () => {
  test("starts only for a push to main that changes the release intent, or as a retry by hand: never from a pull request, a fork, a tag, another workflow or a schedule", () => {
    expect(wf.on).toEqual({
      push: { branches: ["main"], paths: ["apps/desktop/release.json"] },
      workflow_dispatch: {
        inputs: { sha: { description: "The commit on main that carries the release intent (40 hexadecimal characters)", required: true, type: "string" } },
      },
    });
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(wf.concurrency).toEqual({ group: "comforge-desktop-release", "cancel-in-progress": false });
    expect(Object.keys(wf.jobs)).toEqual(["plan", "build", "publish"]);
    // The commit and the releasing repository reach the script as environment values.
    expect(wf.env).toEqual({ RELEASE_HOME: "vikramrao1994/comforge", RELEASE_SHA: expr("inputs.sha || github.sha") });
    // No trigger runs code that was not merged: these would run a pull request's or a fork's.
    for (const trigger of ["pull_request", "pull_request_target", "workflow_run", "issue_comment", "schedule"])
      expect([trigger, trigger in (wf.on as object)]).toEqual([trigger, false]);
  });

  test("the plan decides before anything is built, without a secret or an environment, and nothing else runs unless it says release", () => {
    const plan = wf.jobs.plan as Job;
    expect(plan.environment).toBeUndefined();
    expect(secretsOf(plan)).toEqual([]);
    expect(runs(plan)).toContain("bun apps/desktop/scripts/release.ts plan");
    const step = plan.steps.find((s) => s.id === "plan");
    // It reads the tag, the release and the commit's CI gate with the read-only token, and waits
    // for the gate a bounded time.
    expect(step?.env).toEqual({ GITHUB_TOKEN: expr("github.token"), RELEASE_CI_WAIT_MINUTES: "90" });
    // It reads the commit CI validated (or the retry's), with history: which commit carries the intent.
    const checkout = plan.steps[0] as Step;
    expect(checkout.with).toMatchObject({ ref: expr("env.RELEASE_SHA"), "fetch-depth": 0, "persist-credentials": false });
    expect(wf.jobs.build?.needs).toBe("plan");
    expect(wf.jobs.publish?.needs).toEqual(["plan", "build"]);
    for (const name of ["build", "publish"]) expect([name, wf.jobs[name]?.if]).toEqual([name, "needs.plan.outputs.release == 'true'"]);
    // Both build exactly the planned commit, and check that they do.
    for (const name of ["build", "publish"]) {
      const job = wf.jobs[name] as Job;
      expect((job.steps[0] as Step).with).toMatchObject({ ref: expr("needs.plan.outputs.sha"), "persist-credentials": false });
      expect(runs(job)).toContain('test "$(git rev-parse HEAD)" = "$SHA"');
    }
  });

  test("a secret exists only in the protected environment: the signing identity and the update key in the build, the release credential in the publication", () => {
    for (const [name, job] of Object.entries(wf.jobs)) if (name !== "plan") expect([name, job.environment]).toEqual([name, "comforge-desktop-release"]);
    const build = wf.jobs.build as Job;
    expect(secretsOf(build)).toEqual([
      "secrets.APPLE_CERTIFICATE",
      "secrets.APPLE_CERTIFICATE_PASSWORD",
      "secrets.APPLE_ID",
      "secrets.APPLE_PASSWORD",
      "secrets.APPLE_SIGNING_IDENTITY",
      "secrets.APPLE_TEAM_ID",
      "secrets.TAURI_SIGNING_PRIVATE_KEY",
      "secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
    ]);
    const withSecrets = build.steps.filter((s) => JSON.stringify(s).includes("secrets."));
    expect(withSecrets.map((s) => s.name)).toEqual([
      "Decide the signing mode",
      "The update signing key is present",
      "Build the installers and the update archive (macOS, signed and notarized)",
      "Build the installers and the update archive (macOS, ad-hoc signed, not notarized)",
    ]);
    // Deciding the mode sees whether a certificate exists, and the key check whether a key exists: nothing more.
    expect(Object.keys(withSecrets[0]?.env ?? {})).toEqual(["APPLE_CERTIFICATE"]);
    expect(Object.keys(withSecrets[1]?.env ?? {})).toEqual(["TAURI_SIGNING_PRIVATE_KEY"]);
    // The ad-hoc build holds the update key and no Apple credential; the Linux build holds nothing.
    expect(Object.keys(withSecrets[3]?.env ?? {})).toEqual(["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"]);
    const linux = build.steps.find((s) => s.name === "Build the packages (Linux, no code signature)");
    expect(linux?.env).toBeUndefined();
    // Tests, the smoke test, collection and the image check run without any secret.
    for (const s of build.steps)
      if (/test|smoke|collect|inspect/.test(s.run ?? "")) expect([s.name, JSON.stringify(s).includes("secrets.")]).toEqual([s.name, false]);
    // The release credential is the owner's (a GitHub App, or a fine-grained token), as in release.yml.
    expect(secretsOf(wf.jobs.publish)).toEqual(["secrets.COMFORGE_APP_PRIVATE_KEY", "secrets.COMFORGE_RELEASE_TOKEN"]);
    // No secret and no event value is spliced into a command line.
    for (const job of Object.values(wf.jobs)) for (const run of runs(job)) expect(run.includes(expr("").slice(0, 3))).toBe(false);
  });

  test("no job widens the workflow's read-only token", () => {
    for (const [name, job] of Object.entries(wf.jobs)) expect([name, job.permissions]).toEqual([name, undefined]);
    const uncommented = text.replace(/^\s*#.*$/gm, "");
    for (const word of ["write-all", "id-token", "attestations", "contents: write", "pull_request_target"]) expect(uncommented).not.toContain(word);
  });

  test("the tests and the packaged smoke test run before anything is collected, inspected or uploaded", () => {
    const build = wf.jobs.build as Job;
    const order = [
      "bun run test:engine",
      "bun run test:native",
      "Decide the signing mode",
      "The update signing key is present",
      "Packaged smoke test",
      "release.ts collect",
      "release.ts inspect",
      "upload-artifact",
    ];
    const positions = order.map((needle) => at(build, needle));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(build.strategy?.["fail-fast"]).toBe(true);
  });

  test("a build is called what was verified of it: signed only with a verified notarization, otherwise ad hoc on macOS and unsigned on Linux", () => {
    const build = wf.jobs.build as Job;
    const decide = build.steps.find((s) => s.name === "Decide the signing mode");
    // The label is written once. No certificate on macOS means ad hoc, never unsigned: the bundle is sealed either way.
    expect(decide?.run).toContain(
      'if [ "$RUNNER_OS" != "macOS" ]; then mode=unsigned; elif [ -n "$APPLE_CERTIFICATE" ]; then mode=signed; else mode=adhoc; fi',
    );
    const verify = build.steps.find((s) => s.name === "Verify the signature and the notarization");
    expect(verify?.if).toBe("env.COMFORGE_DESKTOP_SIGNING == 'signed'");
    for (const needle of ["codesign --verify --deep --strict", "spctl --assess", "stapler validate"]) expect(verify?.run).toContain(needle);
    expect(at(build, "Verify the signature")).toBeLessThan(at(build, "release.ts collect"));
    // One build step per mode, and a configured identity never falls back to ad hoc.
    const builds = build.steps.filter((s) => (s.run ?? "").startsWith("bunx tauri build"));
    expect(builds.map((s) => s.if)).toEqual([
      "env.COMFORGE_DESKTOP_SIGNING == 'signed'",
      "env.COMFORGE_DESKTOP_SIGNING == 'adhoc'",
      "env.COMFORGE_DESKTOP_SIGNING == 'unsigned'",
    ]);
    expect(JSON.stringify(build)).not.toContain("continue-on-error");
    // The collected assets and the image check take the same label the binary was compiled with.
    expect(runs(build)).toContain('bun scripts/release.ts collect "$TARGET" "$COMFORGE_DESKTOP_SIGNING"');
    const inspect = build.steps.find((s) => (s.run ?? "").includes("release.ts inspect"));
    expect(inspect?.run).toBe('bun scripts/release.ts inspect "$TARGET" "$COMFORGE_DESKTOP_SIGNING"');
    expect(inspect?.if).toBe("runner.os == 'macOS'");
    // Nothing weakens the operating system's own check, and nothing is built without a signature step.
    for (const word of ["--no-sign", "spctl --master-disable", "xattr -d", "xattr -c", "quarantine"]) expect(text).not.toContain(word);
  });

  test("an update archive is never shipped unsigned: without the owner's key the macOS build fails before it builds", () => {
    const build = wf.jobs.build as Job;
    const key = build.steps.find((s) => s.name === "The update signing key is present");
    expect(key?.if).toBe("runner.os == 'macOS'");
    expect(key?.run).toContain('if [ -z "$TAURI_SIGNING_PRIVATE_KEY" ]; then');
    expect(key?.run).toContain("exit 1");
    expect(at(build, "The update signing key is present")).toBeLessThan(at(build, "bunx tauri build"));
    // Both macOS builds use the release overlay that makes the signed update archive; Linux does not.
    const builds = build.steps.filter((s) => (s.run ?? "").startsWith("bunx tauri build"));
    expect(builds.map((s) => s.run)).toEqual([
      'bunx tauri build --target "$TARGET" --config src-tauri/tauri.release.conf.json',
      'bunx tauri build --target "$TARGET" --config src-tauri/tauri.release.conf.json',
      'bunx tauri build --target "$TARGET"',
    ]);
    // CI's candidates are built without the overlay, so they need no key (ci.yml's desktop job).
    const ci = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
    expect(ci).not.toContain("tauri.release.conf.json");
    expect(ci).not.toContain("TAURI_SIGNING");
  });

  test("the targets are the ones CI builds and smoke-tests, and none is Windows", () => {
    const targets = (wf.jobs.build?.strategy?.matrix?.include ?? []).map((m) => m.target);
    const ci = Bun.YAML.parse(readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };
    // CI's cells come from the classifier (tooling/ci/impact.ts); its full mode is every target.
    expect(targets).toEqual(DESKTOP_TARGETS.map((m) => m.target));
    expect(String(ci.jobs.desktop?.strategy?.matrix?.include)).toContain("needs.impact.outputs.desktop-matrix");
    expect(targets.some((t) => t.includes("windows"))).toBe(false);
  });

  test("publication verifies every file again, stages a draft on the exact commit, reads it back, and only then publishes", () => {
    const publish = wf.jobs.publish as Job;
    const order = [
      "release.ts verify release-assets",
      "gh release view",
      "gh release create",
      "gh release upload",
      "publication release-assets staged.json complete",
      "gh release edit",
      "release.ts confirm release-assets",
    ];
    const positions = order.map((needle) => at(publish, needle));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    const create = publish.steps.find((s) => (s.run ?? "").includes("gh release create"));
    // A draft on the planned commit: the tag does not exist until the read-back passed.
    expect(create?.run).toContain('gh release create "$TAG" --draft --target "$SHA"');
    expect(create?.if).toBe("steps.publication.outputs.action == 'create'");
    // Stable only when the policy says so; anything else (preview, or no answer) is a pre-release.
    expect(at(publish, "release.ts channel release-assets")).toBeLessThan(at(publish, "release create"));
    expect(create?.run).toContain('if [ "$CHANNEL" != "stable" ]; then');
    expect(create?.run).toContain("--prerelease");
    expect((publish as unknown as { env: Record<string, string> }).env).toEqual({
      TAG: expr("needs.plan.outputs.tag"),
      VERSION: expr("needs.plan.outputs.version"),
      SHA: expr("needs.plan.outputs.sha"),
    });
    // Without the owner's credential nothing is staged, and the run says what is missing.
    const there = publish.steps.find((s) => s.id === "publication");
    expect(there?.run).toContain('if [ -z "$GH_TOKEN" ]; then');
    expect(there?.run).toContain("bun apps/desktop/scripts/release.ts publication release-assets existing.json");
    // Only what the plan of the existing release names is uploaded; a finished release is left alone.
    const upload = publish.steps.find((s) => (s.run ?? "").includes("gh release upload"));
    expect(upload?.run).toBe('gh release upload "$TAG" $UPLOAD');
    expect(upload?.if).toBe("steps.publication.outputs.action != 'done' && steps.publication.outputs.upload != ''");
    expect(text).not.toContain("--clobber");
    const edit = publish.steps.find((s) => (s.run ?? "").includes("gh release edit"));
    expect(edit?.run).toBe('gh release edit "$TAG" --draft=false');
    expect(edit?.if).toBe("steps.publication.outputs.action != 'done'");
    // The read-back downloads what GitHub holds and verifies it against its own records.
    const readBack = publish.steps.find((s) => (s.run ?? "").includes("staged.json complete"));
    expect(readBack?.run).toContain('gh release download "$TAG" --dir staged-assets');
    expect(readBack?.run).toContain("bun apps/desktop/scripts/release.ts verify staged-assets");
    // The confirmation after publication sends no credential.
    const confirm = publish.steps.find((s) => (s.run ?? "").includes("release.ts confirm"));
    expect(confirm?.env).toBeUndefined();
    // It never merges, pushes a branch or a tag with git, deletes a release, or publishes a package.
    for (const word of ["git push", "git tag", "gh pr merge", "npm publish", "bun publish", "gh release delete", "gh release delete-asset", "--verify-tag"])
      expect(text.replace(/^\s*#.*$/gm, "")).not.toContain(word);
  });

  test("the update feed is not advanced by the workflow: it writes nothing to the repository or to a host", () => {
    const uncommented = text.replace(/^\s*#.*$/gm, "");
    for (const word of ["wrangler", "CLOUDFLARE", "git commit", "gh pr create", "gh api -X", "--method"])
      expect([word, uncommented.includes(word)]).toEqual([word, false]);
    // The record that carries the feed is a release file; a person commits it under releases/desktop/.
    expect(runs(wf.jobs.publish)).toContain(
      [
        "bun apps/desktop/scripts/release.ts verify release-assets",
        "bun apps/desktop/scripts/release.ts channel release-assets",
        "bun apps/desktop/scripts/release.ts record release-assets",
        "bun apps/desktop/scripts/release.ts notes release-assets > release-notes.md\n",
      ].join("\n"),
    );
  });

  test("every action is pinned to a full commit SHA", () => {
    for (const job of Object.values(wf.jobs)) for (const s of job.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});
