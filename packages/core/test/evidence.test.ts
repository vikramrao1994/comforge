import { describe, expect, test } from "bun:test";
import {
  buildManifest,
  checkReport,
  gatesFromValidation,
  ISSUE_TYPES,
  MANIFEST_SCHEMA,
  ManifestSchema,
  NARRATIVE_PLACEHOLDER,
  narrativeSections,
  OBSERVATION_LIMITS,
  OBSERVATIONS_SCHEMA,
  type Observations,
  ObservationsSchema,
  observationsDigest,
  readManifest,
  refreshReportRegions,
  renderReportSkeleton,
  serializeManifest,
  verifyManifest,
} from "../src/index.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const D = "d".repeat(64);
const E = "e".repeat(64);

type Validation = NonNullable<Observations["validation"]>;

const validation = (over: Partial<Validation> = {}): Validation => ({
  status: "PASS",
  at: "2030-01-01T00:00:00.000Z",
  snapshot: true,
  policy: "configuration",
  commands: [{ name: "check", exitStatus: 0, timedOut: false, durationMs: 12 }],
  summary: null,
  reason: null,
  ...over,
});

function observations(over: Partial<Observations> = {}): Observations {
  const v = validation();
  return {
    schema: OBSERVATIONS_SCHEMA,
    repository: "acme/widgets",
    ticket: "DEMO-001",
    initiative: "DEMO-001",
    issueNumber: 7,
    specification: { digest: D, digestVerified: true },
    base: { commit: A },
    candidate: { commit: B, tree: A },
    changed: {
      files: [
        { path: "src/a.ts", change: "added", additions: 3, deletions: 0 },
        { path: "img/logo.png", change: "modified", additions: null, deletions: null },
      ],
      count: 2,
      additions: 3,
      deletions: 0,
      truncated: false,
    },
    validation: v,
    gates: gatesFromValidation(v),
    generatedBy: { tool: "@comforge/cli", version: "0.0.0" },
    ...over,
  };
}

const written = (md: string) => md.replaceAll(NARRATIVE_PLACEHOLDER, "Written by the author.");

describe("ObservationsSchema", () => {
  test("accepts a complete record", () => {
    expect(ObservationsSchema.safeParse(observations()).success).toBe(true);
  });

  test("refuses unknown keys at every level", () => {
    const o = observations();
    expect(ObservationsSchema.safeParse({ ...o, extra: 1 }).success).toBe(false);
    expect(
      ObservationsSchema.safeParse({ ...o, candidate: { ...o.candidate, extra: 1 } }).success,
    ).toBe(false);
    expect(
      ObservationsSchema.safeParse({
        ...o,
        changed: {
          ...o.changed,
          files: [{ path: "a", change: "added", additions: 0, deletions: 0, extra: 1 }],
        },
      }).success,
    ).toBe(false);
  });

  test("refuses malformed commits and digests", () => {
    const o = observations();
    for (const commit of ["abc", "A".repeat(40), "g".repeat(40), "a".repeat(41)])
      expect(ObservationsSchema.safeParse({ ...o, candidate: { commit, tree: A } }).success).toBe(
        false,
      );
    expect(
      ObservationsSchema.safeParse({
        ...o,
        specification: { digest: "x".repeat(64), digestVerified: true },
      }).success,
    ).toBe(false);
  });

  test("refuses changed-file paths that leave the repository", () => {
    const o = observations();
    for (const path of ["/etc/passwd", "../x", "a/../b", "a//b", "./a", "a\\b", "a/", ""]) {
      const files = [{ path, change: "added" as const, additions: 1, deletions: 0 }];
      expect(ObservationsSchema.safeParse({ ...o, changed: { ...o.changed, files } }).success).toBe(
        false,
      );
    }
  });

  test("enforces list limits", () => {
    const o = observations();
    const file = { path: "a", change: "added" as const, additions: 1, deletions: 0 };
    const tooMany = Array.from({ length: OBSERVATION_LIMITS.changedFiles + 1 }, () => file);
    expect(
      ObservationsSchema.safeParse({ ...o, changed: { ...o.changed, files: tooMany } }).success,
    ).toBe(false);
    const gates = Array.from({ length: OBSERVATION_LIMITS.gates + 1 }, (_, i) => ({
      gate: `g${i}`,
      status: "PASS" as const,
      detail: null,
    }));
    expect(ObservationsSchema.safeParse({ ...o, gates }).success).toBe(false);
    const commands = Array.from({ length: OBSERVATION_LIMITS.commands + 1 }, () => ({
      name: "c",
      exitStatus: 0,
      timedOut: false,
      durationMs: 1,
    }));
    expect(
      ObservationsSchema.safeParse({ ...o, validation: validation({ commands }) }).success,
    ).toBe(false);
  });

  test("a gate status outside the closed set is refused", () => {
    const o = observations();
    expect(
      ObservationsSchema.safeParse({
        ...o,
        gates: [{ gate: "x", status: "OK", detail: null }],
      }).success,
    ).toBe(false);
  });
});

