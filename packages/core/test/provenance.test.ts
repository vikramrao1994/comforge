import { describe, expect, test } from "bun:test";
import {
  describeProvenance,
  PROVENANCE_SCHEMA,
  type PublisherIdentity,
  type PublisherPolicy,
  PublisherPolicySchema,
  type SpecificationIntegrity,
  UNPINNED_PUBLISHER_POLICY,
  verifySpecificationProvenance,
} from "../src/index.ts";

/**
 * Publisher provenance: integrity, publisher and policy are three separate facts, and the only
 * accepted result is the one where all three held. Every case here is a trust boundary; a test
 * that passes with a check removed is not a test of it, so each asserts the exact refusal reason.
 */

const DIGEST = "a".repeat(64);
const OWNER: PublisherIdentity = {
  accountId: 1001,
  login: "owner",
  accountType: "User",
  appId: null,
  appSlug: null,
  association: "OWNER",
};
const INTEGRITY: SpecificationIntegrity = {
  ticketId: "ACME-101",
  digest: DIGEST,
  digestMatches: true,
};

const policy = (over: Partial<PublisherPolicy> = {}): PublisherPolicy => ({
  mode: "enforce",
  accountIds: [1001],
  appIds: [],
  logins: [],
  appSlugs: [],
  allowLogins: false,
  revokedAccountIds: [],
  revokedAppIds: [],
  revokedLogins: [],
  ...over,
});

const verify = (
  over: {
    publisher?: PublisherIdentity;
    policy?: PublisherPolicy;
    verification?: SpecificationIntegrity | null;
    expect?: { repositoryId?: number; issue?: number; digest?: string };
    repositoryId?: number;
    issue?: number;
  } = {},
) =>
  verifySpecificationProvenance({
    repository: "acme/widgets",
    repositoryId: over.repositoryId ?? 4242,
    issue: over.issue ?? 12,
    verification: over.verification === undefined ? INTEGRITY : over.verification,
    publisher: over.publisher ?? OWNER,
    policy: over.policy ?? policy(),
    ...(over.expect ? { expect: over.expect } : {}),
  });

describe("integrity is not provenance", () => {
  test("a genuine owner publication under a pinned account id is accepted", () => {
    const p = verify();
    expect(p.schema).toBe(PROVENANCE_SCHEMA);
    expect(p.accepted).toBe(true);
    expect(p.reason).toBeNull();
    expect(p.trust).toBe("trusted");
    expect(p.matchedBy).toBe("account-id");
    expect(p.strength).toBe("strong");
    expect(p.attribution).toBe("user");
    expect(p.digestMatches).toBe(true);
  });

  test("a forged marker whose digest matches, published by an untrusted author, is refused", () => {
    // The whole point of U4: the digest is unkeyed, so this one verifies perfectly.
    const p = verify({
      publisher: { ...OWNER, accountId: 7, login: "drive-by", association: "NONE" },
    });
    expect(p.digestMatches).toBe(true);
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("publisher-not-pinned");
    expect(p.trust).toBe("untrusted");
  });

  test("a pinned publisher does not rescue a changed specification", () => {
    const p = verify({ verification: { ...INTEGRITY, digestMatches: false } });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("specification-changed");
  });

  test("an issue with no marker is refused before the publisher is weighed", () => {
    const p = verify({ verification: null });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("specification-missing");
    expect(p.digest).toBeNull();
  });
});

describe("identity, not names", () => {
  test("the same login under a different account id is not the pinned publisher", () => {
    const p = verify({ publisher: { ...OWNER, accountId: 9999 } });
    expect(p.accepted).toBe(false);
    // The login is not pinned at all here, so this is a plain miss, not a collision.
    expect(p.reason).toBe("publisher-not-pinned");
  });

  test("a login pinned beside ids refuses an account whose id is not one of them", () => {
    const p = verify({
      publisher: { ...OWNER, accountId: 9999 },
      policy: policy({ logins: ["owner"], allowLogins: true }),
    });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("publisher-identity-conflict");
  });

  test("a login match without allowLogins is refused and says so", () => {
    const p = verify({
      publisher: {
        accountId: null,
        login: "owner",
        accountType: null,
        appId: null,
        appSlug: null,
        association: null,
      },
      policy: policy({ accountIds: [], logins: ["owner"], allowLogins: false, mode: "observe" }),
    });
    // `observe` accepts, but the publisher verdict still records the near miss.
    expect(p.trust).toBe("untrusted");
    expect(p.matchedBy).toBe("none");
  });

  test("a login match with allowLogins is accepted and reported as weak", () => {
    const p = verify({
      publisher: {
        accountId: null,
        login: "owner",
        accountType: null,
        appId: null,
        appSlug: null,
        association: null,
      },
      policy: policy({ accountIds: [], logins: ["owner"], allowLogins: true }),
    });
    expect(p.accepted).toBe(true);
    expect(p.matchedBy).toBe("login");
    expect(p.strength).toBe("weak");
  });

  test("a provider that states no identity at all fails closed under enforce", () => {
    const p = verify({
      publisher: {
        accountId: null,
        login: null,
        accountType: null,
        appId: null,
        appSlug: null,
        association: null,
      },
    });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("publisher-unverifiable");
    expect(p.attribution).toBe("unknown");
  });
});

