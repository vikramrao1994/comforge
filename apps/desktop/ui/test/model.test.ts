import { describe, expect, test } from "vitest";
import { addRepository, emptyConfig, keyFor, removeRepository, removeSecretBinding, setCommands, setSecretBinding } from "../draft.ts";
import { attention, authorizationState, controlsFor, gaps, jobLabel, lifecycle, mergeEvents, runtimeLabel } from "../model.ts";
import type { DispatchConfig, RuntimeState } from "../types.ts";
import { event, job } from "./fake.ts";

describe("what a job is called", () => {
  test("approval, publication, merge and cleanup are different states", () => {
    expect(jobLabel(job()).text).toBe("Approval required");
    expect(jobLabel(job({ state: "ready", authorized: true })).text).toBe("Authorized · waiting to start");
    expect(jobLabel(job({ state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } })).text).toBe("Pull request open · awaiting review");
    expect(jobLabel(job({ state: "completed", pullRequest: 57, cleanup: { state: "cleaned" } })).text).toBe("Completed · cleaned up");
    const steps = (j: ReturnType<typeof job>) => Object.fromEntries(lifecycle(j).map((s) => [s.name, s.reached]));
    const published = steps(job({ state: "completed", authorized: true, attempts: 1, pullRequest: 57, cleanup: { state: "awaiting-merge" } }));
    expect(published["Pull request published"]).toBe(true);
    expect(published["Merge observed"]).toBe(false);
    expect(published.Cleanup).toBe(false);
    const failedCleanup = steps(job({ state: "completed", authorized: true, attempts: 1, pullRequest: 57, cleanup: { state: "failed" } }));
    expect(failedCleanup["Merge observed"]).toBe(true);
    expect(failedCleanup.Cleanup).toBe(false);
    // Authorized is not started; a running job has not passed verification.
    const authorized = steps(job({ state: "ready", authorized: true }));
    expect(authorized["Authorization applied"]).toBe(true);
    expect(authorized["Agent started"]).toBe(false);
    expect(steps(job({ state: "running", authorized: true, attempts: 1 }))["Verification passed"]).toBe(false);
  });

  test("a cancellation request is not a cancellation, and an unknown state keeps its own name", () => {
    expect(jobLabel(job({ state: "running", cancelRequested: true })).text).toBe("Cancellation requested");
    expect(jobLabel(job({ state: "cancelled", cancelRequested: true })).text).toBe("Cancelled");
    expect(jobLabel(job({ state: "quarantined" })).text).toBe("quarantined");
    expect(jobLabel(job({ state: "uncertain" })).text).toContain("unknown");
  });

  test("every label has words, not only a colour", () => {
    for (const state of ["discovered", "awaiting_authorization", "ready", "running", "blocked", "failed", "uncertain", "completed", "cancelled", "superseded"])
      expect(jobLabel(job({ state })).text.length).toBeGreaterThan(3);
  });

  test("an authorization is none, received, applied, rejected or expired as the dispatcher knows it", () => {
    expect(authorizationState(job()).state).toBe("none");
    expect(authorizationState(job({ grants: [{ outcome: "deferred" }] })).state).toBe("received");
    expect(authorizationState(job({ grants: [{ outcome: "refused", reason: "authorization-mismatch" }] })).state).toBe("rejected");
    expect(authorizationState(job({ reason: "authorization-expired" })).state).toBe("expired");
    expect(
      authorizationState(
        job({ authorized: true, authorization: { source: "signed", authorizationId: "a", delivery: "draft", expiresAt: "2026-12-19T10:00:00Z" } }),
      ).state,
    ).toBe("applied");
  });

  test("only the controls the engine has for a state are offered", () => {
    expect(controlsFor(job())).toEqual(["authorize", "cancel"]);
    expect(controlsFor(job({ state: "blocked" }))).toEqual(["retry", "cancel"]);
    expect(controlsFor(job({ state: "uncertain" }))).toEqual(["recover", "cancel"]);
    expect(controlsFor(job({ state: "completed" }))).toEqual([]);
    expect(controlsFor(job({ state: "running", cancelRequested: true }))).toEqual([]);
    const asking = job({ state: "running", intervention: { requestId: `req-${"1".repeat(32)}`, kind: "question", state: "pending" } });
    expect(controlsFor(asking)).toEqual(["answer", "cancel"]);
    expect(controlsFor(job({ state: "running", intervention: { requestId: "r", kind: "question", state: "answered" } }))).toEqual(["cancel"]);
  });
});

