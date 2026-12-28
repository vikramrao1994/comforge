import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { decide, loadGraph } from "../../tooling/ci/impact";
import { PACKAGES } from "../../tooling/release/packages";

/**
 * Deployment and publication isolation (docs/contributing/ci.md#website-deployment): the website
 * path can never publish a package, a package change never makes CI build or deploy the site,
 * and the only deployment from main is the knowledge host's, by CI's knowledge-deploy job.
 */
const REPO = path.resolve(import.meta.dir, "../..");
const yaml = (file: string) => Bun.YAML.parse(readFileSync(path.join(REPO, file), "utf8")) as Record<string, unknown>;
const GRAPH = loadGraph(REPO);
const onMain = (files: string[]) => decide({ event: "push", ref: "refs/heads/main", base: "a".repeat(40), head: "b".repeat(40), files, graph: GRAPH });

describe("publication", () => {
  test("main carries four workflows; none publishes a package from CI, and CI deploys only the knowledge host", () => {
    // desktop-release.yml publishes the desktop installers, from a release intent merged to main (tests/release/desktopRelease.test.ts).
    expect(readdirSync(path.join(REPO, ".github/workflows")).sort()).toEqual(["ci.yml", "desktop-release.yml", "release.yml", "verification-engine.yml"]);
    const desktop = readFileSync(path.join(REPO, ".github/workflows/desktop-release.yml"), "utf8");
    for (const word of ["npm publish", "bun publish", "wrangler", "NPM_TOKEN", "NODE_AUTH_TOKEN", "CLOUDFLARE"]) expect(desktop).not.toContain(word);
    const ci = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
    for (const word of ["npm publish", "bun publish", "wrangler deploy", "wrangler pages", "NPM_TOKEN", "NODE_AUTH_TOKEN"]) expect(ci).not.toContain(word);
    // The one secret is the knowledge host's Cloudflare token, in the knowledge-deploy job.
    const jobs = (yaml(".github/workflows/ci.yml") as { jobs: Record<string, unknown> }).jobs;
    expect(
      Object.entries(jobs)
        .filter(([, job]) => JSON.stringify(job).includes("secrets."))
        .map(([id]) => id),
    ).toEqual(["knowledge-deploy"]);
    expect(ci.match(/secrets\.[A-Z_]+/g)).toEqual(["secrets.CLOUDFLARE_API_TOKEN"]);
  });

  test("the optional verification engine's workflow only reads: no secret, no publication, no push or pull request starts it", () => {
    const file = ".github/workflows/verification-engine.yml";
    const text = readFileSync(path.join(REPO, file), "utf8");
    const flow = yaml(file) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { permissions?: unknown; environment?: unknown }> };
    expect(Object.keys(flow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(flow.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(flow.jobs)) expect([job.permissions, job.environment]).toEqual([undefined, undefined]);
    expect(text).not.toMatch(/secrets\.|npm publish|bun publish|wrangler|upload-artifact|gh release|git push/);
    // The compiler is refused unless its digest is the recipe's.
    expect(text).toContain("packages/verification/engine/build.sh");
  });

  test("each npm workflow runs only for a tag of its own package, which only the release job creates", () => {
    for (const profile of Object.values(PACKAGES)) {
      const asset = profile.assets[profile.npmWorkflow] as string;
      expect(yaml(asset).on).toEqual({ push: { tags: [`${profile.tagPrefix}*`] } });
    }
  });

  test("the release workflow starts only from CI on main or a manual dispatch, never from a website build", () => {
    const on = yaml(".github/workflows/release.yml").on as Record<string, unknown>;
    expect(Object.keys(on).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect((on.workflow_run as { workflows: string[] }).workflows).toEqual(["CI"]);
  });

  test("the website's build names no publication and no credential", () => {
    const wrangler = readFileSync(path.join(REPO, "wrangler.jsonc"), "utf8");
    const site = JSON.parse(readFileSync(path.join(REPO, "apps/website/package.json"), "utf8")) as { scripts: Record<string, string> };
    for (const text of [wrangler, JSON.stringify(site.scripts)]) {
      expect(text).not.toContain("npm publish");
      expect(text).not.toContain("bun publish");
      expect(text).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/);
    }
  });
});

describe("deployment eligibility on main", () => {
  test("a package-only change on main is never eligible, and CI does not build the site for it", () => {
    const d = onMain(["packages/mcp/src/server.ts", "packages/mcp/test/server.test.ts"]);
    expect(d.deployment.eligible).toBe(false);
    expect(d.jobs.website.run).toBe(false);
  });
  test("a website change on main is eligible and builds the site; it never runs a package release", () => {
    const d = onMain(["apps/website/app/pages/index.vue"]);
    expect(d.deployment).toEqual({ eligible: true, reason: "main changed 1 website source(s)" });
    // The release workflow decides publication from release intents, never from CI's routing; a
    // website change carries none, and the rehearsal it triggers on main publishes nothing.
    expect(d.categories).toEqual({ website: 1 });
  });
});
