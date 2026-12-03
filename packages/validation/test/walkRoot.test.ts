import { afterAll, expect, test } from "bun:test";
import { fixture } from "./fixtures.ts";

// A glob rooted at the repository ("**/x") walks from "". That root was once refused as an
// unsafe relative path, so every such rule saw no files and passed.
const fx = fixture({ "a.md": "a\n", "docs/b.md": "b\n", "node_modules/c.md": "c\n" });
afterAll(() => fx.cleanup());

test("walking the root lists every file outside ignored directories", () => {
  const files = fx
    .repo()
    .walk([""], { ignoreDirectories: ["node_modules"], archiveDirectories: [] });
  expect(files).toEqual(["a.md", "docs/b.md"]);
});