describe("the inbox", () => {
  test("questions first, then blocked, then approvals, oldest first", () => {
    const items = attention([
      job({ jobId: "a", updatedAt: "2026-12-18T10:02:00Z" }),
      job({ jobId: "b", state: "blocked", updatedAt: "2026-12-18T10:03:00Z" }),
      job({ jobId: "c", state: "running", intervention: { requestId: "r", kind: "question", state: "pending" } }),
      job({ jobId: "d", updatedAt: "2026-12-18T10:01:00Z" }),
      job({ jobId: "e", state: "running" }),
      job({ jobId: "f", state: "completed" }),
    ]);
    expect(items.map((i) => i.job.jobId)).toEqual(["c", "b", "d", "a"]);
  });
});

describe("the runtime header", () => {
  const runtime = (state: string): RuntimeState => ({
    state,
    process: { phase: "running", attended: true, pid: 1 },
    paused: false,
    enabled: true,
    heartbeat: null,
    stale: false,
  });
  test("unknown is said as unknown, never as stopped or listening", () => {
    expect(runtimeLabel(runtime("unknown")).text).toBe("State unknown");
    expect(runtimeLabel(null).text).toBe("Checking…");
    expect(runtimeLabel(runtime("some-future-state")).text).toBe("State unknown");
    expect(runtimeLabel(runtime("listening")).text).toBe("Listening · Attended");
    expect(runtimeLabel(runtime("external")).text).toContain("outside this app");
    expect(runtimeLabel(runtime("draining")).text).toContain("after active jobs");
  });
});

describe("events", () => {
  test("duplicates and reordering collapse to one newest-first list", () => {
    const a = [event("j1", 1), event("j1", 2)];
    const merged = mergeEvents(a, [event("j1", 2), event("j1", 4), event("j1", 3), event("j2", 1)]);
    expect(merged.map((e) => e.eventId)).toEqual(["j1:4", "j1:3", "j1:2", "j1:1", "j2:1"]);
    expect(mergeEvents(merged, merged)).toHaveLength(5);
    expect(
      mergeEvents(
        [],
        Array.from({ length: 40 }, (_, i) => event("j", i + 1)),
        10,
      ),
    ).toHaveLength(10);
  });
  test("a hole in a job's sequence is reported as a gap", () => {
    expect(gaps([event("j1", 1), event("j1", 2), event("j2", 5)])).toEqual([]);
    expect(gaps([event("j1", 1), event("j1", 3)])).toEqual(["j1"]);
  });
});

