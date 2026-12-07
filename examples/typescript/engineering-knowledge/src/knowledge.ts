// The integration code: what you put in your own tool or agent host. The package reads Git and
// the committed Markdown; it writes only its own index (by default under `.comforge/knowledge/`
// in the worktree), which can be deleted and rebuilt at any time.
// #region open
import {
  assertCommittedEvidence,
  createKnowledgeService,
  DEFAULT_POLICY,
  type KnowledgeService,
  NotCommittedEvidenceError,
  type SearchOutput,
} from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

/** A lexical knowledge service over the worktree containing `dir`. No provider, no network. */
export async function openKnowledge(dir: string): Promise<KnowledgeService> {
  return createKnowledgeService({
    startDir: dir, // any directory inside the worktree
    sqlite: await runtimeSqlite(), // node:sqlite under Node, bun:sqlite under Bun
    policy: DEFAULT_POLICY, // docs/, README.md, AGENTS.md, CLAUDE.md
  });
}
// #endregion open

// #region cite
export interface Citation {
  path: string;
  heading: string;
  lines: string;
  snippet: string;
}

/** The best section of each hit, as something a person can open: path, heading and lines. */
export function citations(out: SearchOutput): Citation[] {
  return out.results.flatMap((hit) => {
    const section = hit.sections[0];
    if (!section) return [];
    const { start, end } = section.lines;
    return [
      {
        path: hit.document.path,
        heading: section.headingPath,
        lines: `L${start}-${end}`,
        snippet: section.snippet,
      },
    ];
  });
}

/** `{ path, commit }` when the top hit may be cited as evidence, else the refusal reason. */
export function evidence(out: SearchOutput): { path: string; commit: string } | string {
  const top = out.results[0];
  if (!top) return "no result";
  try {
    return assertCommittedEvidence(top.document, out.freshness);
  } catch (e) {
    // `working-tree-content` or `index-not-current`: found, but not evidence.
    if (e instanceof NotCommittedEvidenceError) return e.reason;
    throw e;
  }
}
// #endregion cite
