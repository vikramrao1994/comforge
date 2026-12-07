// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Indexes a synthetic repository's committed documents, finds the decision behind a question
// with section-level citations, then shows that uncommitted text is found but never citable.
import { AMENDMENT, createSandbox, DECISION, DOCUMENTS } from "./fixture.ts";
import { citations, evidence, openKnowledge } from "./knowledge.ts";

const repo = createSandbox(DOCUMENTS);
const knowledge = await openKnowledge(repo.root);
try {
  // #region search
  const built = knowledge.rebuild();
  const { documents } = knowledge.status().index;
  console.log(`indexed ${documents} documents (${built.freshness.status})`);

  const found = knowledge.search({ query: "retry budget backoff jitter" });
  for (const c of citations(found)) console.log(`  ${c.path} › ${c.heading} ${c.lines}`);
  const cited = evidence(found);
  console.log(`citable: ${typeof cited === "string" ? `no (${cited})` : cited.path}`);
  // #endregion search

  // #region freshness
  // An edit that is not committed yet: the next search refreshes and finds it…
  repo.write(DECISION, `${DOCUMENTS[DECISION]}${AMENDMENT}`);
  const draft = knowledge.search({ query: "circuit breaker" });
  const draftDoc = draft.results[0]?.document;
  console.log(`after an edit: ${draftDoc?.path} is ${draftDoc?.gitState}`);
  const refused = evidence(draft);
  console.log(`citable: ${typeof refused === "string" ? `no (${refused})` : refused.path}`);

  // …and once it is committed, the index vouches for the new HEAD.
  const head = repo.commit("docs: circuit breaker amendment");
  const after = evidence(knowledge.search({ query: "circuit breaker" }));
  if (typeof after === "string") throw new Error(`expected citable evidence, got ${after}`);
  console.log(`after the commit: citable ${after.path}, at HEAD: ${after.commit === head}`);
  // #endregion freshness
} finally {
  knowledge.close();
  repo.dispose();
}