describe("observationsDigest", () => {
  test("is stable and independent of key order", () => {
    const o = observations();
    const reordered = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(o).reverse())),
    ) as Observations;
    expect(observationsDigest(o)).toMatch(/^[0-9a-f]{64}$/);
    expect(observationsDigest(reordered)).toBe(observationsDigest(o));
    expect(observationsDigest(structuredClone(o))).toBe(observationsDigest(o));
  });

  test("changes with any fact", () => {
    const o = observations();
    const base = observationsDigest(o);
    const variants: Observations[] = [
      { ...o, ticket: "DEMO-002" },
      { ...o, issueNumber: null },
      { ...o, candidate: { ...o.candidate, tree: B } },
      { ...o, changed: { ...o.changed, additions: 4 } },
      { ...o, validation: null },
      { ...o, gates: [{ gate: "check", status: "FAIL", detail: null }] },
      { ...o, generatedBy: { tool: "@comforge/cli", version: "0.0.1" } },
    ];
    for (const v of variants) expect(observationsDigest(v)).not.toBe(base);
  });
});

describe("gatesFromValidation", () => {
  test("no validation is NOT_RUN, never PASS", () => {
    expect(gatesFromValidation(null)).toEqual([
      { gate: "validation", status: "NOT_RUN", detail: "no validation of this commit is recorded" },
    ]);
  });

  test("UNAVAILABLE keeps its reason and ignores command exit codes", () => {
    const v = validation({
      status: "UNAVAILABLE",
      reason: "snapshot could not be prepared",
      commands: [{ name: "check", exitStatus: 0, timedOut: false, durationMs: 1 }],
    });
    expect(gatesFromValidation(v)).toEqual([
      { gate: "validation", status: "UNAVAILABLE", detail: "snapshot could not be prepared" },
    ]);
  });

  test("a gate passes only on exit status 0 and no timeout", () => {
    const cmd = (name: string, exitStatus: number | null, timedOut = false) => ({
      name,
      exitStatus,
      timedOut,
      durationMs: 1,
    });
    const gates = gatesFromValidation(
      validation({
        commands: [cmd("ok", 0), cmd("bad", 2), cmd("none", null), cmd("slow", 0, true)],
      }),
    );
    expect(gates).toEqual([
      { gate: "ok", status: "PASS", detail: null },
      { gate: "bad", status: "FAIL", detail: "exit status 2" },
      { gate: "none", status: "FAIL", detail: "exit status none" },
      { gate: "slow", status: "FAIL", detail: "timed out" },
    ]);
  });

  test("a FAIL validation with zero commands records no passing gate", () => {
    const gates = gatesFromValidation(validation({ status: "FAIL", commands: [] }));
    expect(gates.some((g) => g.status === "PASS")).toBe(false);
  });
});

