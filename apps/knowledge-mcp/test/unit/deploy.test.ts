import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  activate,
  activeVersionId,
  assessCi,
  type BuildManifest,
  buildManifestFor,
  type CiVerdict,
  decideDeploy,
  exitFor,
  type Ports,
  type ProbeResult,
  parseArgs,
  RECORD_SCHEMA,
  uploadedVersionId,
  verifyArtifact,
  versionMessage,
  versionMessageFor,
  versionTag,
} from "../../scripts/deploy.ts";
import { sha256Hex } from "../../src/snapshotFormat.ts";
import { headSnapshot } from "../support/fixture.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const PASSED: CiVerdict = { state: "passed" };

describe("the gate", () => {
  const base = {
    commit: B,
    mainHead: B,
    onMain: true,
    newerHeadCi: null,
    activeTag: A,
    relation: "ancestor",
    firstDeployment: false,
    ci: PASSED,
  } as const;

  test("advances production only forward, from a tagged ancestor, for a main commit whose CI passed", () => {
    expect(decideDeploy(base)).toMatchObject({
      deploy: true,
      reason: expect.stringContaining("advances"),
    });
  });

  test("refuses every unsafe or unknown situation, and no-ops the harmless ones", () => {
    const cases: [string, Partial<Parameters<typeof decideDeploy>[0]>, 0 | 1][] = [
      ["already active", { activeTag: B, relation: "equal" }, 0],
      [
        "an older run after a newer one activated (rerun, reordering)",
        { activeTag: C, relation: "descendant" },
        0,
      ],
      ["superseded by a newer head whose CI passed", { mainHead: C, newerHeadCi: PASSED }, 0],
      ["main unreadable", { mainHead: null }, 1],
      ["not on main (a pull request or arbitrary commit)", { onMain: false }, 1],
      ["history missing", { onMain: null }, 1],
      ["active commit unrelated (out of order)", { relation: "unrelated" }, 1],
      ["active version without a commit tag", { activeTag: null, relation: "untagged" }, 1],
      ["active version unreadable", { activeTag: null, relation: null }, 1],
      ["first deployment without authorization", { activeTag: null, relation: "none" }, 1],
      ["malformed commit", { commit: "HEAD" }, 1],
      ["CI still running", { ci: { state: "pending", detail: "in_progress" } }, 1],
      ["CI failed or cancelled", { ci: { state: "failed", detail: "cancelled" } }, 1],
      ["no CI run for this commit", { ci: { state: "missing", detail: "none" } }, 1],
      ["CI unreadable", { ci: { state: "unreadable", detail: "rate limited" } }, 1],
    ];
    for (const [name, over, exit] of cases)
      expect({ name, d: decideDeploy({ ...base, ...over }) }).toMatchObject({
        name,
        d: { deploy: false, exit },
      });
  });

  test("the newest validated head deploys even when main moved to a head whose CI has not passed", () => {
    for (const newerHeadCi of [
      { state: "pending", detail: "in_progress" },
      { state: "failed", detail: "failure" },
    ] as CiVerdict[])
      expect(decideDeploy({ ...base, mainHead: C, newerHeadCi }).deploy).toBe(true);
  });

  test("a first deployment needs the explicit switch and still needs CI", () => {
    const first = { ...base, activeTag: null, relation: "none" as const, firstDeployment: true };
    expect(decideDeploy(first).deploy).toBe(true);
    expect(decideDeploy({ ...first, ci: { state: "pending", detail: "queued" } }).deploy).toBe(
      false,
    );
  });
});

describe("wrangler answers", () => {
  test("reads the active version, its tag and message, and nothing that is not there", () => {
    expect(activeVersionId({ versions: [{ version_id: "v1", percentage: 100 }] })).toBe("v1");
    expect(
      activeVersionId({
        versions: [
          { version_id: "v1", percentage: 50 },
          { version_id: "v2", percentage: 50 },
        ],
      }),
    ).toBeNull();
    expect(activeVersionId(null)).toBeNull();
    expect(versionTag({ annotations: { "workers/tag": A } })).toBe(A);
    expect(versionMessage({ annotations: { "workers/message": "m" } })).toBe("m");
    expect(versionTag({ annotations: {} })).toBeNull();
    const id = "0f6d7a2e-1b2c-4d3e-8f90-123456789abc";
    expect(uploadedVersionId(`Uploaded comforge-knowledge-mcp\nCurrent Version ID: ${id}\n`)).toBe(
      id,
    );
    expect(uploadedVersionId("nothing")).toBeNull();
  });
});

