/**
 * Seeds an empty state directory with one delivered job, for the packaged proof (issue #208,
 * scripts/packaged-proof.ts): `bun engine/test/seedDelivered.ts <state directory> <owner/name>
 * <repository id> <issue> <pull request>`. A synthetic queue record that points at real files.
 */
import { createDispatchStore } from "@comforge/dispatch";

const [directory, repository, repositoryId, issue, pullRequest] = process.argv.slice(2);
if (!directory?.startsWith("/") || !pullRequest)
  throw new Error("usage: seedDelivered.ts <state directory> <owner/name> <repository id> <issue> <pull request>");
const store = createDispatchStore({ directory, clock: () => Date.now() });
const candidate = {
  source: "github-poll",
  repository,
  repositoryId: Number(repositoryId),
  kind: "initial",
  issue: Number(issue),
  ticket: `WIDGET-${issue}`,
  specDigest: "0".repeat(64),
};
const { job } = await store.record(candidate as never, { priority: 0, maxQueue: 10, deadlineHours: 24 });
await store.update(job.operationId, (j) => ({ ...j, state: "completed", reason: null, pullRequest: Number(pullRequest), agent: "claude-code" }));