describe("renderReportSkeleton", () => {
  test("every issue type carries its required headings, the placeholder and four regions", () => {
    for (const type of ISSUE_TYPES) {
      const md = renderReportSkeleton(observations(), { type, title: "A title" });
      for (const s of narrativeSections(type)) expect(md).toContain(`\n## ${s.title}\n`);
      const placeholders = md.split(NARRATIVE_PLACEHOLDER).length - 1;
      expect(placeholders).toBe(narrativeSections(type).length);
      for (const r of ["provenance", "gates", "changed", "not-passed"]) {
        expect(md).toContain(
          `<!-- comforge:observed ${r} ${observationsDigest(observations())} -->`,
        );
        expect(md).toContain(`<!-- /comforge:observed ${r} -->`);
      }
      expect(md.startsWith("# DEMO-001 — A title\n")).toBe(true);
    }
  });

  test("provenance states the facts and the candidate", () => {
    const md = renderReportSkeleton(observations(), { type: "implementation", title: "T" });
    expect(md).toContain("| Repository | `acme/widgets` |");
    expect(md).toContain("| Issue | #7 |");
    expect(md).toContain(`\`${D}\` (verified)`);
    expect(md).toContain(`| Base commit | \`${A}\` |`);
    expect(md).toContain(`| Candidate commit | \`${B}\` |`);
    expect(md).toContain("PASS at 2030-01-01T00:00:00.000Z, in a fresh snapshot of the commit");
    expect(md).toContain("| `img/logo.png` | modified | binary | binary |");
  });

  test("without validation the report says NOT RUN and lists the gate as not passed", () => {
    const o = observations({ validation: null, gates: gatesFromValidation(null) });
    const md = renderReportSkeleton(o, { type: "implementation", title: "T" });
    expect(md).toContain("| Validation | NOT RUN for this commit |");
    expect(md).toContain("- `validation`: **NOT_RUN** — no validation of this commit is recorded");
    expect(md).not.toContain("Every recorded gate passed");
  });

  test("when every gate passed the not-passed region says so", () => {
    const md = renderReportSkeleton(observations(), { type: "audit", title: "T" });
    expect(md).toContain("Every recorded gate passed.");
  });

  test("a pipe or newline in a path or gate name cannot break a table row", () => {
    const o = observations({
      changed: {
        files: [{ path: "dir/a|b\nc.ts", change: "added", additions: 1, deletions: 0 }],
        count: 1,
        additions: 1,
        deletions: 0,
        truncated: false,
      },
      gates: [{ gate: "x|y\nz", status: "PASS", detail: "d|e\r\nf" }],
    });
    const md = renderReportSkeleton(o, { type: "implementation", title: "Multi\nline" });
    expect(md).toContain("| `dir/a\\|b c.ts` | added | 1 | 0 |");
    expect(md).toContain("| `x\\|y z` | **PASS** | d\\|e f |");
    expect(md.split("\n")[0]).toBe("# DEMO-001 — Multi line");
  });

  test("a truncated listing says how many files are shown", () => {
    const o = observations({ changed: { ...observations().changed, count: 5, truncated: true } });
    expect(renderReportSkeleton(o, { type: "audit", title: "T" })).toContain("(first 2 listed)");
  });

  test("an invalid observation is refused rather than rendered", () => {
    expect(() =>
      renderReportSkeleton({ ...observations(), ticket: "" }, { type: "audit", title: "T" }),
    ).toThrow();
  });
});

