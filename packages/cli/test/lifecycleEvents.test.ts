import { describe, expect, test } from "bun:test";
import { lifecycleCloudEvent, parseLifecycleEvent } from "@comforge/dispatch";
import { lifecycleFacts } from "../src/lifecycleEvents.ts";
import type { InitiativeRecord } from "../src/state.ts";

/**
 * Issue #175, H: the lifecycle's own record projected as facts. Every fact comes from an entry the
 * lifecycle committed; nothing is invented for what the record does not hold.
 */

// A host path, built at run time (never a literal path in the repository).
const HOST = ["", "home", "someone"].join("/");
const H1 = "1".repeat(40);
const H2 = "2".repeat(40);

function record(over: Partial<InitiativeRecord> = {}): InitiativeRecord {
  return {
    schema: "comforge-initiative/v1",
    operationId: "ACME-101",
    version: 7,
    ticket: "ACME-101",
    phase: null,
    branch: "agent/acme-101",
    checkout: `${HOST}/secret-place/acme-101`,
    primary: `${HOST}/primary`,
    base: { remote: "origin", branch: "main", sha: "0".repeat(40) },
    trustedConfig: "f".repeat(64),
    specification: { issueNumber: 12, digest: "a".repeat(64) },
    startedAt: "2026-12-17T09:00:00.000Z",
    validations: [
      {
        commit: H1,
        tree: "t",
        status: "FAIL",
        at: "2026-12-17T09:10:00.000Z",
        commands: [],
        reason: `a free-text reason that must never reach an event: ${HOST}/.env`,
      },
      { commit: H2, tree: "t", status: "PASS", at: "2026-12-17T09:20:00.000Z", commands: [] },
    ],
    revisions: [],
    publications: [
      { commit: H2, prNumber: 77, url: "https://x/77", at: "2026-12-17T09:31:00.000Z" },
    ],
    completions: [
      {
        commit: H2,
        issueNumber: 12,
        commentId: 555,
        completionDigest: "c".repeat(64),
        outcome: "completed",
        prNumber: 77,
        at: "2026-12-17T09:32:00.000Z",
      },
    ],
    operations: [],
    cleanedAt: null,
    deliveries: [
      {
        attempt: 1,
        head: H2,
        startedAt: "2026-12-17T09:30:00.000Z",
        finishedAt: "2026-12-17T09:33:00.000Z",
        outcome: "complete",
        stages: ["push", "pull-request", "completion"],
        failedStage: null,
      },
    ],
    ...over,
  } as InitiativeRecord;
}

