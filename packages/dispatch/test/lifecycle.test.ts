import { describe, expect, test } from "bun:test";
import {
  LIFECYCLE_EVENT_TYPE,
  type LifecycleFact,
  lifecycleCloudEvent,
  lifecycleEventId,
  lifecycleEventKey,
  parseLifecycleEvent,
} from "../src/lifecycle.ts";

/** Issue #175, H: the lifecycle event contract, as a producer makes it and a consumer checks it. */

const CTX = { repositoryId: 4242, repository: "acme/widgets", initiative: "ACME-101" };
const fact = (over: Partial<LifecycleFact> = {}): LifecycleFact => ({
  step: "verified",
  key: "validations/0",
  at: "2026-12-17T10:00:00.000Z",
  outcome: "succeeded",
  origin: "local-action",
  head: "1".repeat(40),
  ...over,
});

describe("lifecycle events: identity and contract", () => {
  test("the same entry always gives the same id; another key, attempt or repository another", () => {
    const a = lifecycleCloudEvent(fact(), CTX);
    expect(lifecycleCloudEvent(fact({ at: "2026-12-17T11:00:00.000Z" }), CTX).id).toBe(a.id);
    expect(lifecycleCloudEvent(fact({ key: "validations/1" }), CTX).id).not.toBe(a.id);
    expect(lifecycleCloudEvent(fact(), { ...CTX, attempt: 2 }).id).not.toBe(a.id);
    expect(lifecycleCloudEvent(fact(), { ...CTX, repositoryId: 7 }).id).not.toBe(a.id);
    expect(a.id).toBe(lifecycleEventId(4242, "ACME-101", 1, "validations/0"));
    expect(a).toMatchObject({
      type: LIFECYCLE_EVENT_TYPE,
      source: "urn:comforge:repository:4242:lifecycle",
      subject: "initiatives/ACME-101",
      data: { correlationId: "ACME-101", severity: "info", origin: "local-action" },
    });
  });

  test("a produced event parses; a failed outcome is an error and an uncertain one a warning", () => {
    for (const outcome of ["succeeded", "failed", "uncertain"] as const) {
      const e = lifecycleCloudEvent(fact({ outcome }), CTX);
      const p = parseLifecycleEvent(JSON.parse(JSON.stringify(e)));
      expect(p.ok).toBe(true);
    }
    expect(lifecycleCloudEvent(fact({ outcome: "failed" }), CTX).data.severity).toBe("error");
    expect(lifecycleCloudEvent(fact({ outcome: "uncertain" }), CTX).data.severity).toBe("warning");
  });

  test("a reused id, another repository's source, a downgraded severity or free text is refused", () => {
    const e = lifecycleCloudEvent(fact(), CTX);
    const other = lifecycleCloudEvent(fact({ key: "validations/9" }), CTX);
    const cases: [unknown, string][] = [
      [{ ...e, id: other.id }, "id"],
      [{ ...e, source: "urn:comforge:repository:7:lifecycle" }, "source"],
      [{ ...e, data: { ...e.data, outcome: "failed" } }, "data.severity"],
      [
        {
          ...e,
          data: { ...e.data, reason: `Tests failed: see ${["", "home", "me", ".env"].join("/")}` },
        },
        "data.reason",
      ],
      [{ ...e, data: { ...e.data, detail: { log: "line one\nline two" } } }, "data.detail"],
      [{ ...e, data: { ...e.data, prompt: "do the thing" } }, "data."],
      [{ ...e, type: "io.comforge.dispatch.job.noted.v1" }, "type"],
    ];
    for (const [raw, field] of cases) {
      const p = parseLifecycleEvent(raw);
      expect(p.ok).toBe(false);
      if (!p.ok) expect(p.field.startsWith(field)).toBe(true);
    }
  });
});

describe("lifecycle events: order", () => {
  test("facts recorded in the same instant keep the lifecycle's order, whatever their ids", () => {
    const at = "2026-12-17T10:00:00.000Z";
    const steps = [
      "cleaned",
      "cleanup-step",
      "verified",
      "started",
      "pull-request-published",
    ] as const;
    const events = steps.map((step) =>
      lifecycleCloudEvent(
        { step, key: step, at, outcome: "succeeded", origin: "local-action" },
        CTX,
      ),
    );
    const sorted = [...events].sort((a, b) =>
      lifecycleEventKey(a).localeCompare(lifecycleEventKey(b)),
    );
    expect(sorted.map((e) => e.data.step)).toEqual([
      "started",
      "verified",
      "pull-request-published",
      "cleanup-step",
      "cleaned",
    ]);
  });
});
