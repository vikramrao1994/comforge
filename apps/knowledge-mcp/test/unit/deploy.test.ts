import { describe, expect, test } from "bun:test";
import { activeVersionId, decideDeploy, versionTag } from "../../scripts/deploy.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const base = {
  branch: "main",
  commit: B,
  mainHead: B,
  activeTag: A,
  activeIsAncestor: true,
  firstDeployment: false,
} as const;

describe("the guarded deploy", () => {
  test("advances production only from an ancestor, at the head of main", () => {
    expect(decideDeploy(base)).toMatchObject({ deploy: true });
  });

  test("refuses every unsafe or unknown situation", () => {
    const cases: [string, Partial<Parameters<typeof decideDeploy>[0]>, 0 | 1][] = [
      ["another branch", { branch: "feature" }, 0],
      ["superseded by a newer push", { mainHead: "c".repeat(40) }, 0],
      ["already active", { activeTag: B }, 0],
      ["main unreadable", { mainHead: null }, 1],
      ["an out-of-order build (active is not an ancestor)", { activeIsAncestor: false }, 1],
      ["history missing", { activeIsAncestor: null }, 1],
      ["active version without a commit tag", { activeTag: null }, 1],
      ["first deployment without authorization", { activeTag: "none" }, 1],
      ["malformed commit", { commit: "HEAD", mainHead: "HEAD" }, 1],
    ];
    for (const [name, over, exit] of cases)
      expect({ name, d: decideDeploy({ ...base, ...over }) }).toMatchObject({
        name,
        d: { deploy: false, exit },
      });
    expect(decideDeploy({ ...base, activeTag: "none", firstDeployment: true }).deploy).toBe(true);
  });

  test("reads the active version and its tag, and nothing that is not there", () => {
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
    expect(versionTag({ annotations: {} })).toBeNull();
  });
});
