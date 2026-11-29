import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildKnowledgeBundle,
  KnowledgeBundleUnavailableError,
  openKnowledgeBundle,
} from "../src/bundle.ts";
import { createKnowledgeService } from "../src/service.ts";
import { bundleSource, SourceStatusSchema, serviceSource } from "../src/source.ts";
import { cleanupStack, createDocsFixture, sqlite, TEST_POLICY } from "./fixtureRepo.ts";

// A source is what a host that serves several repositories holds per repository: the three
// reads, the same answers as the service or bundle behind it, and a status without host paths.

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

function repository() {
  const fixture = createDocsFixture();
  cleanups.defer(() => fixture.cleanup());
  fixture.write("docs/DEMO-020-report.md", "# DEMO-020 — Queue depth\n\nThe sourcemarker bound.\n");
  fixture.commitAll("report");
  return fixture;
}

describe("serviceSource", () => {
  test("answers as the service does, and its status names no host path", async () => {
    const fixture = repository();
    const service = createKnowledgeService({
      startDir: fixture.root,
      sqlite,
      policy: TEST_POLICY,
    });
    const source = serviceSource(service);
    cleanups.defer(() => source.close());
    const viaSource = await source.search({ query: "sourcemarker" });
    expect(viaSource.results).toEqual(service.search({ query: "sourcemarker" }).results);
    expect(viaSource.results.length).toBe(1);
    expect((await source.get({ ticket: "DEMO-020" })).status).toBe("ok");
    const status = await source.status();
    expect(SourceStatusSchema.parse(status)).toEqual(status);
    expect([status.source, status.retrieval, status.documents]).toEqual(["index", "lexical", 1]);
    expect(status.policyDigest).toBe(service.policyDigest);
    expect(status.checkout?.head).toBe(fixture.head());
    expect(JSON.stringify(status)).not.toContain(fixture.root);
  });

  test("a request the contract refuses is refused by the source too", async () => {
    const fixture = repository();
    const source = serviceSource(
      createKnowledgeService({ startDir: fixture.root, sqlite, policy: TEST_POLICY }),
    );
    cleanups.defer(() => source.close());
    await expect(source.search({ query: "x", indexFile: "/tmp/other" })).rejects.toThrow();
    await expect(source.get({})).rejects.toThrow();
  });
});

describe("bundleSource", () => {
  const bundleOf = (fixture: ReturnType<typeof repository>, expected = "acme/widgets") => {
    const dir = mkdtempSync(join(tmpdir(), "comforge-source-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "bundle.sqlite");
    buildKnowledgeBundle({
      root: fixture.root,
      repository: "acme/widgets",
      revision: fixture.head(),
      policy: TEST_POLICY,
      sqlite,
      outFile: file,
    });
    return {
      dir,
      bundle: openKnowledgeBundle({
        file,
        sqlite,
        policy: TEST_POLICY,
        expect: { repository: expected },
      }),
    };
  };

  test("labels each answer against the host's reference, and unknown when the host cannot tell", async () => {
    const fixture = repository();
    const { dir, bundle } = bundleOf(fixture);
    let reference: () => { referenceHead?: string | null } = () => ({});
    const source = bundleSource(bundle, { reference: () => reference() });
    cleanups.defer(() => source.close());
    const state = async () => (await source.search({ query: "sourcemarker" })).freshness.status;
    expect(await state()).toBe("snapshot");
    reference = () => ({ referenceHead: fixture.head() });
    expect(await state()).toBe("snapshot");
    reference = () => ({ referenceHead: "0".repeat(40) });
    expect(await state()).toBe("behind");
    reference = () => {
      throw new Error("the base head could not be read");
    };
    expect(await state()).toBe("unknown");
    expect((await source.get({ ticket: "DEMO-020" })).freshness.status).toBe("unknown");
    const status = await source.status();
    expect([status.source, status.documents, status.bundle?.revision]).toEqual([
      "bundle",
      1,
      fixture.head(),
    ]);
    expect(status.bundle?.repository).toBe("acme/widgets");
    expect(JSON.stringify(status)).not.toContain(dir);
    expect(JSON.stringify(status)).not.toContain(fixture.root);
  });

  test("without a reference every answer is a snapshot of the bundle's commit", async () => {
    const fixture = repository();
    const source = bundleSource(bundleOf(fixture).bundle);
    cleanups.defer(() => source.close());
    const found = await source.search({ query: "sourcemarker" });
    expect([found.freshness.status, found.freshness.indexedHead]).toEqual([
      "snapshot",
      fixture.head(),
    ]);
  });

  test("a refused bundle answers nothing through any read", async () => {
    const fixture = repository();
    const source = bundleSource(bundleOf(fixture, "acme/other").bundle);
    for (const read of [
      () => source.search({ query: "sourcemarker" }),
      () => source.get({ ticket: "DEMO-020" }),
      () => source.status(),
    ])
      await expect(read()).rejects.toBeInstanceOf(KnowledgeBundleUnavailableError);
  });
});
