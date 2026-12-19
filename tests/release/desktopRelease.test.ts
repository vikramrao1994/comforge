import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DESKTOP_TARGETS } from "../../tooling/ci/impact";

/**
 * The desktop release workflow (docs/decisions/0015-dispatcher-desktop.md): it starts only from an
 * owner's tag on main, builds and signs only inside the protected environment, calls a build signed
 * only after verifying it, never widens its own token, and publishes only what still matches its
 * recorded checksums, with the owner's release credential.
 */
type Step = { id?: string; if?: string; name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = {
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
  permissions: Record<string, string>;
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
};
const runs = (job: Job | undefined) => (job?.steps ?? []).map((s) => s.run ?? "");
const at = (job: Job | undefined, needle: string) => (job?.steps ?? []).findIndex((s) => `${s.name ?? ""}\n${s.run ?? ""}\n${s.uses ?? ""}`.includes(needle));
const secretsOf = (job: Job | undefined) => [...new Set(JSON.stringify(job).match(/secrets\.[A-Z_]+/g) ?? [])].sort();

describe("desktop-release.yml", () => {
  test("starts only from a desktop tag: never a pull request, a branch, a schedule or another workflow", () => {
    expect(wf.on).toEqual({ push: { tags: ["desktop/v*"] } });
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(wf.concurrency).toEqual({ group: "comforge-desktop-release", "cancel-in-progress": false });
    expect(Object.keys(wf.jobs)).toEqual(["verify", "build", "publish"]);
  });

  test("the tag is checked before anything is built, without a secret or an environment", () => {
    const verify = wf.jobs.verify as Job;
    expect(verify.environment).toBeUndefined();
    expect(secretsOf(verify)).toEqual([]);
    expect(runs(verify)).toContain("bun apps/desktop/scripts/release.ts check");
    expect(wf.jobs.build?.needs).toBe("verify");
    expect(wf.jobs.publish?.needs).toEqual(["verify", "build"]);
  });

  test("a secret exists only in the protected environment: the signing identity in the build, the release credential in the publication", () => {
    for (const [name, job] of Object.entries(wf.jobs)) if (name !== "verify") expect([name, job.environment]).toEqual([name, "comforge-desktop-release"]);
    const build = wf.jobs.build as Job;
    expect(secretsOf(build).every((s) => s.startsWith("secrets.APPLE_"))).toBe(true);
    const withSecrets = build.steps.filter((s) => JSON.stringify(s).includes("secrets."));
    expect(withSecrets.map((s) => s.name)).toEqual(["Decide the signing mode", "Build the installers (signed and notarized)"]);
    // Deciding the mode sees whether a certificate exists, nothing more.
    expect(Object.keys(withSecrets[0]?.env ?? {})).toEqual(["APPLE_CERTIFICATE"]);
    // The release credential is the owner's (a GitHub App, or a fine-grained token), as in release.yml.
    expect(secretsOf(wf.jobs.publish)).toEqual(["secrets.COMFORGE_APP_PRIVATE_KEY", "secrets.COMFORGE_RELEASE_TOKEN"]);
    // No secret and no event value is spliced into a command line.
    for (const job of Object.values(wf.jobs)) for (const run of runs(job)) expect(run.includes(expr("").slice(0, 3))).toBe(false);
  });

  test("no job widens the workflow's read-only token", () => {
    for (const [name, job] of Object.entries(wf.jobs)) expect([name, job.permissions]).toEqual([name, undefined]);
    const uncommented = text.replace(/^\s*#.*$/gm, "");
    for (const word of ["write-all", "id-token", "attestations", "contents: write"]) expect(uncommented).not.toContain(word);
  });

  test("the tests and the packaged smoke test run before anything is collected or uploaded", () => {
    const build = wf.jobs.build as Job;
    const order = ["bun run test:engine", "bun run test:native", "Decide the signing mode", "Packaged smoke test", "release.ts collect", "upload-artifact"];
    const positions = order.map((needle) => at(build, needle));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(build.strategy?.["fail-fast"]).toBe(true);
  });

  test("a build is called signed only if it verifies as signed and notarized", () => {
    const build = wf.jobs.build as Job;
    const decide = build.steps.find((s) => s.name === "Decide the signing mode");
    // Unsigned unless a certificate is present on macOS; the label is written once.
    expect(decide?.run).toContain('if [ "$RUNNER_OS" = "macOS" ] && [ -n "$APPLE_CERTIFICATE" ]; then mode=signed; else mode=unsigned; fi');
    const verify = build.steps.find((s) => s.name === "Verify the signature and the notarization");
    expect(verify?.if).toBe("env.COMFORGE_DESKTOP_SIGNING == 'signed'");
    for (const needle of ["codesign --verify --deep --strict", "spctl --assess", "stapler validate"]) expect(verify?.run).toContain(needle);
    expect(at(build, "Verify the signature")).toBeLessThan(at(build, "release.ts collect"));
    // The collected assets take the same label the binary was compiled with.
    expect(runs(build)).toContain('bun scripts/release.ts collect "$TARGET" "$COMFORGE_DESKTOP_SIGNING"');
    // Nothing weakens the operating system's own check.
    for (const word of ["--no-sign", "spctl --master-disable", "xattr -d", "quarantine"]) expect(text).not.toContain(word);
  });

  test("the targets are the ones CI builds and smoke-tests, and none is Windows", () => {
    const targets = (wf.jobs.build?.strategy?.matrix?.include ?? []).map((m) => m.target);
    const ci = Bun.YAML.parse(readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };
    // CI's cells come from the classifier (tooling/ci/impact.ts); its full mode is every target.
    expect(targets).toEqual(DESKTOP_TARGETS.map((m) => m.target));
    expect(String(ci.jobs.desktop?.strategy?.matrix?.include)).toContain("needs.impact.outputs.desktop-matrix");
    expect(targets.some((t) => t.includes("windows"))).toBe(false);
  });

  test("publication verifies every asset again, creates the release on the pushed tag, and lets the release policy decide the channel", () => {
    const publish = wf.jobs.publish as Job;
    expect(at(publish, "release.ts verify release-assets")).toBeLessThan(at(publish, "gh release create"));
    const create = publish.steps.find((s) => (s.run ?? "").includes("gh release create"));
    expect(create?.run).toContain('gh release create "$TAG" --verify-tag');
    // Stable only when the policy says so; anything else (preview, or no answer) is a pre-release.
    expect(at(publish, "release.ts channel release-assets")).toBeLessThan(at(publish, "release create"));
    expect(create?.run).toContain('if [ "$CHANNEL" != "stable" ]; then');
    expect(create?.run).toContain("--prerelease");
    expect(create?.run).not.toContain("unsigned-preview*");
    expect(create?.env).toEqual({
      GH_TOKEN: expr("steps.app-token.outputs.token || secrets.COMFORGE_RELEASE_TOKEN"),
      TAG: expr("github.ref_name"),
      VERSION: expr("needs.verify.outputs.version"),
      CHANNEL: expr("steps.channel.outputs.channel"),
    });
    // Without the owner's credential nothing is published, and the run says what is missing.
    expect(create?.run).toContain('if [ -z "$GH_TOKEN" ]; then');
    // It never merges, pushes a branch or a tag, or publishes a package.
    for (const word of ["git push", "gh pr merge", "npm publish", "bun publish", "gh release edit", "gh release delete"]) expect(text).not.toContain(word);
  });

  test("every action is pinned to a full commit SHA", () => {
    for (const job of Object.values(wf.jobs)) for (const s of job.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});