describe("checkReport", () => {
  const type = "implementation" as const;
  const o = observations();
  const skeleton = renderReportSkeleton(o, { type, title: "T" });

  test("a fresh skeleton has only unwritten sections", () => {
    const problems = checkReport(skeleton, o, { type });
    expect(problems).toEqual([
      { problem: "section-not-written", section: "changed_behavior" },
      { problem: "section-not-written", section: "limitations" },
    ]);
  });

  test("a written report has no problems", () => {
    expect(checkReport(written(skeleton), o, { type })).toEqual([]);
  });

  test("CRLF line endings are tolerated", () => {
    expect(checkReport(written(skeleton).replace(/\n/g, "\r\n"), o, { type })).toEqual([]);
  });

  test("one edited byte inside a region is region-edited", () => {
    const edited = written(skeleton).replace("| Ticket | `DEMO-001` |", "| Ticket | `DEMO-002` |");
    expect(checkReport(edited, o, { type })).toEqual([
      { problem: "region-edited", region: "provenance" },
    ]);
    const passFlip = written(skeleton).replace("**PASS**", "**FAIL**");
    expect(checkReport(passFlip, o, { type })).toEqual([
      { problem: "region-edited", region: "gates" },
    ]);
  });

  test("a deleted region is region-missing", () => {
    const md = written(skeleton).replace(
      /<!-- comforge:observed changed [\s\S]*?\/comforge:observed changed -->/,
      "",
    );
    expect(checkReport(md, o, { type })).toEqual([
      { problem: "region-missing", region: "changed" },
    ]);
  });

  test("a region without its closing marker is region-missing", () => {
    const md = written(skeleton).replace("<!-- /comforge:observed gates -->", "");
    expect(checkReport(md, o, { type })).toEqual([{ problem: "region-missing", region: "gates" }]);
  });

  test("observations changed after generation make every region stale", () => {
    const later = observations({ ticket: "DEMO-009" });
    const problems = checkReport(written(skeleton), later, { type });
    expect(problems.map((p) => p.problem)).toEqual([
      "region-stale",
      "region-stale",
      "region-stale",
      "region-stale",
    ]);
    expect(problems[0]).toMatchObject({ digest: observationsDigest(o) });
  });

  test("a removed required heading is section-missing", () => {
    const md = written(skeleton).replace("## Changed behavior\n", "## Something else\n");
    expect(checkReport(md, o, { type })).toEqual([
      { problem: "section-missing", section: "changed_behavior" },
    ]);
  });

  test("an emptied section is not written", () => {
    const md = written(skeleton).replace(
      "## Limitations\n\nWritten by the author.",
      "## Limitations\n\n",
    );
    expect(checkReport(md, o, { type })).toEqual([
      { problem: "section-not-written", section: "limitations" },
    ]);
  });

  test("a different issue type requires its own sections", () => {
    const problems = checkReport(written(skeleton), o, { type: "experiment" });
    expect(problems.map((p) => (p as { section: string }).section)).toEqual([
      "hypothesis",
      "method",
      "results",
    ]);
  });
});

describe("refreshReportRegions", () => {
  const type = "implementation" as const;
  const o = observations();

  test("keeps narrative bytes and re-renders the regions from new observations", () => {
    const md = written(renderReportSkeleton(o, { type, title: "T" })).replace(
      "Written by the author.",
      "Hand written | text\n\nwith a blank line.",
    );
    const next = observations({
      validation: null,
      gates: gatesFromValidation(null),
    });
    const refreshed = refreshReportRegions(md, next);
    expect(refreshed).not.toBeNull();
    expect(refreshed).toContain("Hand written | text\n\nwith a blank line.");
    expect(refreshed).toContain("NOT RUN for this commit");
    expect(checkReport(refreshed as string, next, { type })).toEqual([]);
    expect(checkReport(refreshed as string, o, { type }).map((p) => p.problem)).toContain(
      "region-stale",
    );
  });

  test("refreshing with the same observations is a no-op", () => {
    const md = written(renderReportSkeleton(o, { type, title: "T" }));
    expect(refreshReportRegions(md, o)).toBe(md);
  });

  test("returns null when a region is missing, and for a hand-written report", () => {
    const md = renderReportSkeleton(o, { type, title: "T" }).replace(
      "<!-- /comforge:observed not-passed -->",
      "",
    );
    expect(refreshReportRegions(md, o)).toBeNull();
    expect(refreshReportRegions("# A report\n\nText.\n", o)).toBeNull();
  });
});

describe("manifest", () => {
  const entry = (path: string, sha = D, bytes = 3) => ({ path, bytes, sha256: sha });
  const input = {
    ticket: "DEMO-001",
    phase: null,
    candidate: A,
    reportType: "implementation" as const,
    report: entry("docs/DEMO-001-report.md"),
    artifacts: [entry("e/z.json"), entry("e/a.json", E), entry("e/m.json")],
    observations: { path: "e/observations.json", digest: D },
  };

  test("buildManifest sorts artifacts by path", () => {
    expect(buildManifest(input).artifacts.map((a) => a.path)).toEqual([
      "e/a.json",
      "e/m.json",
      "e/z.json",
    ]);
  });

  test("serializeManifest is deterministic, sorted-key, and ends with exactly one newline", () => {
    const a = serializeManifest(buildManifest(input));
    const b = serializeManifest(
      buildManifest({ ...input, artifacts: [...input.artifacts].reverse() }),
    );
    expect(a).toBe(b);
    expect(a.endsWith("}\n")).toBe(true);
    expect(a.endsWith("\n\n")).toBe(false);
    expect(a.indexOf('"artifacts"')).toBeLessThan(a.indexOf('"schema"'));
    expect(JSON.parse(a).schema).toBe(MANIFEST_SCHEMA);
  });

  test("ManifestSchema is strict and refuses unsafe paths", () => {
    const m = buildManifest(input);
    expect(ManifestSchema.safeParse(m).success).toBe(true);
    expect(ManifestSchema.safeParse({ ...m, extra: 1 }).success).toBe(false);
    expect(ManifestSchema.safeParse({ ...m, report: { ...m.report, extra: 1 } }).success).toBe(
      false,
    );
    expect(ManifestSchema.safeParse({ ...m, candidate: "abc" }).success).toBe(false);
    expect(() => buildManifest({ ...input, report: entry("../x.md") })).toThrow();
    expect(() => buildManifest({ ...input, artifacts: [entry("/abs.json")] })).toThrow();
    expect(() => buildManifest({ ...input, reportType: "nope" as never })).toThrow();
  });

  test("observations and report type may be null", () => {
    const m = buildManifest({ ...input, observations: null, reportType: null });
    expect(ManifestSchema.safeParse(m).success).toBe(true);
  });
});

