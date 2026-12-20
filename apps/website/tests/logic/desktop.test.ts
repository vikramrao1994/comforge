import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_FEED, buildDesktop, CAPTURE_BUDGET, productName } from "../../lib/desktop";

const SITE = path.resolve(import.meta.dirname, "../..");
const REPO = path.resolve(SITE, "../..");
const REPOSITORY = "https://github.com/vikramrao1994/comforge";
const recordsDir = path.join(REPO, "releases", "desktop");
const committed = () =>
  Object.fromEntries(
    readdirSync(recordsDir).map((f) => [f, readFileSync(path.join(recordsDir, f), "utf8")]),
  );
const manifest = () => readFileSync(path.join(SITE, "data", "desktop-captures.json"), "utf8");
const file = (relative: string) => {
  const abs = path.join(SITE, "public", relative);
  if (!existsSync(abs)) return null;
  const bytes = readFileSync(abs);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
};
const build = (over: Partial<Parameters<typeof buildDesktop>[0]> = {}) =>
  buildDesktop({
    records: committed(),
    manifest: manifest(),
    file,
    repository: REPOSITORY,
    ...over,
  });

/** A release that updates itself, as the release workflow records one. */
const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IGEgZml4dHVyZSwgbm90IGEgc2lnbmF0dXJl";
const updating = (version: string, over: Record<string, unknown> = {}) => {
  const name = `comforge-dispatcher-${version}-aarch64-apple-darwin-adhoc-preview`;
  const commit = "c".repeat(40);
  return JSON.stringify({
    schema: "comforge-desktop-release/v1",
    version,
    tag: `desktop/v${version}`,
    commit,
    channel: "preview",
    published: "2026-12-20T10:00:00+00:00",
    summary: "A fixture release.",
    changes: ["A change."],
    platforms: [
      {
        target: "aarch64-apple-darwin",
        os: "macOS (Apple silicon)",
        support: "supported",
        signing: "adhoc",
        label: "supported; ad-hoc signed, not notarized (macOS asks before it opens it)",
      },
    ],
    candidates: [
      {
        schema: "comforge-desktop-candidate/v1",
        version,
        commit,
        target: "aarch64-apple-darwin",
        signing: "adhoc",
        engine: {
          runtime: "bun 1.4.1",
          packages: { "@comforge/cli": "0.26.0" },
          integrity: "i".repeat(64),
        },
        assets: [{ name: `${name}.dmg`, sha256: "a".repeat(64), bytes: 30_000_000 }],
        update: {
          name: `${name}.app.tar.gz`,
          sha256: "b".repeat(64),
          bytes: 31_000_000,
          signature: SIGNATURE,
        },
      },
    ],
    installChecks: [
      {
        target: "aarch64-apple-darwin",
        signing: "adhoc",
        selfCheck: { ok: true, verification: "verified" },
      },
    ],
    feed: {
      version,
      notes: "A fixture release.",
      pub_date: "2026-12-20T10:00:00+00:00",
      platforms: {
        "darwin-aarch64": {
          signature: SIGNATURE,
          url: `${REPOSITORY}/releases/download/desktop/v${version}/${name}.app.tar.gz`,
        },
      },
    },
    ...over,
  });
};

