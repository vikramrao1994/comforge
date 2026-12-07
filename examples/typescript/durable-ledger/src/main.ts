// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Sends an invoice through a write-ahead ledger, crashes mid-way, restarts from disk,
// reconciles instead of sending twice, and shows two workers racing on the same version.
import { deliver } from "./deliveries.ts";
import { Crash, createMailService, createWorkspace } from "./fixture.ts";
import { openFileLedger, openSQLiteLedger, storePaths } from "./stores.ts";

const work = createWorkspace();
try {
  const paths = storePaths(work.root);
  for (const store of ["sqlite", "file"] as const) {
    const mail = createMailService();
    const open = () =>
      store === "sqlite"
        ? openSQLiteLedger(paths.sqlite)
        : { ledger: openFileLedger(paths.files), close: () => {} };
    console.log(`${store}:`);

    // #region crash
    // Attempt 1 records the intent, the provider accepts the message, then the process dies.
    mail.crashAfterNextSend();
    let session = open();
    try {
      await deliver(session.ledger, mail.remote, "invoice-1042", "INV-1042");
    } catch (e) {
      if (!(e instanceof Crash)) throw e;
      console.log(
        `  attempt 1: crashed, state ${(await session.ledger.get("invoice-1042"))?.state}`,
      );
    }
    session.close();

    // Attempt 2, after a restart: a fresh connection to the same durable store.
    session = open();
    console.log(
      `  attempt 2: ${await deliver(session.ledger, mail.remote, "invoice-1042", "INV-1042")}`,
    );
    console.log(
      `  attempt 3: ${await deliver(session.ledger, mail.remote, "invoice-1042", "INV-1042")}`,
    );
    // #endregion crash

    // #region race
    // Two workers read version 1 of the same record; exactly one replace from it wins.
    await session.ledger.create({
      operationId: "invoice-7",
      version: 1,
      state: "pending",
      invoice: "INV-7",
    });
    const v1 = await session.ledger.get("invoice-7");
    if (!v1) throw new Error("missing invoice-7");
    const next = { ...v1, version: 2, state: "sent" as const };
    const a = await session.ledger.replace("invoice-7", 1, next);
    const b = await session.ledger.replace("invoice-7", 1, next);
    console.log(`  race from version 1: ${a ? "won" : "lost"}, ${b ? "won" : "lost"}`);
    // #endregion race

    const final = await session.ledger.get("invoice-1042");
    console.log(
      `  invoice-1042: ${final?.state} at version ${final?.version}, sent ${mail.timesSent("invoice-1042")} time(s)`,
    );
    session.close();
  }
} finally {
  work.dispose();
}