describe("configuration drafts", () => {
  const base = (): DispatchConfig => ({ ...emptyConfig(), retention: { days: 9 }, limits: { maxAttempts: 2 } });
  test("adding a route touches only its own keys and refuses a duplicate", () => {
    const first = addRepository(base(), { repository: "example/widgets", repositoryId: 1, checkout: "/work/widgets" });
    if (!first.ok) throw new Error(first.reason);
    expect(first.key).toBe("widgets");
    expect(first.draft.retention).toEqual({ days: 9 });
    expect(first.draft.limits).toEqual({ maxAttempts: 2 });
    expect(first.draft.sources).toEqual([{ kind: "github-poll", repositories: ["widgets"], bootstrap: "preview" }]);
    expect(addRepository(first.draft, { repository: "example/widgets", repositoryId: 1, checkout: "/elsewhere" }).ok).toBe(false);
    expect(addRepository(first.draft, { repository: "example/other", repositoryId: 2, checkout: "/work/widgets" }).ok).toBe(false);
    const second = addRepository(first.draft, { repository: "other/Widgets", repositoryId: 3, checkout: "/work/w2" });
    if (!second.ok) throw new Error(second.reason);
    expect(second.key).toBe("widgets-2");
    expect(second.draft.sources?.[0]?.repositories).toEqual(["widgets", "widgets-2"]);
    expect(removeRepository(second.draft, "widgets").sources?.[0]?.repositories).toEqual(["widgets-2"]);
    expect(keyFor("a/..", [])).toBe("repository");
  });
  test("commands and secret bindings keep every other field", () => {
    const added = addRepository(base(), { repository: "example/widgets", repositoryId: 1, checkout: "/w" });
    if (!added.ok) throw new Error(added.reason);
    const draft = added.draft;
    (draft.repositories.widgets as Record<string, unknown>).priority = 5;
    const withCommands = setCommands(draft, "widgets", "bun run test\n\n  bun run lint  \n");
    expect(withCommands.repositories.widgets?.agentPolicy).toEqual({ mode: "enforce", commands: ["bun run test", "bun run lint"] });
    expect(withCommands.repositories.widgets?.priority).toBe(5);
    expect(draft.repositories.widgets?.agentPolicy).toBeUndefined();
    const bound = setSecretBinding(withCommands, "widgets", { name: "API_KEY", account: "CFDS_WIDGETS__API_KEY", phases: ["verify"] });
    expect(bound.repositories.widgets?.agentPolicy?.secrets).toEqual({
      acknowledge: "agent-reads-values",
      source: "environment",
      pass: [{ name: "API_KEY", from: "CFDS_WIDGETS__API_KEY", required: true, phases: ["verify"] }],
    });
    const unbound = removeSecretBinding(bound, "widgets", "API_KEY");
    expect(unbound.repositories.widgets?.agentPolicy).toEqual({ mode: "enforce", commands: ["bun run test", "bun run lint"] });
    expect(setCommands(unbound, "widgets", "").repositories.widgets?.agentPolicy).toBeUndefined();
  });
});

describe("reasons in words", () => {
  test("a known code has a sentence and a next step; an unknown one is shown as it is", async () => {
    const { explain, known } = await import("../reasons.ts");
    expect(explain("verify-unavailable")?.next).toContain("without a new launch");
    expect(known("delivery-refused")).toBe(true);
    expect(explain("some-new-code")).toEqual({ summary: "some-new-code" });
    expect(explain(null)).toBeNull();
  });
});

describe("policy drafts", () => {
  test("an edit changes one value and keeps everything else, unknown values included", async () => {
    const d = await import("../policyDraft.ts");
    const config = {
      schema: "comforge-config/v1",
      validation: { commands: [{ name: "test", run: ["go", "test"], extra: 1 }], timeoutSeconds: 10 },
      later: { x: 1 },
    };
    const r = d.setValidationCommands(config, [
      { name: "test", run: "go test ./..." },
      { name: "lint", run: "golangci-lint run" },
    ]);
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.later).toEqual({ x: 1 });
    expect((r.draft.validation as { timeoutSeconds: number }).timeoutSeconds).toBe(10);
    expect((r.draft.validation as { commands: unknown[] }).commands).toEqual([
      { name: "test", run: ["go", "test", "./..."], extra: 1 },
      { name: "lint", run: ["golangci-lint", "run"] },
    ]);
    expect(config.validation.commands[0]?.run).toEqual(["go", "test"]);
  });
  test("shell syntax and bad names are refused, never reshaped", async () => {
    const d = await import("../policyDraft.ts");
    for (const run of ["a && b", "echo $HOME", "x | y", "a > f", "'quoted'"]) expect(d.words(run)).toBeNull();
    expect(d.setValidationCommands({}, [{ name: "Bad Name", run: "go test" }]).ok).toBe(false);
    expect(d.setTdd({}, { mode: "enforce", runnerKind: "bun", run: "bun test; rm", testPaths: "" }).ok).toBe(false);
  });
  test("removing a domain removes every allowance that named it; adding one checks its id and folder", async () => {
    const d = await import("../policyDraft.ts");
    const policy = {
      domains: [
        { id: "a", root: "a", mayImport: ["b"] },
        { id: "b", root: "b" },
      ],
    };
    expect(d.domainsOf(d.removeDomain(policy, "b"))).toEqual([{ id: "a", root: "a", description: "", mayImport: [] }]);
    expect(d.addDomain(policy, { id: "c", root: "../c", description: "", mayImport: [] }).ok).toBe(false);
    expect(d.addDomain(policy, { id: "a", root: "x", description: "", mayImport: [] }).ok).toBe(false);
    expect(d.domainsOf(d.setMayImport(policy, "b", ["a", "a"]))[1]?.mayImport).toEqual(["a"]);
  });
  test("a rule's severity, action or file limit is the only thing that changes", async () => {
    const d = await import("../policyDraft.ts");
    const policy = { rules: [{ id: "big", type: "large-file", severity: "error", maxBytes: 10, exclude: ["*.png"] }] };
    const next = d.setRuleField(policy, "big", "maxBytes", 20);
    expect(next.rules).toEqual([{ id: "big", type: "large-file", severity: "error", maxBytes: 20, exclude: ["*.png"] }]);
  });
});

