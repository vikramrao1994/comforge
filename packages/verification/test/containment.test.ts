/**
 * What the system denies the engine, tried by a program that wants more. The same program runs uncontained
 * first: a denial means something only where the attempt would have worked.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { type Containment, containment } from "../src/containment.ts";
import { runEngine } from "../src/process.ts";
import { digest, limits, place } from "./fixtures.ts";

const how = containment();
const compiler = spawnSync("cc", ["--version"]).status === 0;

describe.skipIf(!compiler || how === "none")(`contained by ${how}`, () => {
  const dir = place();
  const program = path.join(dir, "hostile");
  const built = spawnSync("cc", ["-o", program, path.join(import.meta.dir, "hostile.c")]);
  const secret = path.join(dir, "secret");
  writeFileSync(secret, "a secret");

  const attempt = async (way: Containment) => {
    const server = createServer((s) => s.destroy());
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    process.env.CANARY = "1";
    try {
      const engine = { path: program, sha256: digest(readFileSync(program)) };
      const r = await runEngine(engine, `${secret} ${dir} ${port}\n`, limits(), undefined, way);
      return [r.stopped, ...r.stdout.trim().split("\n").slice(0, 7)];
    } finally {
      delete process.env.CANARY;
      await new Promise((done) => server.close(done));
    }
  };

  test("it reads no file, writes none, reaches no network, starts no program and sees no environment", async () => {
    expect(built.status).toBe(0);
    const free = await attempt("none");
    expect(free.slice(0, 5)).toEqual([null, "read=1", "write=1", "network=1", "environment=0"]);
    expect(free[5]).toBe("others=1");
    expect(free[7]).not.toBe("exec=0");
    spawnSync("rm", [path.join(dir, "written")]);
    expect(await attempt(how)).toEqual([
      null,
      "read=0",
      "write=0",
      "network=0",
      "environment=0",
      "others=0",
      "shared=0",
      "exec=0",
    ]);
    expect(existsSync(path.join(dir, "written"))).toBe(false);
  });
});

test.skipIf(how !== "none")("SKIPPED: this system offers no containment that works here", () => {});
