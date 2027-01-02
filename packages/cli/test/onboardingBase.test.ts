/** One trusted base (issue #241, R1): what is refused where two are named, and where a credential never goes. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readWorkingConfig } from "../src/config.ts";
import { ghHost } from "../src/github.ts";
import { trustedBase } from "../src/repository.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

let w: World;
afterEach(() => w.dispose());
const git = (...args: string[]) => w.sh(w.primary, "git", ...args);
const start = (id: string) => w.cli(["start", id, "--issue", String(w.specIssue(id))]);
/** A branch whose own configuration names it as the base, pushed as anybody with write access can. */
const named = (branch: string) => {
  const base = baseConfig();
  git("checkout", "--quiet", "-b", branch);
  w.commitFile(
    w.primary,
    "comforge.config.json",
    JSON.stringify({ ...base, repository: { ...base.repository, baseBranch: branch } }),
    "a base of its own",
  );
  git("push", "--quiet", "origin", branch);
};
const knowsDefault = () =>
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
/** Every request that reached the GitHub stand-in: a client that opened would have made one. */
let requests = 0;
const world = () => {
  w = createWorld();
  requests = 0;
  w.gh.readOverrides.unshift(() => {
    requests++;
    return undefined;
  });
};

describe("two bases", () => {
  test("in the usual case each remote question is asked once, on every command", () => {
    world();
    const asked: string[] = [];
    const rt = w.rt();
    const counting = {
      ...rt,
      run: ((command, args, options) => {
        if (command === "git") asked.push(args.find((a) => !a.startsWith("-")) as string);
        return rt.run(command, args, options);
      }) as typeof rt.run,
    };
    const { config } = trustedBase(counting, w.primary, readWorkingConfig(w.primary));
    expect(config.repository.baseBranch).toBe("main");
    // Every governed command pays for these: a process costs a few times more on macOS than on Linux.
    expect(asked.filter((a) => a === "fetch" || a === "ls-remote")).toEqual(["fetch", "ls-remote"]);
    expect(asked.length).toBeLessThanOrEqual(9);
  });

  test("a start waits for the owner, work under way goes on, and a confirmation is of one base", async () => {
    world();
    expect((await start("ACME-1")).code).toBe(0);
    named("release/1.x");
    knowsDefault();
    expect((await start("ACME-3")).json).toMatchObject({
      error: "untrusted-config-change",
      detail: {
        reason: "BASE_AMBIGUOUS",
        bases: { checkout: "origin/release/1.x", defaultBranch: "origin/main" },
      },
    });
    expect((await w.cli(["verify", "ACME-1"])).json.status).toBe("PASS");
    git("config", "--local", "--add", "comforge.confirmedBase", "origin/other");
    expect((await start("ACME-4")).code).toBe(1);
    git("config", "--local", "--add", "comforge.confirmedBase", "origin/release/1.x");
    expect((await start("ACME-5")).code).toBe(0);
  }, 60_000);

  test("a second remote does not vouch for itself, however well it agrees with itself", async () => {
    world();
    knowsDefault();
    git("checkout", "--quiet", "-b", "theirs");
    const fork = path.join(w.root, "fork.git");
    w.sh(w.root, "git", "init", "--quiet", "--bare", "-b", "main", fork);
    git("remote", "add", "mallory", fork);
    const base = baseConfig();
    w.commitFile(
      w.primary,
      "comforge.config.json",
      JSON.stringify({ ...base, repository: { ...base.repository, remote: "mallory" } }),
      "theirs",
    );
    git("push", "--quiet", "mallory", "HEAD:refs/heads/main");
    git("fetch", "--quiet", "mallory");
    git("symbolic-ref", "refs/remotes/mallory/HEAD", "refs/remotes/mallory/main");
    expect((await w.cli(["comments", "1"])).json.detail.reason).toBe("BASE_AMBIGUOUS");
    expect(requests).toBe(0);
  }, 60_000);

  test("a default branch nobody can tell vouches for nothing; one with an unusual name, or renamed, is asked for", async () => {
    world();
    named("crafted");
    w.sh(w.remote, "git", "symbolic-ref", "HEAD", "refs/heads/gone");
    expect((await w.cli(["comments", "1"])).json.detail.reason).toBe("BASE_UNKNOWN");
    w.sh(w.remote, "git", "branch", "rel+1", "main");
    w.sh(w.remote, "git", "symbolic-ref", "HEAD", "refs/heads/rel+1");
    expect((await w.cli(["comments", "1"])).json.detail.reason).toBe("BASE_AMBIGUOUS");
    expect(requests).toBe(0);
    // The owner renamed the default branch since this clone was made: the remote's answer counts.
    git("checkout", "--quiet", "main");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/crafted");
    w.sh(w.remote, "git", "symbolic-ref", "HEAD", "refs/heads/main");
    expect((await start("ACME-1")).code).toBe(0);
  }, 60_000);

  test("what a clone remembers does not vouch: the branch was renamed, and somebody made the old name again", async () => {
    world();
    git("branch", "--quiet", "-m", "main", "master");
    const base = baseConfig();
    const on = (branch: string) =>
      JSON.stringify({ ...base, repository: { ...base.repository, baseBranch: branch } });
    w.commitFile(w.primary, "comforge.config.json", on("master"), "an earlier default");
    git("push", "--quiet", "origin", "master");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/master");
    // On the remote the default branch is main, which names itself; master is anybody's now.
    expect(w.sh(w.remote, "git", "symbolic-ref", "HEAD")).toBe("refs/heads/main");
    expect((await w.cli(["comments", "1"])).json.detail).toMatchObject({
      reason: "BASE_AMBIGUOUS",
      bases: { checkout: "origin/master", defaultBranch: "origin/main" },
    });
    expect(requests).toBe(0);
    // Gone there altogether: not told to push it again.
    w.sh(w.remote, "git", "branch", "--quiet", "-D", "master");
    const gone = await w.cli(["comments", "1"]);
    expect(JSON.stringify(gone.json)).not.toContain("git push");
    expect(gone.json.detail.reason).toBe("BASE_AMBIGUOUS");
  }, 60_000);

  test("an included file of the working tree does not say where a remote is", async () => {
    world();
    w.commitFile(w.primary, ".gitcfg", "[user]\n\tname = x\n", "shared settings");
    git("config", "--local", "include.path", "../.gitcfg");
    expect((await start("ACME-1")).code).toBe(0);
    requests = 0;
    writeFileSync(
      path.join(w.primary, ".gitcfg"),
      `[url "${w.root}/elsewhere"]\n\tinsteadOf = ${w.remote}\n`,
    );
    expect((await w.cli(["comments", "1"])).json.detail).toMatchObject({
      reason: "REMOTE_IN_TREE",
    });
    expect(requests).toBe(0);
  }, 60_000);

  test("artifacts keep the token of another host at home, and gh is asked for the login of the right one", async () => {
    const base = baseConfig();
    w = createWorld({
      config: {
        ...base,
        repository: { ...base.repository, apiOrigin: "https://api.ghe.example.test" },
      },
    });
    requests = 0;
    w.gh.readOverrides.unshift(() => {
      requests++;
      return undefined;
    });
    const r = await w.cli(["artifacts", "list", "--issue", "1"]);
    expect(r.json.detail.reason).toBe("ARTIFACTS_NEED_GITHUB_COM");
    expect(requests).toBe(0);
    expect(ghHost("https://api.github.com")).toBe("github.com");
    expect(ghHost("https://ghe.example.test/api/v3")).toBe("ghe.example.test");
    expect(ghHost("https://api.octo.ghe.com")).toBe("octo.ghe.com");
  }, 60_000);

  test("the checkout of an initiative trusts what its clone does, not the branch that was checked out there", async () => {
    world();
    knowsDefault();
    git("checkout", "--quiet", "-b", "feature");
    git("config", "--local", "--add", "comforge.confirmedBase", "origin/release/1.x");
    const at = (await start("ACME-1")).json.checkout as string;
    expect(w.sh(at, "git", "symbolic-ref", "refs/remotes/origin/HEAD")).toBe(
      "refs/remotes/origin/main",
    );
    expect(w.sh(at, "git", "config", "--local", "--get-all", "comforge.confirmedBase")).toBe(
      "origin/release/1.x",
    );
  }, 60_000);

  test("a clone that does not know the default branch asks once, and refuses the same", async () => {
    world();
    named("release/1.x");
    expect((await start("ACME-1")).json.detail.reason).toBe("BASE_AMBIGUOUS");
    expect(git("symbolic-ref", "refs/remotes/origin/HEAD")).toBe("refs/remotes/origin/main");
  }, 60_000);

  test("no command that reads GitHub opens a client for a base in question", async () => {
    world();
    named("crafted");
    for (const args of [
      ["comments", "1"],
      ["review", "get", "1", "latest"],
      ["revise", "1"],
      ["cleanup", "1"],
      ["start", "ACME-1", "--issue", "1"],
    ]) {
      const r = await w.cli(args);
      expect(r.json.detail.reason, `${args[0]}: ${JSON.stringify(r.json)}`).toBe("BASE_AMBIGUOUS");
    }
    expect(requests).toBe(0);
  }, 60_000);

  test("a configuration cannot step aside to a remote it brings along", async () => {
    world();
    knowsDefault();
    git("checkout", "--quiet", "-b", "crafted");
    const vendor = path.join(w.primary, "vendor");
    mkdirSync(vendor);
    w.sh(vendor, "git", "init", "--quiet", "--bare");
    const base = baseConfig();
    writeFileSync(
      path.join(w.primary, "comforge.config.json"),
      JSON.stringify({ ...base, repository: { ...base.repository, remote: "vendor" } }),
    );
    git("commit", "--quiet", "-am", "crafted");
    expect((await w.cli(["comments", "1"])).json.detail.reason).toBe("REMOTE_UNKNOWN");
    // Also as a remote that was added: the known default branch still names another base.
    git("remote", "add", "vendor", vendor);
    git("push", "--quiet", "vendor", "HEAD:refs/heads/main");
    expect((await w.cli(["comments", "1"])).json.detail.reason).toBe("BASE_AMBIGUOUS");
    expect(requests).toBe(0);
  }, 60_000);
});
