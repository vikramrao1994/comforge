/**
 * The comparison source register (data/compare.json): one dated, sourced record per tool and
 * dimension. "not-documented" means no documentation was found, never that a feature is absent.
 */
import { z } from "zod";

export const DIMENSIONS = [
  "context-retrieval",
  "repository-operations",
  "governance",
  "artifact-exchange",
  "operation-ledger",
  "agent-interfaces",
] as const;

export const DIMENSION_LABELS: Record<(typeof DIMENSIONS)[number], string> = {
  "context-retrieval": "Context retrieval",
  "repository-operations": "Repository operations",
  governance: "Permission controls",
  "artifact-exchange": "Artifact exchange",
  "operation-ledger": "Operation ledger",
  "agent-interfaces": "Agent interfaces",
};

export const STATUSES = ["native", "integration", "not-documented", "not-applicable"] as const;
export const STATUS_LABELS: Record<(typeof STATUSES)[number], string> = {
  native: "Native",
  integration: "Integration",
  "not-documented": "Not documented",
  "not-applicable": "Not applicable",
};

const url = z.string().regex(/^https:\/\/\S+$/, "an https URL");

export const dimensionRecordSchema = z
  .object({
    dimension: z.enum(DIMENSIONS),
    status: z.enum(STATUSES),
    scope: z.string().min(10),
    caveat: z.string().optional().default(""),
    source: url,
    sourceVersion: z.string().min(1),
  })
  .strict();

export const toolSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    category: z.string().min(1),
    license: z.string().min(1),
    homepage: url,
    repository: url,
    release: z.object({ version: z.string(), date: z.string(), source: url }).strict(),
    relationship: z.enum(["complementary", "partial-substitute", "comforge"]),
    relationshipNote: z.string().min(10),
    dimensions: z.array(dimensionRecordSchema),
  })
  .strict()
  .superRefine((tool, ctx) => {
    const seen = new Set(tool.dimensions.map((d) => d.dimension));
    for (const d of DIMENSIONS)
      if (!seen.has(d))
        ctx.addIssue({ code: "custom", message: `${tool.id}: missing dimension ${d}` });
    if (seen.size !== tool.dimensions.length)
      ctx.addIssue({ code: "custom", message: `${tool.id}: duplicate dimension` });
  });

export const compareRegisterSchema = z
  .object({
    accessed: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    method: z.string().min(10),
    tools: z.array(toolSchema).min(2),
    iaPatterns: z.array(z.string()).default([]),
  })
  .strict();

export type CompareRegister = z.infer<typeof compareRegisterSchema>;
export type CompareTool = z.infer<typeof toolSchema>;
