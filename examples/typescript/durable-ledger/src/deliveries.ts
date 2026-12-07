// The integration code: a write-ahead record around a side effect that must not happen twice
// (here, sending an invoice). Reuse it with any store that implements the `Ledger` contract.
// #region record
import type { Ledger, LedgerRecord } from "@comforge/ledger";

/** One record per operation id; `version` is the compare-and-swap counter the ledger owns. */
export interface Delivery extends LedgerRecord {
  state: "pending" | "sent";
  invoice: string;
}

export function validateDelivery(r: Delivery): void {
  if (r.state !== "pending" && r.state !== "sent") throw new Error(`unknown state ${r.state}`);
}
// #endregion record

/** What the remote side can tell you: whether the operation already happened there. */
export interface Remote {
  send(operationId: string, invoice: string): Promise<void>;
  wasSent(operationId: string): Promise<boolean>;
}

// #region deliver
/**
 * Sends `invoice` at most once per `operationId` across retries and restarts. Returns what this
 * call did. The ledger serializes the record; it does not lease the send: two workers running at
 * the same moment can both see `pending`, so run one sender per operation at a time, or give the
 * remote its own idempotency key (no ledger makes a side effect exactly-once).
 */
export async function deliver(
  ledger: Ledger<Delivery>,
  remote: Remote,
  operationId: string,
  invoice: string,
): Promise<"sent" | "reconciled" | "already-sent" | "lost-race"> {
  // 1. Record the intent BEFORE the side effect. `create` is exclusive: false = someone has it.
  const created = await ledger.create({ operationId, version: 1, state: "pending", invoice });
  const current = await ledger.get(operationId);
  if (!current) throw new Error(`ledger lost ${operationId}`);
  if (current.state === "sent") return "already-sent";

  // 2. A pending record we did not create is an interrupted attempt: ask the remote, never resend
  //    blindly. Only an attempt the remote never saw is sent again.
  const resumed = !created;
  if (!resumed || !(await remote.wasSent(operationId))) await remote.send(operationId, invoice);

  // 3. Settle it: replace version n with n + 1. False = another worker settled it first.
  const settled = await ledger.replace(operationId, current.version, {
    ...current,
    version: current.version + 1,
    state: "sent",
  });
  if (!settled) return "lost-race";
  return resumed ? "reconciled" : "sent";
}
// #endregion deliver