describe("apps, bots and delegation", () => {
  const bot: PublisherIdentity = {
    accountId: 500,
    login: "acme-bot[bot]",
    accountType: "Bot",
    appId: 77,
    appSlug: "acme-bot",
    association: "NONE",
  };

  test("a bot account publishing through its own app is attributed to the app", () => {
    const p = verify({ publisher: bot, policy: policy({ accountIds: [], appIds: [77] }) });
    expect(p.accepted).toBe(true);
    expect(p.matchedBy).toBe("app-id");
    expect(p.attribution).toBe("app");
  });

  test("a person publishing through an app is delegated, and the app alone can pin it", () => {
    const delegated: PublisherIdentity = { ...OWNER, appId: 77, appSlug: "acme-bot" };
    const p = verify({ publisher: delegated, policy: policy({ accountIds: [], appIds: [77] }) });
    expect(p.accepted).toBe(true);
    expect(p.attribution).toBe("delegated-app");
    expect(p.matchedBy).toBe("app-id");
  });

  test("pinning only the app does not trust a person publishing without it", () => {
    const p = verify({ policy: policy({ accountIds: [], appIds: [77] }) });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("publisher-not-pinned");
  });

  test("a bot account with no app is attributed as a bot", () => {
    const p = verify({
      publisher: { ...bot, appId: null, appSlug: null },
      policy: policy({ accountIds: [500] }),
    });
    expect(p.attribution).toBe("bot");
    expect(p.accepted).toBe(true);
  });
});

describe("revocation and empty policy", () => {
  test("a revoked account is refused even while it is pinned", () => {
    const p = verify({ policy: policy({ revokedAccountIds: [1001] }) });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("publisher-revoked");
  });

  test("a revoked app is refused even while its id is pinned", () => {
    const p = verify({
      publisher: { ...OWNER, appId: 77, appSlug: "acme-bot" },
      policy: policy({ accountIds: [], appIds: [77], revokedAppIds: [77] }),
    });
    expect(p.reason).toBe("publisher-revoked");
  });

  test("a revoked login is refused whatever else matches", () => {
    const p = verify({ policy: policy({ revokedLogins: ["OWNER"] }) });
    expect(p.reason).toBe("publisher-revoked");
  });

  test("enforce with nothing pinned refuses rather than accepting everybody", () => {
    const p = verify({ policy: { ...policy(), accountIds: [] } });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("policy-empty");
  });
});

describe("replay and binding", () => {
  test("a read of another repository than the caller expects is refused", () => {
    const p = verify({ expect: { repositoryId: 777 } });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("specification-mismatch");
  });

  test("a read of another issue than the caller expects is refused", () => {
    const p = verify({ expect: { issue: 13 } });
    expect(p.reason).toBe("specification-mismatch");
  });

  test("a specification whose digest is not the one the caller holds is refused", () => {
    const p = verify({ expect: { digest: "b".repeat(64) } });
    expect(p.reason).toBe("specification-changed");
  });

  test("the result carries the repository and issue it was verified against", () => {
    const p = verify();
    expect(p.repositoryId).toBe(4242);
    expect(p.issue).toBe(12);
    expect(p.repository).toBe("acme/widgets");
  });
});

describe("migration and modes", () => {
  test("no policy at all reports unverified and accepts, exactly as before pinning", () => {
    const p = verify({ policy: UNPINNED_PUBLISHER_POLICY });
    expect(p.accepted).toBe(true);
    expect(p.trust).toBe("unverified");
    expect(p.policyMode).toBe("disabled");
  });

  test("observe computes the same verdict and refuses nothing for it", () => {
    const p = verify({
      publisher: { ...OWNER, accountId: 7 },
      policy: policy({ mode: "observe" }),
    });
    expect(p.accepted).toBe(true);
    expect(p.trust).toBe("untrusted");
    expect(p.reason).toBeNull();
  });

  test("observe still refuses a changed specification: integrity is never observed away", () => {
    const p = verify({
      verification: { ...INTEGRITY, digestMatches: false },
      policy: policy({ mode: "observe" }),
    });
    expect(p.accepted).toBe(false);
    expect(p.reason).toBe("specification-changed");
  });

  test("a disabled policy never reports a publisher as trusted", () => {
    const p = verify({ policy: { ...policy(), mode: "disabled" } });
    expect(p.trust).toBe("unverified");
  });
});

describe("the policy schema", () => {
  test("an enforcing policy must pin something", () => {
    expect(PublisherPolicySchema.safeParse({ mode: "enforce" }).success).toBe(false);
    expect(PublisherPolicySchema.safeParse({ mode: "enforce", accountIds: [1] }).success).toBe(
      true,
    );
  });

  test("logins without allowLogins are refused, so a weak pin is never silently ignored", () => {
    expect(PublisherPolicySchema.safeParse({ mode: "enforce", logins: ["owner"] }).success).toBe(
      false,
    );
    expect(
      PublisherPolicySchema.safeParse({ mode: "enforce", logins: ["owner"], allowLogins: true })
        .success,
    ).toBe(true);
  });

  test("unknown keys are refused, not ignored", () => {
    expect(
      PublisherPolicySchema.safeParse({ mode: "observe", trustEverything: true }).success,
    ).toBe(false);
  });

  test("a default policy observes nothing and pins nothing", () => {
    const parsed = PublisherPolicySchema.parse({ mode: "disabled" });
    expect(parsed.allowLogins).toBe(false);
    expect(parsed.accountIds).toEqual([]);
  });
});

describe("the one-line description", () => {
  test("names the id that matched and never a login that did not", () => {
    expect(describeProvenance(verify())).toContain("account 1001");
    expect(describeProvenance(verify())).not.toContain("login");
  });

  test("names the refusal of a publication that was not accepted", () => {
    const line = describeProvenance(verify({ publisher: { ...OWNER, accountId: 7 } }));
    expect(line).toContain("refused (publisher-not-pinned)");
    expect(line).toContain("integrity verified");
  });
});
