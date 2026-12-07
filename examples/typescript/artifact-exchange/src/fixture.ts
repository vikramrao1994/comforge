// A SYNTHETIC stand-in for a GitHub issue thread, kept in memory: no network, no token. In a real
// project `createGitHubThread` reads and writes the actual issue (see githubExchange in
// exchange.ts), and none of this file is needed.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Commenter, ThreadComment, ThreadReader } from "@comforge/artifacts";

export const FIXED_TIME = "2026-12-01T09:00:00.000Z";

export function createIssueThread(
  description: string,
  author: string,
): ThreadReader & Commenter & { posted: ThreadComment[] } {
  const posted: ThreadComment[] = [];
  return {
    posted,
    supportsAttachments: false, // native attachments need the GitHub CLI; not modelled here
    async description() {
      return { author: "owner", body: description };
    },
    async comments() {
      return posted;
    },
    async comment(_target, body) {
      const c = { id: posted.length + 1, author, body, createdAt: FIXED_TIME };
      posted.push(c);
      return { id: c.id };
    },
  };
}

/** A temporary directory for the local content-addressed store; removed by `dispose`. */
export function createStoreDir() {
  const root = mkdtempSync(path.join(tmpdir(), "comforge-artifacts-"));
  return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}