describe("event targets", () => {
  const config = {
    schema: "comforge-dispatch-config/v1",
    enabled: true,
    sources: [],
    repositories: {},
    events: { mode: "none", staleAfterSeconds: 900 },
  } as unknown as DispatchConfig;
  test("a target is HTTPS without credentials (HTTP only to localhost), for chosen repositories", async () => {
    const d = await import("../draft.ts");
    const add = (url: string, repositories = ["o/a"]) => d.addWebhook(config, { id: "host", url, repositories, lifecycle: false });
    expect(add("https://host.example/e").ok).toBe(true);
    expect(add("http://localhost:8080/e").ok).toBe(true);
    for (const bad of ["http://host.example/e", `https://user:pw${"@"}host.example/e`, "ftp://x", "not a url"]) expect(add(bad).ok).toBe(false);
    expect(add("https://host.example/e", []).ok).toBe(false);
    const r = add("https://host.example/e");
    if (!r.ok) throw new Error(r.reason);
    expect(r.draft.events).toMatchObject({
      mode: "none",
      staleAfterSeconds: 900,
      webhooks: [{ id: "host", url: "https://host.example/e", repositories: ["o/a"] }],
    });
    expect(d.addWebhook(r.draft, { id: "host", url: "https://other.example", repositories: ["o/a"], lifecycle: false }).ok).toBe(false);
  });
  test("its secret is named by account, its questions sealed to a public key, and both can be removed", async () => {
    const d = await import("../draft.ts");
    const added = d.addWebhook(config, { id: "host", url: "https://host.example/e", repositories: ["o/a"], lifecycle: true });
    if (!added.ok) throw new Error(added.reason);
    const secret = d.setWebhookSecret(added.draft, "host", "CFDS_WEBHOOK_HOST__SIGNING_SECRET");
    expect(secret.events?.webhooks?.[0]?.secretEnv).toBe("CFDS_WEBHOOK_HOST__SIGNING_SECRET");
    expect(d.setDetailSealing(secret, "host", { recipientKeyId: "k1", recipientPublicKeyPem: "not a key", signingKeyFile: "" }).ok).toBe(false);
    expect(
      d.setDetailSealing(secret, "host", {
        recipientKeyId: "k1",
        recipientPublicKeyPem: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----",
        signingKeyFile: "relative.pem",
      }).ok,
    ).toBe(false);
    const sealed = d.setDetailSealing(secret, "host", {
      recipientKeyId: "k1",
      recipientPublicKeyPem: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----",
      signingKeyFile: "/keys/sign.pem",
    });
    if (!sealed.ok) throw new Error(sealed.reason);
    expect(sealed.draft.events?.webhooks?.[0]?.interventionDetail).toMatchObject({ recipientKeyId: "k1", signingKeyFile: "/keys/sign.pem" });
    const unsealed = d.setDetailSealing(sealed.draft, "host", null);
    if (!unsealed.ok) throw new Error(unsealed.reason);
    expect(unsealed.draft.events?.webhooks?.[0]).not.toHaveProperty("interventionDetail");
    expect(d.removeWebhook(sealed.draft, "host").events?.webhooks).toEqual([]);
  });
});