describe("the desktop application as the site states it", () => {
  it("the committed records and captures hold together", () => {
    const { data, problems } = build();
    expect(problems).toEqual([]);
    expect(data?.latest.version).toBe(data?.releases[0]?.version);
    // Every capture is of a recorded release, has both themes, and is within budget.
    const release = data?.releases.find((r) => r.version === data.captures.release.version);
    expect(release?.commit).toBe(data?.captures.release.commit);
    const items = Object.values(data?.captures.items ?? {});
    expect(items.length).toBeGreaterThan(6);
    for (const c of items) {
      expect([
        c.id,
        c.light.endsWith(`${c.id}-light.webp`),
        c.dark.endsWith(`${c.id}-dark.webp`),
      ]).toEqual([c.id, true, true]);
      expect([c.id, c.alt.length > 30, c.shows.length > 30]).toEqual([c.id, true, true]);
    }
    const captures = JSON.parse(manifest()).captures as { bytes: number }[];
    expect(Math.max(...captures.map((c) => c.bytes))).toBeLessThanOrEqual(CAPTURE_BUDGET.file);
    expect(captures.reduce((n, c) => n + c.bytes, 0)).toBeLessThanOrEqual(CAPTURE_BUDGET.total);
    // The pictures say what they are.
    expect(data?.captures.statement).toMatch(/synthetic test data/);
    expect(data?.captures.statement).toMatch(/Not a photograph of the packaged application/);
  });

  it("0.1.0's macOS disk image is recorded as defective, is not offered, and nothing updates to it", () => {
    const { data, feed } = build({
      records: { "0.1.0.json": committed()["0.1.0.json"] as string },
    });
    const mac = data?.latest.platforms.find((p) => p.target === "aarch64-apple-darwin");
    expect(mac?.defect).toMatch(/refuses the application as damaged/);
    expect(mac?.signing).toBe("unsigned");
    expect(mac?.updates).toBe(false);
    expect(mac?.imageChecked).toBe(false);
    const linux = data?.latest.platforms.find((p) => p.target === "x86_64-unknown-linux-gnu");
    expect(linux?.defect).toBeNull();
    expect(linux?.files.map((f) => f.kind)).toEqual(["Debian package", "AppImage"]);
    expect(linux?.files[0]?.url).toBe(
      `${REPOSITORY}/releases/download/desktop/v0.1.0/comforge-dispatcher-0.1.0-x86_64-unknown-linux-gnu-preview.deb`,
    );
    expect(data?.updatesTo).toBeNull();
    // With no release to update to, installed applications are told "nothing newer", not an error.
    expect(feed).toEqual(BASELINE_FEED);
    expect(BASELINE_FEED).toMatchObject({ version: "0.0.0", platforms: {} });
  });

  it("a release that carries a feed becomes the latest and the feed; an older one never comes back", () => {
    // The scenario's own records over the first committed one only: a release recorded later
    // (0.1.3 carries a feed) must not change what this test is about.
    const records = {
      "0.1.0.json": committed()["0.1.0.json"] as string,
      "0.1.1.json": updating("0.1.1"),
      "0.1.2.json": updating("0.1.2", { feed: null }),
    };
    const { data, feed, problems } = build({ records });
    // The committed captures are bound to a later release this scenario leaves out (#203): that
    // one finding is expected here, and nothing else.
    expect(
      problems.filter(
        (p) => !/^data\/desktop-captures\.json: version .* is not a recorded release$/.test(p),
      ),
    ).toEqual([]);
    expect(data?.releases.map((r) => r.version).slice(0, 3)).toEqual(["0.1.2", "0.1.1", "0.1.0"]);
    // 0.1.2's record has no feed yet: applications keep being offered 0.1.1, never 0.1.0.
    expect(data?.updatesTo).toBe("0.1.1");
    expect((feed as { version: string }).version).toBe("0.1.1");
    const mac = data?.releases.find((r) => r.version === "0.1.1")?.platforms[0];
    expect(mac).toMatchObject({
      signing: "adhoc",
      defect: null,
      updates: true,
      imageChecked: true,
    });
    expect(mac?.files[0]).toMatchObject({ kind: "Disk image", bytes: 30_000_000 });
    expect(data?.releases[1]?.engine.packages).toEqual([
      { name: "@comforge/cli", version: "0.26.0" },
    ]);
  });

  it.each([
    [
      "a record under another file name",
      { "0.9.9.json": updating("0.1.1") },
      "not named after its version",
    ],
    [
      "another tag",
      { "0.1.1.json": updating("0.1.1", { tag: "v0.1.1" }) },
      "the tag is not desktop/v0.1.1",
    ],
    [
      "a feed for another version",
      { "0.1.1.json": updating("0.1.1", { feed: { ...JSON.parse(updating("0.1.2")).feed } }) },
      "the feed is for 0.1.2",
    ],
    [
      "a feed that points somewhere else",
      {
        "0.1.1.json": updating("0.1.1", {
          feed: {
            version: "0.1.1",
            notes: "",
            pub_date: "x",
            platforms: {
              "darwin-aarch64": {
                signature: SIGNATURE,
                url: "https://github.com/someone/else/releases/download/desktop/v0.1.1/a.app.tar.gz",
              },
            },
          },
        }),
      },
      "not this release's own update archive",
    ],
    [
      "a feed with another signature",
      {
        "0.1.1.json": updating("0.1.1", {
          feed: {
            ...JSON.parse(updating("0.1.1")).feed,
            platforms: {
              "darwin-aarch64": {
                ...JSON.parse(updating("0.1.1")).feed.platforms["darwin-aarch64"],
                signature: "another",
              },
            },
          },
        }),
      },
      "signature is not the recorded one",
    ],
    [
      "a feed that offers a defective build",
      {
        "0.1.1.json": updating("0.1.1", {
          defects: [{ target: "aarch64-apple-darwin", summary: "It does not open." }],
        }),
      },
      "recorded as defective",
    ],
    [
      "a defect for a platform the release does not hold",
      {
        "0.1.1.json": updating("0.1.1", {
          defects: [{ target: "x86_64-pc-windows-msvc", summary: "x" }],
        }),
      },
      "does not hold",
    ],
    [
      "a file named as more than it is",
      { "0.1.1.json": updating("0.1.1").replaceAll("-adhoc-preview.dmg", ".dmg") },
      "does not say it is adhoc",
    ],
    ["a record that is not JSON", { "0.1.1.json": "{" }, "not JSON"],
    [
      "a record of another schema",
      { "0.1.1.json": JSON.stringify({ schema: "something/v1" }) },
      "releases/desktop/0.1.1.json",
    ],
  ])("refuses %s", (_name, extra, problem) => {
    const { problems } = build({ records: { ...committed(), ...extra } });
    expect(problems.join("\n")).toContain(problem);
  });

  it("a capture must be the committed bytes, of a recorded release, in both themes", () => {
    const m = JSON.parse(manifest());
    const changed = build({
      file: (relative) =>
        relative.endsWith("inbox-light.webp")
          ? { sha256: "0".repeat(64), bytes: 1 }
          : file(relative),
    });
    expect(changed.problems.join("\n")).toContain(
      "inbox-light.webp: not the bytes the capture manifest records",
    );
    expect(build({ file: () => null }).problems.join("\n")).toContain(
      "listed in the capture manifest and missing",
    );
    const unbound = build({
      manifest: JSON.stringify({ ...m, release: { ...m.release, commit: "f".repeat(40) } }),
    });
    expect(unbound.problems.join("\n")).toContain("is not a recorded release");
    const oneTheme = build({
      manifest: JSON.stringify({
        ...m,
        captures: m.captures.filter(
          (c: { id: string; theme: string }) => !(c.id === "inbox" && c.theme === "dark"),
        ),
      }),
    });
    expect(oneTheme.problems.join("\n")).toContain("capture inbox: needs a light and a dark image");
    const heavy = build({
      manifest: JSON.stringify({
        ...m,
        captures: m.captures.map((c: { bytes: number }) => ({
          ...c,
          bytes: CAPTURE_BUDGET.file + 1,
        })),
      }),
    });
    expect(heavy.problems.join("\n")).toContain("over the 160000 B budget of one capture");
    expect(build({ manifest: "{" }).problems).toContain("data/desktop-captures.json: not JSON");
    // A picture that claims to be real, or says nothing about itself, is not accepted.
    expect(
      build({ manifest: JSON.stringify({ ...m, source: "live" }) }).problems.join("\n"),
    ).toContain("data/desktop-captures.json");
    expect(
      build({ manifest: JSON.stringify({ ...m, statement: "" }) }).problems.join("\n"),
    ).toContain("statement");
  });

  it("without a release record there is no page data, and the feed stays the baseline", () => {
    const { data, feed, problems } = build({ records: {} });
    expect(data).toBeNull();
    expect(feed).toEqual(BASELINE_FEED);
    expect(problems).toContain("releases/desktop: no release record");
  });
});

describe("productName", () => {
  it("names a release as it shipped: Dispatcher Desktop before 0.1.5, Comforge Studio from 0.1.5", () => {
    expect(productName("0.1.0")).toBe("Comforge Dispatcher Desktop");
    expect(productName("0.1.4")).toBe("Comforge Dispatcher Desktop");
    expect(productName("0.1.5")).toBe("Comforge Studio");
    expect(productName("0.1.12")).toBe("Comforge Studio");
    expect(productName("0.2.0")).toBe("Comforge Studio");
    expect(productName("1.0.0")).toBe("Comforge Studio");
  });
});
