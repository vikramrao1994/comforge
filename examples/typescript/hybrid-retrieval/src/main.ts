// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Embeds a synthetic repository's sections within a budget, searches with the hybrid ranking,
// shows a budget refusal, and shows that a failing provider degrades to the exact lexical ranking.
// Offline: the embedder is a local stand-in. With a real provider, pass
// providerEmbedder({ url, apiKey: process.env.EMBEDDINGS_API_KEY }) from ./embedder.ts instead.
import { EmbedBudgetExceededError } from "@comforge/knowledge/semantic";
import { createSandbox, hashingEmbedder, unavailableEmbedder } from "./fixture.ts";
import { openHybrid } from "./knowledge.ts";

const repo = createSandbox();
const query = "how long are catalogue prices cached";
const top = (paths: { document: { path: string } }[]) => paths[0]?.document.path;
try {
  // #region embed
  const knowledge = await openHybrid(repo.root, hashingEmbedder());
  knowledge.rebuild();
  const plan = knowledge.embedPlan(); // no provider call: what is missing and what it would cost
  console.log(`plan: ${plan.missing} of ${plan.chunks} sections to embed`);
  const run = await knowledge.embed({ budgetUsd: 0.01 }); // refused before any call if over budget
  console.log(`embedded ${run.embedded} sections`);
  // #endregion embed

  // #region search
  const hybrid = await knowledge.searchHybrid({ query });
  console.log(`${knowledge.lastSearchMode()}: ${top(hybrid.results)}`);
  // #endregion search

  // #region budget
  repo.write("docs/notes/pricing-review.md", "# Pricing review\n\nPrices are reviewed weekly.\n");
  repo.commit("docs: pricing review");
  knowledge.refresh();
  try {
    await knowledge.embed({ budgetUsd: 0 });
  } catch (e) {
    if (!(e instanceof EmbedBudgetExceededError)) throw e;
    console.log(`over budget: ${e.plan.missing} section(s) not sent`);
  }
  knowledge.close();
  // #endregion budget

  // #region fallback
  const down = await openHybrid(repo.root, unavailableEmbedder());
  const fallback = await down.searchHybrid({ query });
  const lexical = down.search({ query });
  const same = JSON.stringify(fallback.results) === JSON.stringify(lexical.results);
  console.log(`provider down: ${down.lastSearchMode()}, identical to lexical search: ${same}`);
  down.close();
  // #endregion fallback
} finally {
  repo.dispose();
}