describe("the exact-head CI verdict", () => {
  const REPO = { full_name: "vikramrao1994/comforge" };
  const run = (over: Record<string, unknown> = {}) => ({
    id: 10,
    path: ".github/workflows/ci.yml",
    event: "push",
    head_branch: "main",
    head_sha: B,
    status: "completed",
    conclusion: "success",
    head_repository: REPO,
    repository: REPO,
    ...over,
  });
  const job = (name: string, conclusion: string, head_sha = B) => ({ name, conclusion, head_sha });
  const HOST = "Knowledge MCP host · snapshot, Worker build, workerd tests";
  const okJobs = {
    jobs: [job("Impact routing", "success"), job(HOST, "success"), job("CI gate", "success")],
  };
  const verdict = (runs: unknown[], jobs: unknown = okJobs, expectRun?: number) =>
    assessCi(B, { workflow_runs: runs }, () => jobs, expectRun);

  test("passes only the push run of ci.yml on main at exactly this commit, with the gate green", () => {
    expect(verdict([run()])).toEqual({ state: "passed", runId: 10, hostJob: "success" });
  });

  test("a host job routed off still passes: every main revision deploys (report-only, non-doc)", () => {
    expect(verdict([run()], { jobs: [job("CI gate", "success"), job(HOST, "skipped")] })).toEqual({
      state: "passed",
      runId: 10,
      hostJob: "skipped",
    });
  });

  test("a run still in progress passes on its gate's success alone: the deployment job runs inside it", () => {
    expect(verdict([run({ status: "in_progress", conclusion: null })])).toMatchObject({
      state: "passed",
    });
    const running = { jobs: [job("CI gate", null as unknown as string), job(HOST, "success")] };
    expect(verdict([run({ status: "in_progress", conclusion: null })], running).state).toBe(
      "pending",
    );
    expect(verdict([run({ status: "queued", conclusion: null })], { jobs: [] }).state).toBe(
      "failed",
    );
    const gateFailed = { jobs: [job("CI gate", "failure"), job(HOST, "success")] };
    expect(verdict([run({ status: "in_progress", conclusion: null })], gateFailed).state).toBe(
      "failed",
    );
  });

  test("a failed or cancelled run does not pass", () => {
    expect(verdict([run({ conclusion: "failure" })]).state).toBe("failed");
    expect(verdict([run({ conclusion: "cancelled" })]).state).toBe("failed");
    expect(verdict([run({ conclusion: "skipped" })]).state).toBe("failed");
  });

  test("runs that are not this repository's push to main at this commit are ignored", () => {
    for (const over of [
      { head_sha: A }, // another commit
      { event: "pull_request" }, // a pull request run, even at the same head
      { event: "merge_group" },
      { event: "workflow_dispatch" },
      { head_branch: "feature" },
      { path: ".github/workflows/other.yml" }, // another workflow, even one named CI
      { head_repository: { full_name: "someone/fork" } }, // a fork's branch named main
      { repository: { full_name: "someone/fork" } },
      { id: "10" },
    ])
      expect({ over, v: verdict([run(over)]).state }).toEqual({ over, v: "missing" });
    expect(verdict([]).state).toBe("missing");
  });

  test("the newest matching run decides, and must be the run that triggered the deployment", () => {
    expect(verdict([run({ id: 10 }), run({ id: 11, conclusion: "failure" })]).state).toBe("failed");
    expect(verdict([run({ id: 12 }), run({ id: 11, conclusion: "failure" })]).state).toBe("passed");
    expect(verdict([run({ id: 12 })], okJobs, 12).state).toBe("passed");
    expect(verdict([run({ id: 12 }), run({ id: 11 })], okJobs, 11)).toMatchObject({
      state: "failed",
      detail: expect.stringContaining("not the newest"),
    });
  });

  test("the gate and the host job must each be present once, for this commit, and not failed", () => {
    const states = (jobs: unknown) => verdict([run()], jobs).state;
    expect(states({ jobs: [job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success")] })).toBe("failed");
    expect(states({ jobs: [...okJobs.jobs, job("CI gate", "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success", A), job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "failure"), job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "skipped"), job(HOST, "success")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success"), job(HOST, "failure")] })).toBe("failed");
    expect(states({ jobs: [job("CI gate", "success"), job(HOST, "cancelled")] })).toBe("failed");
    expect(states(null)).toBe("unreadable");
  });

  test("malformed API answers are unreadable, never passed", () => {
    expect(assessCi(B, null, () => okJobs).state).toBe("unreadable");
    expect(assessCi(B, { message: "API rate limit exceeded" }, () => okJobs).state).toBe(
      "unreadable",
    );
  });

  test("the live GitHub shape: main before this host existed has no host job, so nothing deploys", () => {
    const live = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, "..", "fixtures", "github-ci-ac5408f.json"),
        "utf8",
      ),
    );
    const sha = live.runs.workflow_runs[0].head_sha as string;
    expect(assessCi(sha, live.runs, () => live.jobs)).toEqual({
      state: "failed",
      detail: "Knowledge MCP host: not exactly one",
    });
    // The same answer with a green host job added passes: the fields read are the real ones.
    const withHost = { jobs: [...live.jobs.jobs, job(HOST, "success", sha)] };
    expect(assessCi(sha, live.runs, () => withHost)).toMatchObject({ state: "passed" });
  });
});

describe("the build manifest and the artifact", async () => {
  const snap = await headSnapshot();
  const rev = snap.manifest.revision;
  // As esbuild prints it: a single-quoted literal with newlines escaped.
  const literal = (text: string) =>
    `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;
  const worker = `export const MANIFEST_TEXT = ${literal(snap.manifestText)};\n// bundle`;
  const files = () => ({
    worker,
    manifest: snap.manifestText,
    build: JSON.stringify(buildManifestFor(rev, worker, snap.manifestText)),
  });

  test("binds revision, worker checksum, manifest checksum, logical and policy digest", () => {
    const m = buildManifestFor(rev, worker, snap.manifestText);
    expect(m.revision).toBe(rev);
    expect(m.worker.sha256).toBe(sha256Hex(worker));
    expect(m.snapshotManifest).toMatchObject({
      sha256: sha256Hex(snap.manifestText),
      logicalDigest: snap.manifest.bundle.logicalDigest,
      policyDigest: snap.manifest.corpusPolicy.digest,
    });
    expect(verifyArtifact(files(), rev, m.worker.sha256)).toEqual(m);
  });

  test("refuses a mismatched revision, bundle, manifest, build manifest or reported checksum", () => {
    const f = files();
    const tampered: [string, () => unknown][] = [
      ["another revision", () => verifyArtifact(f, A)],
      [
        "a bundle that does not embed the manifest",
        () => buildManifestFor(rev, "export {}", snap.manifestText),
      ],
      [
        "a bundle that embeds another snapshot",
        () =>
          buildManifestFor(
            rev,
            worker.replace(snap.manifest.snapshot.sha256, "f".repeat(64)),
            snap.manifestText,
          ),
      ],
      ["a changed bundle", () => verifyArtifact({ ...f, worker: `${worker} ` }, rev)],
      [
        "a changed snapshot manifest",
        () => verifyArtifact({ ...f, manifest: `${snap.manifestText} ` }, rev),
      ],
      [
        "a changed build manifest",
        () =>
          verifyArtifact({ ...f, build: f.build.replace(/"documents":\d+/, '"documents":1') }, rev),
      ],
      ["not a build manifest", () => verifyArtifact({ ...f, build: "{}" }, rev)],
      ["not the checksum the build job reported", () => verifyArtifact(f, rev, "0".repeat(64))],
    ];
    for (const [name, run] of tampered) expect(run, name).toThrow();
  });
});

describe("activation against a fake Cloudflare and GitHub", () => {
  const BUILD: BuildManifest = {
    schema: "comforge-knowledge-build/v1",
    repository: "vikramrao1994/comforge",
    revision: B,
    host: "0.1.0",
    worker: { file: "worker.js", sha256: "1".repeat(64), bytes: 10 },
    snapshotManifest: {
      file: "manifest.json",
      sha256: "2".repeat(64),
      logicalDigest: "d",
      policyDigest: "p",
      documents: 1,
      sections: 1,
    },
  };
  const OK_PROBE: ProbeResult = {
    ok: true,
    health: 200,
    anonymousMcp: 401,
    challenge: true,
    attempts: 1,
  };
  const BAD_PROBE: ProbeResult = {
    ok: false,
    health: 500,
    anonymousMcp: 500,
    challenge: false,
    attempts: 6,
  };
  // Linear history A → B → C.
  const ORDER = [A, B, C];

  function fake(
    opts: {
      active?: string | null; // tag of the active version; null = untagged; undefined = no Worker yet
      mainHead?: string | null;
      ci?: Record<string, CiVerdict>;
      deployFails?: "before-upload" | "after-upload";
      notActivated?: boolean;
      concurrent?: string;
      probe?: ProbeResult[];
      rollbackFails?: boolean;
      wranglerDown?: boolean;
      /** A new version's metadata reads back only after this many `versions view` calls. */
      viewLag?: number;
    } = {},
  ) {
    const versions = new Map<string, { tag: string | null; message: string | null }>();
    let active: string | null = null;
    if (opts.active !== undefined) {
      versions.set("v-prev", { tag: opts.active, message: "worker sha256:old" });
      active = "v-prev";
    }
    const calls: string[][] = [];
    const probes = [...(opts.probe ?? [OK_PROBE])];
    let n = 0;
    let viewCalls = 0;
    const ports: Ports = {
      wrangler(args) {
        calls.push(args);
        if (opts.wranglerDown)
          return { ok: false, out: "", err: "Authentication error [code: 10000]" };
        const [cmd, sub] = args;
        if (cmd === "deployments" && sub === "status") {
          if (!active)
            return { ok: false, out: "", err: "There are no deployments for this Worker" };
          return {
            ok: true,
            out: JSON.stringify({ versions: [{ version_id: active, percentage: 100 }] }),
            err: "",
          };
        }
        if (cmd === "versions" && sub === "view") {
          if (args[2] !== "v-prev" && opts.viewLag !== undefined && viewCalls++ < opts.viewLag)
            return { ok: false, out: "", err: "version not found" };
          const v = versions.get(args[2] as string);
          return v
            ? {
                ok: true,
                out: JSON.stringify({
                  id: args[2],
                  annotations: { "workers/tag": v.tag, "workers/message": v.message },
                }),
                err: "",
              }
            : { ok: false, out: "", err: "not found" };
        }
        if (cmd === "deploy") {
          if (opts.deployFails === "before-upload")
            return { ok: false, out: "", err: "upload failed" };
          const id = `00000000-0000-4000-8000-00000000000${++n}`;
          versions.set(id, {
            tag: args[args.indexOf("--tag") + 1] as string,
            message: args[args.indexOf("--message") + 1] as string,
          });
          if (opts.deployFails === "after-upload")
            return { ok: false, out: `Current Version ID: ${id}`, err: "activation failed" };
          if (!opts.notActivated) active = id;
          if (opts.concurrent) {
            versions.set("v-other", { tag: opts.concurrent, message: "worker sha256:other" });
            active = "v-other";
          }
          return {
            ok: true,
            out: `Uploaded comforge-knowledge-mcp\nCurrent Version ID: ${id}`,
            err: "",
          };
        }
        if (cmd === "rollback") {
          if (opts.rollbackFails) return { ok: false, out: "", err: "rollback failed" };
          active = args[1] as string;
          return { ok: true, out: "", err: "" };
        }
        return { ok: false, out: "", err: `unexpected: ${args.join(" ")}` };
      },
      isAncestor: (a, b) =>
        ORDER.includes(a) && ORDER.includes(b) && ORDER.indexOf(a) <= ORDER.indexOf(b),
      mainHead: async () => (opts.mainHead === undefined ? B : opts.mainHead),
      ci: async (commit) =>
        opts.ci?.[commit] ?? (commit === B ? PASSED : { state: "pending", detail: "in_progress" }),
      probe: async () => probes.shift() ?? OK_PROBE,
      now: () => "2026-12-08T00:00:00.000Z",
      log: () => {},
      sleep: async () => {},
    };
    return {
      ports,
      calls,
      state: () => ({ active, tag: active ? versions.get(active)?.tag : null }),
    };
  }
  const run = (f: ReturnType<typeof fake>, over: Partial<Parameters<typeof activate>[1]> = {}) =>
    activate(f.ports, {
      commit: B,
      build: BUILD,
      ciRunId: 10,
      firstDeployment: false,
      plan: false,
      ...over,
    });
  const deploys = (f: ReturnType<typeof fake>) => f.calls.filter((c) => c[0] === "deploy");

  test("success: one tagged deploy of the verified bundle, read back, probed and recorded", async () => {
    const f = fake({ active: A });
    const r = await run(f);
    expect(r).toMatchObject({
      schema: RECORD_SCHEMA,
      status: "activated",
      revision: B,
      ciRunId: 10,
      mainHead: B,
      previous: { versionId: "v-prev", revision: A },
      active: { revision: B },
      probe: OK_PROBE,
      retry: "",
    });
    expect(deploys(f)).toEqual([
      [
        "deploy",
        "--env",
        "production",
        "--tag",
        B,
        "--message",
        versionMessageFor(BUILD.worker.sha256),
        "--strict",
      ],
    ]);
    expect(exitFor(r.status)).toBe(0);
  });

  test("runtime secrets are never touched: no secret, versions deploy or rollback command on success", async () => {
    const f = fake({ active: A });
    await run(f);
    const verbs = f.calls.map((c) => c.slice(0, 2).join(" "));
    expect(verbs.filter((v) => /secret|versions deploy|versions upload|rollback/.test(v))).toEqual(
      [],
    );
    expect(JSON.stringify(f.calls)).not.toMatch(/secret|--keep-vars|--secrets-file/);
  });

  test("no-ops: already active, an older rerun after a newer activation, a superseded head", async () => {
    for (const [name, f, reason] of [
      ["already active", fake({ active: B }), "already active"],
      [
        "older run after newer activation",
        fake({ active: C, mainHead: C, ci: { [B]: PASSED, [C]: PASSED } }),
        "never moves back",
      ],
      [
        "superseded by C whose CI passed",
        fake({ active: A, mainHead: C, ci: { [B]: PASSED, [C]: PASSED } }),
        "superseded",
      ],
    ] as const) {
      const r = await run(f);
      expect({ name, status: r.status, reason: r.reason.includes(reason) }).toEqual({
        name,
        status: "skipped",
        reason: true,
      });
      expect(deploys(f)).toEqual([]);
    }
  });

  test("rapid consecutive merges: B deploys while C's CI is still running, then C advances from B", async () => {
    const f = fake({
      active: A,
      mainHead: C,
      ci: { [B]: PASSED, [C]: { state: "pending", detail: "in_progress" } },
    });
    expect((await run(f)).status).toBe("activated");
    expect(f.state().tag).toBe(B);
    const later = fake({ active: B, mainHead: C, ci: { [B]: PASSED, [C]: PASSED } });
    expect((await run(later, { commit: C })).status).toBe("activated");
    expect(later.state().tag).toBe(C);
  });

  test("refusals deploy nothing: CI failed, cancelled, skipped gate, missing, wrong head, untagged or unreadable active", async () => {
    const cases: [string, ReturnType<typeof fake>][] = [
      ["CI failed", fake({ active: A, ci: { [B]: { state: "failed", detail: "failure" } } })],
      [
        "CI cancelled",
        fake({
          active: A,
          ci: { [B]: { state: "failed", detail: "CI run 10 concluded cancelled" } },
        }),
      ],
      [
        "gate skipped",
        fake({ active: A, ci: { [B]: { state: "failed", detail: "CI gate: skipped" } } }),
      ],
      [
        "no CI run (a pull request head)",
        fake({ active: A, ci: { [B]: { state: "missing", detail: "none" } } }),
      ],
      ["main unreadable", fake({ active: A, mainHead: null })],
      ["not on main", fake({ active: A, mainHead: A })],
      ["untagged active version", fake({ active: null })],
      ["no Worker, no first-deployment switch", fake()],
      ["Cloudflare unreadable (bad credential)", fake({ active: A, wranglerDown: true })],
    ];
    for (const [name, f] of cases) {
      const r = await run(f);
      expect({
        name,
        status: r.status,
        deploys: deploys(f).length,
        exit: exitFor(r.status),
      }).toEqual({ name, status: "refused", deploys: 0, exit: 1 });
      expect(r.retry).not.toBe("");
    }
  });

  test("a first deployment with the switch", async () => {
    expect((await run(fake(), { firstDeployment: true })).status).toBe("activated");
  });

  test("plan deploys nothing and says what it would do", async () => {
    const f = fake({ active: A });
    const r = await run(f, { plan: true });
    expect(r.status).toBe("skipped");
    expect(r.reason).toContain("plan only");
    expect(deploys(f)).toEqual([]);
  });

  test("failed upload or activation keeps the last known good version and fails", async () => {
    for (const mode of ["before-upload", "after-upload"] as const) {
      const f = fake({ active: A, deployFails: mode });
      const r = await run(f);
      expect(r.status).toBe("failed");
      expect(r.active).toEqual({ versionId: "v-prev", revision: A });
      expect(r.reason).toContain("previous version is still active");
      if (mode === "after-upload") expect(r.uploadedVersionId).toMatch(/^0{8}-/);
      expect(f.calls.some((c) => c[0] === "rollback")).toBe(false);
    }
  });

  test("readback mismatch fails without rolling back over someone else's version", async () => {
    const notActive = await run(fake({ active: A, notActivated: true }));
    expect(notActive).toMatchObject({ status: "failed", active: { versionId: "v-prev" } });
    expect(notActive.reason).toContain("did not become active");
    const f = fake({ active: A, concurrent: C });
    const concurrent = await run(f);
    expect(concurrent).toMatchObject({ status: "failed", active: { revision: C } });
    expect(concurrent.reason).toContain("another version is active");
    expect(f.calls.some((c) => c[0] === "rollback")).toBe(false);
  });

  test("an upload whose metadata reads back late is retried, then activated and probed", async () => {
    const f = fake({ active: A, viewLag: 2 });
    const r = await run(f);
    expect(r.status).toBe("activated");
    expect(r.probe).toEqual(OK_PROBE);
  });

  test("an active upload whose metadata never reads back fails as exactly that, unprobed", async () => {
    const f = fake({ active: A, viewLag: 1000 });
    const r = await run(f);
    expect(r).toMatchObject({ status: "failed", probe: null });
    expect(r.reason).toContain("the upload is active, but its tag and message did not read back");
    expect(r.reason).not.toContain("another version");
    expect(r.active.versionId).toBe(r.uploadedVersionId);
    expect(f.calls.some((c) => c[0] === "rollback")).toBe(false);
  });

  test("a failed probe rolls back to the verified previous version and still fails", async () => {
    const f = fake({ active: A, probe: [BAD_PROBE] });
    const r = await run(f);
    expect(r).toMatchObject({
      status: "rolled-back",
      active: { versionId: "v-prev", revision: A },
      probe: BAD_PROBE,
    });
    expect(exitFor(r.status)).toBe(1);
    expect(f.calls.find((c) => c[0] === "rollback")?.slice(0, 2)).toEqual(["rollback", "v-prev"]);
    expect(f.state().tag).toBe(A);
  });

  test("a rollback that cannot be confirmed, or a first deployment with nothing to return to, fails loudly", async () => {
    expect((await run(fake({ active: A, probe: [BAD_PROBE], rollbackFails: true }))).status).toBe(
      "failed",
    );
    const first = fake({ probe: [BAD_PROBE] });
    const r = await run(first, { firstDeployment: true });
    expect(r.status).toBe("failed");
    expect(r.reason).toContain("no verified version");
    expect(first.calls.some((c) => c[0] === "rollback")).toBe(false);
  });
});

describe("arguments", () => {
  test("only known flags, each once, with values; nothing else", () => {
    expect(parseArgs(["--revision", B, "--out", "d"], ["revision", "out"])).toEqual({
      revision: B,
      out: "d",
    });
    expect(parseArgs(["--plan"], ["plan"])).toEqual({ plan: true });
    for (const bad of [
      ["--sha", B],
      ["--revision"],
      ["--revision", B, "--revision", A],
      ["x"],
      ["--plan"],
    ])
      expect(typeof parseArgs(bad, ["revision"])).toBe("string");
  });
});
