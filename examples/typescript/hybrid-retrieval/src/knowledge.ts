// The integration code: a hybrid knowledge service over the worktree containing `dir`.
// #region open
import { createKnowledgeService, DEFAULT_POLICY, type KnowledgeService } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import type { Embedder } from "@comforge/knowledge/semantic";

export async function openHybrid(dir: string, embedder: Embedder): Promise<KnowledgeService> {
  return createKnowledgeService({
    startDir: dir,
    sqlite: await runtimeSqlite(),
    policy: DEFAULT_POLICY,
    embedder, // without one, every search is lexical and nothing is contacted
  });
}
// #endregion open