describe("lifecycle facts from the initiative record", () => {
  test("start, each verification, delivery, publication and completion, in time order, keyed by their entries", () => {
    const facts = lifecycleFacts(record())[0]?.facts ?? [];
    expect(facts.map((f) => [f.step, f.key, f.outcome])).toEqual([
      ["started", "started", "succeeded"],
      ["verified", "validations/0", "failed"],
      ["verified", "validations/1", "succeeded"],
      ["delivery-started", "deliveries/0/started", "running"],
      ["pull-request-published", "publications/0", "succeeded"],
      ["completion-recorded", "completions/0", "succeeded"],
      ["delivery-finished", "deliveries/0/finished", "succeeded"],
    ]);
    expect(facts.find((f) => f.key === "publications/0")).toMatchObject({
      pullRequest: 77,
      head: H2,
      origin: "local-action",
    });
  });

  test("free text, host paths and URLs in the record never reach a fact", () => {
    const text = JSON.stringify(lifecycleFacts(record()));
    expect(text).not.toContain(HOST);
    expect(text).not.toContain("free-text");
    expect(text).not.toContain("https://");
  });

  test("an older record without startedAt has no start fact, rather than an invented time", () => {
    const facts = lifecycleFacts(record({ startedAt: undefined }))[0]?.facts ?? [];
    expect(facts.some((f) => f.step === "started")).toBe(false);
  });

  test("an observed merge and each cleanup step, then cleaned; the merge is an external fact", () => {
    const facts =
      lifecycleFacts(
        record({
          cleanup: {
            prNumber: 77,
            mergeCommit: H2,
            mergeObservedAt: "2026-12-17T10:00:00.000Z",
            steps: {
              "remove-checkout": { at: "2026-12-17T10:00:01.000Z", detail: `removed ${HOST}/x` },
              "mark-cleaned": { at: "2026-12-17T10:00:02.000Z", detail: "ok" },
            },
            completedAt: "2026-12-17T10:00:02.000Z",
          },
          cleanedAt: "2026-12-17T10:00:02.000Z",
        }),
      )[0]?.facts ?? [];
    const tail = facts.filter((f) => f.at >= "2026-12-17T10:00:00.000Z");
    expect(tail.map((f) => [f.step, f.key, f.origin])).toEqual([
      ["merge-observed", "cleanup/merge", "observed-external"],
      ["cleanup-step", "cleanup/remove-checkout", "local-action"],
      ["cleanup-step", "cleanup/mark-cleaned", "local-action"],
      ["cleaned", "cleaned", "local-action"],
    ]);
  });

  test("an uncertain delivery and a write still being sent are uncertain, never succeeded", () => {
    const facts =
      lifecycleFacts(
        record({
          deliveries: [
            {
              attempt: 1,
              head: H2,
              startedAt: "2026-12-17T09:30:00.000Z",
              finishedAt: "2026-12-17T09:31:00.000Z",
              outcome: "uncertain",
              stages: ["push"],
              failedStage: "pull-request",
            },
          ],
          hostOperations: [
            {
              kind: "pulls:ready",
              prNumber: 77,
              head: H2,
              state: "sending",
              at: "2026-12-17T09:40:00.000Z",
              detail: "x",
            },
          ],
        }),
      )[0]?.facts ?? [];
    expect(facts.find((f) => f.key === "deliveries/0/finished")).toMatchObject({
      outcome: "uncertain",
      detail: { failedStage: "pull-request" },
    });
    expect(facts.find((f) => f.key === "host-operations/0/sending")?.outcome).toBe("uncertain");
    // Settled later: a new fact (a new id), never the uncertain one again.
    const settled =
      lifecycleFacts(
        record({
          hostOperations: [
            {
              kind: "pulls:ready",
              prNumber: 77,
              head: H2,
              state: "succeeded",
              at: "2026-12-17T09:41:00.000Z",
              detail: "x",
            },
          ],
        }),
      )[0]?.facts ?? [];
    expect(settled.find((f) => f.step === "write-recorded")).toMatchObject({
      key: "host-operations/0/succeeded",
      outcome: "succeeded",
    });
  });

  test("an earlier attempt keeps its own facts under its attempt number", () => {
    const earlier = record();
    const r = record({
      attempt: 2,
      startedAt: "2026-12-18T09:00:00.000Z",
      validations: [],
      publications: [],
      completions: [],
      deliveries: [],
      attempts: [{ attempt: 1, archivedAt: "2026-12-18T08:00:00.000Z", record: earlier }],
    });
    const all = lifecycleFacts(r);
    expect(all.map((a) => a.attempt)).toEqual([1, 2]);
    expect(all[1]?.facts.map((f) => f.step)).toEqual(["started"]);
  });

  test("every fact makes an event the contract accepts", () => {
    for (const { attempt, facts } of lifecycleFacts(record()))
      for (const f of facts) {
        const e = lifecycleCloudEvent(f, {
          repositoryId: 4242,
          repository: "acme/widgets",
          initiative: "ACME-101",
          attempt,
        });
        expect(parseLifecycleEvent(JSON.parse(JSON.stringify(e))).ok).toBe(true);
      }
  });
});

describe("issue #175 revision, R4: merges observed without a cleanup, and partial completions", () => {
  test("a merge observed without any cleanup is a fact; with a later cleanup it stays one fact at the earlier time", () => {
    const observedOnly =
      lifecycleFacts(
        record({
          observations: { merge: { at: "2026-12-17T10:00:00.000Z", prNumber: 77, headSha: H2 } },
        }),
      )[0]?.facts ?? [];
    expect(observedOnly.filter((f) => f.step === "merge-observed")).toEqual([
      expect.objectContaining({
        key: "cleanup/merge",
        at: "2026-12-17T10:00:00.000Z",
        pullRequest: 77,
        head: H2,
        origin: "observed-external",
      }),
    ]);
    expect(observedOnly.some((f) => f.step === "cleanup-step" || f.step === "cleaned")).toBe(false);
    const both =
      lifecycleFacts(
        record({
          observations: { merge: { at: "2026-12-17T10:00:00.000Z", prNumber: 77, headSha: H2 } },
          cleanup: {
            prNumber: 77,
            mergeCommit: "3".repeat(40),
            mergeObservedAt: "2026-12-17T11:00:00.000Z",
            steps: {},
            completedAt: null,
          },
        }),
      )[0]?.facts ?? [];
    const merges = both.filter((f) => f.step === "merge-observed");
    expect(merges).toHaveLength(1);
    expect(merges[0]?.at).toBe("2026-12-17T10:00:00.000Z");
  });

  test("recording a partial completion succeeds; the completion itself says partial", () => {
    const facts =
      lifecycleFacts(
        record({
          completions: [
            {
              commit: H2,
              issueNumber: 12,
              commentId: 555,
              completionDigest: "c".repeat(64),
              outcome: "partial",
              prNumber: 77,
              at: "2026-12-17T09:32:00.000Z",
            },
          ],
        }),
      )[0]?.facts ?? [];
    expect(facts.find((f) => f.step === "completion-recorded")).toMatchObject({
      outcome: "succeeded",
      detail: { completion: "partial" },
    });
  });
});
