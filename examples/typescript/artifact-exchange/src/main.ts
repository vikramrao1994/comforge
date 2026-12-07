// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// A design agent attaches a specification and a mockup to issue #42, a coding agent lists and
// reads them back verified, and bytes altered in storage after publication are refused.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { createLocalProvider } from "@comforge/artifacts";
import { exchangeFor } from "./exchange.ts";
import { createIssueThread, createStoreDir, FIXED_TIME } from "./fixture.ts";

const store = createStoreDir();
try {
  const thread = createIssueThread("Price table: specification and mockup attached.", "acme-bot");
  const exchange = exchangeFor(
    "acme/widgets",
    "acme-bot",
    thread,
    { local: createLocalProvider(path.join(store.root, "store")) },
    () => new Date(FIXED_TIME), // a fixed clock keeps the output reproducible
  );
  const issue = { kind: "issue", number: 42 } as const;

  // #region attach
  const spec = new TextEncoder().encode("# Price table\nShow supplier prices, every 5 minutes.\n");
  const mockup = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const files = [
    { filename: "spec.md", bytes: spec },
    { filename: "mockup.png", bytes: mockup },
  ];
  const plan = await exchange.attach({ target: issue, files, purpose: "input", execute: false });
  console.log(`plan: ${plan.action}, ${thread.posted.length} comments posted`);
  const published = await exchange.attach({
    target: issue,
    files,
    purpose: "input",
    execute: true,
  });
  if (published.action === "plan") throw new Error("expected a publication");
  for (const m of published.manifests)
    console.log(`published ${m.filename} ${m.bytes} bytes sha256 ${m.sha256.slice(0, 12)}`);
  // #endregion attach

  // #region read
  const listing = await exchange.list(issue); // metadata only: nothing is downloaded
  for (const a of listing.artifacts)
    console.log(`listed ${a.manifest.filename} trusted=${a.trusted} by ${a.author}`);
  const read = await exchange.get(issue, listing.artifacts[0]?.manifest.id ?? "");
  console.log(`read ${read.manifest.filename}: ${read.presentation}, ${read.bytes.length} bytes`);
  // #endregion read

  // Someone alters the stored mockup after publication (the fixture's local store).
  const png = published.manifests.find((m) => m.filename === "mockup.png");
  if (!png) throw new Error("mockup missing");
  // The local store keeps each object at objects/<first two hex digits>/<sha256>.
  const object = path.join(store.root, "store", "objects", png.sha256.slice(0, 2), png.sha256);
  writeFileSync(object, "tampered");

  // #region verify
  const check = await exchange.verify(issue, png.id);
  console.log(
    `verify mockup.png: verified=${check.verified}${check.code ? ` (${check.code})` : ""}`,
  );
  // #endregion verify
} finally {
  store.dispose();
}
