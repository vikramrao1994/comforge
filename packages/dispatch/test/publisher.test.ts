import { describe, expect, test } from "bun:test";
import type { PublisherIdentity, PublisherPolicyInput } from "@comforge/core";
import { failureClassOf, type JobRecord } from "../src/index.ts";
import {
  config,
  DIGEST,
  newWorld,
  ownerKey,
  REPO,
  REPO_ID,
  rig,
  signedAuthorization,
  type World,
  withRevision,
} from "./harness.ts";

/**
 * The dispatcher's publisher gate (U4). A specification digest is integrity and nothing else:
 * anyone who can open an issue can publish a marker whose digest matches their own text. So the
 * account or app the tracker authenticated as the author is weighed against the repository's
 * pinned policy wherever a specification is read — discovery, binding, every recheck before a
 * launch, a retry and a delivery — and a repository with no policy behaves exactly as before.
 */

const OWNER_ACCOUNT = 1001;
const owner: PublisherIdentity = {
  accountId: OWNER_ACCOUNT,
  login: "owner",
  accountType: "User",
  appId: null,
  appSlug: null,
  association: "OWNER",
};
const forger: PublisherIdentity = {
  accountId: 31337,
  login: "owner",
  accountType: "User",
  appId: null,
  appSlug: null,
  association: "NONE",
};

function pinned(publishers: PublisherPolicyInput) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        publishers,
      },
    },
  });
}

function publishedBy(world: World, publisher: PublisherIdentity | undefined, issue = 12) {
  const i = world.issues.get(issue);
  if (!i) throw new Error("no issue");
  world.issues.set(issue, { ...i, ...(publisher ? { publisher } : {}) });
}

const enforce: PublisherPolicyInput = { mode: "enforce", accountIds: [OWNER_ACCOUNT] };

describe("discovery", () => {
  test("a specification published by a pinned account is queued", async () => {
    const world = newWorld();
    publishedBy(world, owner);
    const r = rig({ world, config: pinned(enforce) });
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items[0]?.reason).toBeUndefined();
    expect((await r.store.list()).length).toBe(1);
  });

  test("a forged marker by an untrusted author is refused, digest and all", async () => {
    const world = newWorld();
    publishedBy(world, forger);
    const r = rig({ world, config: pinned(enforce) });
    // The digest matches: this is exactly the gap a digest alone cannot close.
    expect(world.issues.get(12)?.digestMatches).toBe(true);
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items[0]?.reason).toBe("publisher-untrusted");
    expect(scan.items[0]?.detail).toMatchObject({ provenance: "publisher-not-pinned" });
    expect(await r.store.list()).toEqual([]);
  });

  test("the same login under another account id is refused", async () => {
    const world = newWorld();
    publishedBy(world, { ...owner, accountId: 777 });
    const r = rig({ world, config: pinned(enforce) });
    expect((await r.dispatcher.scan({ record: true })).items[0]?.reason).toBe(
      "publisher-untrusted",
    );
  });

  test("a tracker that reports no publisher fails closed under an enforcing policy", async () => {
    const world = newWorld();
    publishedBy(world, undefined);
    const r = rig({ world, config: pinned(enforce) });
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items[0]?.reason).toBe("publisher-untrusted");
    expect(scan.items[0]?.detail).toMatchObject({ provenance: "publisher-unverifiable" });
  });

  test("a bot publishing through a pinned app is queued", async () => {
    const world = newWorld();
    publishedBy(world, {
      accountId: 500,
      login: "acme-bot[bot]",
      accountType: "Bot",
      appId: 77,
      appSlug: "acme-bot",
      association: "NONE",
    });
    const r = rig({ world, config: pinned({ mode: "enforce", appIds: [77] }) });
    await r.dispatcher.scan({ record: true });
    expect((await r.store.list()).length).toBe(1);
  });
});

describe("migration and compatibility", () => {
  test("a repository with no policy keeps its pre-0.4.0 behaviour exactly", async () => {
    const world = newWorld();
    publishedBy(world, forger);
    const r = rig({ world });
    await r.dispatcher.scan({ record: true });
    expect((await r.store.list()).length).toBe(1);
  });

  test("observe records the verdict and queues the job anyway", async () => {
    const world = newWorld();
    publishedBy(world, forger);
    const r = rig({
      world,
      config: pinned({ mode: "observe", accountIds: [OWNER_ACCOUNT] }),
    });
    await r.dispatcher.scan({ record: true });
    expect((await r.store.list()).length).toBe(1);
  });

  test("a disabled policy weighs nothing, even with ids pinned", async () => {
    const world = newWorld();
    publishedBy(world, forger);
    const r = rig({
      world,
      config: pinned({ mode: "disabled", accountIds: [OWNER_ACCOUNT] }),
    });
    await r.dispatcher.scan({ record: true });
    expect((await r.store.list()).length).toBe(1);
  });

  test("an enforcing policy that pins nothing is refused by the configuration itself", () => {
    expect(() => pinned({ mode: "enforce" })).toThrow();
  });
});

describe("rechecks: a publisher is weighed again, never inherited", () => {
  const ready = async (world: World, policy: PublisherPolicyInput) => {
    const r = rig({ world, config: pinned(policy) });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    const job = jobs[0] as JobRecord;
    const ok = await r.dispatcher.authorize({
      jobId: job.operationId,
      envelope: signedAuthorization(ownerKey(world)),
    });
    expect(ok.state).toBe("ready");
    return r;
  };

  test("a publisher revoked after the authorization stops the launch", async () => {
    const world = newWorld();
    publishedBy(world, owner);
    const r = await ready(world, enforce);
    // The owner revokes the account between the approval and the launch; the dispatcher reads the
    // specification again right before launching and weighs the publisher again.
    r.world.onSpecificationRead = () => {
      publishedBy(r.world, forger);
    };
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.list())[0] as JobRecord;
    expect(job.reason).toBe("publisher-untrusted");
    expect(r.world.spawned.filter((s) => s.args[0] === "-p")).toEqual([]);
  });

  test("an untrusted publisher is security-sensitive: never retried automatically", () => {
    expect(failureClassOf("publisher-untrusted")).toBe("security-sensitive");
  });
});

describe("revisions", () => {
  test("a revision inherits nothing: its own specification's publisher is weighed", async () => {
    const world = newWorld();
    withRevision(world);
    publishedBy(world, forger);
    world.discoverable = [
      { repositoryId: REPO_ID, kind: "revision", pullRequest: 30, reviewedHead: "1".repeat(40) },
    ];
    const r = rig({ world, config: pinned(enforce) });
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items[0]?.reason).toBe("publisher-untrusted");
    expect(await r.store.list()).toEqual([]);
  });

  test("a revision of a specification published by a pinned account is queued", async () => {
    const world = newWorld();
    withRevision(world);
    publishedBy(world, owner);
    world.discoverable = [
      { repositoryId: REPO_ID, kind: "revision", pullRequest: 30, reviewedHead: "1".repeat(40) },
    ];
    const r = rig({ world, config: pinned(enforce) });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    expect(jobs.length).toBe(1);
    expect(jobs[0]?.candidate.specDigest).toBe(DIGEST);
  });
});
