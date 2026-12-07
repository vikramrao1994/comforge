// A SYNTHETIC, disposable repository for the example: a temporary checkout with a local bare
// origin, a committed comforge.config.json and two decision records. Nothing leaves the
// machine. In a real deployment the server points at checkouts you already operate.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export function createRepository() {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-mcp-"));
  const root = path.join(dir, "widgets");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "--bare", "-b", "main", "widgets.git");
  git(dir, "clone", "-q", "widgets.git", "widgets");
  git(root, "config", "user.email", "owner@example.invalid");
  git(root, "config", "user.name", "Example Owner");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "checkout", "-q", "-b", "main");
  const files: Record<string, string> = {
    "comforge.config.json": `${JSON.stringify({
      schema: "comforge-config/v1",
      repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
      validation: { commands: [{ name: "test", run: ["true"] }] },
    })}\n`,
    "docs/decisions/0001-retry-supplier-feed.md":
      "# 0001 Retry the supplier feed\n\nStatus: accepted\n\nThe supplier feed times out under load. Retry with exponential backoff, three attempts.\n",
    "docs/decisions/0002-cache-prices.md":
      "# 0002 Cache prices\n\nStatus: accepted\n\nPrices are cached for five minutes to protect the pricing service.\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs: decisions");
  git(root, "push", "-q", "origin", "main");
  return { root, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
