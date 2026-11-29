/**
 * A knowledge source: one repository's index or bundle behind the three reads a host serves.
 *
 * A host that serves several repositories holds one source per repository and routes a
 * request to exactly one of them. A source never names a host path: its status carries
 * counts, the freshness and the revision, not where the files live.
 */
import { z } from "zod";
import type { BundleReference, KnowledgeBundle } from "./bundle.ts";
import {
  FreshnessSchema,
  type GetOutput,
  type SearchOutput,
  StatusOutputSchema,
} from "./contracts.ts";
import type { KnowledgeService } from "./service.ts";

export const SourceStatusSchema = z.strictObject({
  kind: z.literal("status"),
  source: z
    .enum(["index", "bundle"])
    .describe("index: a local index that follows a checkout; bundle: one committed revision."),
  freshness: FreshnessSchema,
  policyDigest: z.string(),
  retrieval: z
    .enum(["lexical", "hybrid"])
    .describe("hybrid falls back to the lexical ranking whenever the semantic side cannot run."),
  documents: z.number().int(),
  sections: z.number().int(),
  checkout: z
    .strictObject({
      head: z.string().nullable(),
      branch: z.string().nullable(),
      detached: z.boolean(),
    })
    .optional(),
  index: StatusOutputSchema.shape.index.optional(),
  lastRun: StatusOutputSchema.shape.lastRun.optional(),
  bundle: z
    .strictObject({
      repository: z.string(),
      revision: z.string(),
      revisionDate: z.string().nullable(),
      logicalDigest: z.string(),
      history: z.string().nullable(),
      bytes: z.number().int(),
    })
    .optional(),
});
export type SourceStatus = z.infer<typeof SourceStatusSchema>;

export interface KnowledgeSource {
  search(input: unknown): Promise<SearchOutput>;
  get(input: unknown): Promise<GetOutput>;
  status(): Promise<SourceStatus>;
  close(): void;
}

/** A local index as a source. `hybrid` needs a service created with an embedder. */
export function serviceSource(
  service: KnowledgeService,
  options: { hybrid?: boolean } = {},
): KnowledgeSource {
  const hybrid = options.hybrid === true;
  return {
    search: async (input) =>
      hybrid ? service.searchHybrid(input as never) : service.search(input as never),
    get: async (input) => service.get(input as never),
    async status() {
      const s = service.status();
      return SourceStatusSchema.parse({
        kind: "status",
        source: "index",
        freshness: s.freshness,
        policyDigest: service.policyDigest,
        retrieval: hybrid ? "hybrid" : "lexical",
        documents: s.index.documents,
        sections: s.index.sections,
        checkout: {
          head: s.repository.head,
          branch: s.repository.branch,
          detached: s.repository.detached,
        },
        index: s.index,
        lastRun: s.lastRun,
      });
    },
    close: () => service.close(),
  };
}

/**
 * A verified bundle as a source. `reference` is asked on every call for the revision the
 * bundle should represent; without it every answer is a `snapshot` of the bundle's commit.
 * A bundle that failed verification answers nothing: every read throws its refusal.
 */
export function bundleSource(
  bundle: KnowledgeBundle,
  options: {
    reference?: () => BundleReference | Promise<BundleReference>;
    hybrid?: boolean;
  } = {},
): KnowledgeSource {
  const hybrid = options.hybrid === true;
  const reference = async (): Promise<BundleReference | undefined> => {
    if (!options.reference) return undefined;
    try {
      return await options.reference();
    } catch {
      // The host tried and could not tell: the answer is labelled `unknown`, never `snapshot`.
      return { referenceHead: null };
    }
  };
  return {
    async search(input) {
      const ref = await reference();
      return hybrid ? bundle.searchHybrid(input, ref) : bundle.search(input, ref);
    },
    get: async (input) => bundle.get(input, await reference()),
    async status() {
      const freshness = bundle.freshness(await reference());
      return SourceStatusSchema.parse({
        kind: "status",
        source: "bundle",
        freshness,
        policyDigest: bundle.policyDigest,
        retrieval: hybrid ? "hybrid" : "lexical",
        documents: bundle.documents,
        sections: bundle.sections,
        bundle: {
          repository: bundle.repository,
          revision: bundle.revision,
          revisionDate: bundle.revisionDate,
          logicalDigest: bundle.logicalDigest,
          history: bundle.history,
          bytes: bundle.bytes,
        },
      });
    },
    close: () => bundle.close(),
  };
}
