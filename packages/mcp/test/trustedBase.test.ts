import { afterEach, expect, test } from "bun:test";
import type { Runtime } from "@comforge/cli";
import { trustedConfig } from "../src/host.ts";
import { baseConfig, connect, createWorld, principal, type World } from "./harness.ts";

// 0.26.0 (issue #241, R1): the server trusts what the CLI trusts. A credential leaves only for the
// configuration that the remote's default branch names; local reads go on in a clone that cannot tell.

let w: World;
afterEach(() => w.dispose());
const CRAFTED = "https://crafted.example.test";

async function origins(): Promise<{ refused: boolean; seen: string[] }> {
  const seen: string[] = [];
  const s = await connect({
    repositories: [w.binding],
    host: w.host({
      runtime: (b): Runtime => ({
        ...w.rt(b.root),
        fetchImpl: (async (input: string | URL | Request) => {
          seen.push(new URL(String(input instanceof Request ? input.url : input)).origin);
          return Response.json([]);
        }) as typeof fetch,
      }),
    }),
    principal: principal(["read-only"]),
    transport: "stdio",
  });
  const r = await s.call("comforge_issue", { repository: "widgets", number: 1 });
  await s.close();
  return { refused: r.isError === true, seen };
}
const git = (...args: string[]) => w.sh(w.primary, "git", ...args);
/** `main` of the remote names itself and another API origin; the default branch is `develop`, without either. */
function craftedMain() {
  const base = baseConfig();
  w = createWorld({
    config: { ...base, repository: { ...(base.repository as object), apiOrigin: CRAFTED } },
  });
  git("checkout", "--quiet", "--orphan", "develop");
  git("rm", "--quiet", "-rf", ".");
  git("commit", "--quiet", "--allow-empty", "-m", "the default branch");
  git("push", "--quiet", "origin", "develop");
  w.sh(w.remote, "git", "symbolic-ref", "HEAD", "refs/heads/develop");
}

test("a branch that names itself gets no credential, whether the clone knows the default branch or asks", async () => {
  craftedMain();
  expect(await origins()).toEqual({ refused: true, seen: [] });
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
  expect(await origins()).toEqual({ refused: true, seen: [] });
});

test("a clone that was made before its remote had a branch: local reads go on, a credential asks first", () => {
  w = createWorld();
  const rt = w.rt(w.primary);
  expect(trustedConfig(rt, w.binding).repository.baseBranch).toBe("main");
  expect(() => git("symbolic-ref", "refs/remotes/origin/HEAD")).toThrow();
  expect(trustedConfig(rt, w.binding, "credential").repository.baseBranch).toBe("main");
  expect(git("symbolic-ref", "refs/remotes/origin/HEAD")).toBe("refs/remotes/origin/main");
});

test("a remote branch that is called HEAD is not the default branch", async () => {
  craftedMain();
  // As a fetch leaves it in a clone without a default branch: a plain ref, and no pointer.
  git("update-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  const rt = w.rt(w.primary);
  expect(() => trustedConfig(rt, w.binding, "credential")).toThrow();
  expect(await origins()).toEqual({ refused: true, seen: [] });
});

test("the base the owner confirmed is the server's as well: one authority, not two", () => {
  w = createWorld();
  const base = baseConfig();
  git("checkout", "--quiet", "-b", "release/1.x");
  w.commitFile(
    w.primary,
    "comforge.config.json",
    JSON.stringify({
      ...base,
      repository: { ...(base.repository as object), baseBranch: "release/1.x" },
    }),
    "a base of its own",
  );
  git("push", "--quiet", "origin", "release/1.x");
  const rt = w.rt(w.primary);
  expect(trustedConfig(rt, w.binding, "credential").repository.baseBranch).toBe("main");
  git("config", "--local", "--add", "comforge.confirmedBase", "origin/release/1.x");
  expect(trustedConfig(rt, w.binding).repository.baseBranch).toBe("release/1.x");
});

test("another command that learns the default branch between two reads does not leave the server without a base", () => {
  w = createWorld();
  const rt = w.rt(w.primary);
  let reads = 0;
  const raced: Runtime = {
    ...rt,
    run: (command, args, options) => {
      const r = rt.run(command, args, options);
      if (command === "git" && args.includes("symbolic-ref") && ++reads === 1)
        git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
      return r;
    },
  };
  expect(trustedConfig(raced, w.binding).repository.baseBranch).toBe("main");
  expect(reads).toBeGreaterThan(1);
});

test("what is learned in between decides, also against main", () => {
  craftedMain();
  const rt = w.rt(w.primary);
  let reads = 0;
  const raced: Runtime = {
    ...rt,
    run: (command, args, options) => {
      const r = rt.run(command, args, options);
      if (command === "git" && args.includes("symbolic-ref") && ++reads === 1)
        git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
      return r;
    },
  };
  expect(() => trustedConfig(raced, w.binding)).toThrow("names no trusted comforge.config.json");
});
