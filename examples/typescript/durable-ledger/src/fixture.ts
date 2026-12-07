// SYNTHETIC stand-ins for the example: a temporary directory and an in-memory "mail service"
// that can crash the caller right after it accepted a message. In a real project the remote is
// your provider's API (with its own idempotency or lookup), and none of this file is needed.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Remote } from "./deliveries.ts";

export function createWorkspace() {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-ledger-"));
  return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

export class Crash extends Error {}

export function createMailService() {
  const accepted: string[] = [];
  let crashAfterNextSend = false;
  const remote: Remote = {
    async send(operationId) {
      accepted.push(operationId);
      if (crashAfterNextSend) {
        crashAfterNextSend = false;
        throw new Crash("process died after the provider accepted the message");
      }
    },
    async wasSent(operationId) {
      return accepted.includes(operationId);
    },
  };
  return {
    remote,
    crashAfterNextSend: () => {
      crashAfterNextSend = true;
    },
    timesSent: (operationId: string) => accepted.filter((id) => id === operationId).length,
  };
}