describe("readManifest", () => {
  const m = buildManifest({
    ticket: "DEMO-001",
    phase: "a",
    candidate: A,
    reportType: null,
    report: { path: "r.md", bytes: 1, sha256: D },
    artifacts: [],
    observations: null,
  });

  test("reads a version 2 manifest", () => {
    expect(readManifest(JSON.parse(serializeManifest(m)))).toEqual({
      supported: true,
      version: 2,
      manifest: m,
    });
  });

  test("a version 2 manifest with an extra key is malformed", () => {
    expect(readManifest({ ...m, extra: 1 })).toEqual({ supported: false, reason: "malformed" });
  });

  test("reads the legacy version 1 shape, keeping paths relative and naming extra keys", () => {
    const legacy = {
      schemaVersion: 1,
      ticketId: "DEMO-001",
      classification: "x",
      baseRevision: A,
      retention: "forever",
      report: { path: "docs/r.md", bytes: 4, sha256: D, note: "ignored" },
      artifacts: [{ path: "a.json", bytes: 2, sha256: E }],
    };
    expect(readManifest(legacy)).toEqual({
      supported: true,
      version: 1,
      ticket: "DEMO-001",
      report: { path: "docs/r.md", bytes: 4, sha256: D },
      artifacts: [{ path: "a.json", bytes: 2, sha256: E }],
      unrecognised: ["baseRevision", "retention"],
    });
  });

  test("a legacy manifest whose report is a string is malformed", () => {
    expect(
      readManifest({ schemaVersion: 1, ticketId: "DEMO-001", report: "r.md", artifacts: [] }),
    ).toEqual({ supported: false, reason: "malformed" });
  });

  test("unknown versions and non-objects are reported, never guessed", () => {
    expect(readManifest({ schemaVersion: 3 })).toEqual({
      supported: false,
      reason: "unknown-version",
    });
    expect(readManifest({ schema: "comforge-evidence-manifest/v9" })).toEqual({
      supported: false,
      reason: "unknown-version",
    });
    for (const v of [null, "x", 3, [1], undefined])
      expect(readManifest(v)).toEqual({ supported: false, reason: "not-an-object" });
  });
});

describe("verifyManifest", () => {
  const expected = [
    { path: "a", bytes: 1, sha256: D },
    { path: "b", bytes: 2, sha256: D },
    { path: "c", bytes: 3, sha256: D },
    { path: "d", bytes: 4, sha256: D },
  ];

  test("matching entries produce no problems", () => {
    const found = new Map(expected.map((e) => [e.path, { bytes: e.bytes, sha256: e.sha256 }]));
    expect(verifyManifest(expected, found)).toEqual([]);
  });

  test("missing, sha and size mismatches are told apart", () => {
    const found = new Map<string, { bytes: number; sha256: string } | null>([
      ["a", null],
      ["b", { bytes: 2, sha256: E }],
      ["c", { bytes: 99, sha256: D }],
    ]);
    expect(verifyManifest(expected, found)).toEqual([
      { path: "a", problem: "missing" },
      { path: "b", problem: "sha256-mismatch" },
      { path: "c", problem: "bytes-mismatch" },
      { path: "d", problem: "missing" },
    ]);
  });
});
