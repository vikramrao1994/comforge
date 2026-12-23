import { z } from "zod";
import { AUDIT_SCHEMAS, safePath } from "./contracts.ts";

/**
 * `comforge.audit.json` (optional): the indicators a repository chose for itself. Without it the
 * maintainability and performance checks have nothing to compare with and say `not-checked`; no
 * default threshold is ever presented as a rule of the repository. Read from the audited commit.
 */
export const AUDIT_CONFIG_FILE = "comforge.audit.json";

const Glob = z.string().min(1).max(200);
const Id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "an id");

export const AuditConfigSchema = z
  .object({
    $schema: z.string().optional(),
    schema: z.literal(AUDIT_SCHEMAS.config),
    documentation: z
      .object({ exclude: z.array(Glob).max(50).default([]) })
      .strict()
      .optional(),
    maintainability: z
      .object({
        /** Source files longer than this many lines are listed. */
        maxFileLines: z.number().int().min(50).max(100_000).optional(),
        /** Identical source files of at least this many bytes are listed. */
        duplicateMinBytes: z.number().int().min(64).max(1_000_000).optional(),
        exclude: z.array(Glob).max(50).default([]),
      })
      .strict()
      .optional(),
    performance: z
      .object({
        /** A committed measurement (a JSON file and a pointer into it) and its budget. */
        budgets: z
          .array(
            z
              .object({
                id: Id,
                file: z.string().refine(safePath, "a repository-relative path"),
                pointer: z.string().regex(/^(?:\/[^/\n]{1,100}){1,12}$/, "a JSON pointer"),
                max: z.number().finite(),
                unit: z.string().max(20).default(""),
              })
              .strict(),
          )
          .min(1)
          .max(50),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AuditConfig = z.infer<typeof AuditConfigSchema>;

/** `*` within a segment, `**` across segments; a plain directory matches what is under it. */
export function globMatch(p: string, glob: string): boolean {
  const source = glob
    .replace(/\/$/, "")
    .split("/")
    .map((s) =>
      s === "**"
        ? "**"
        : s
            .split("*")
            .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join("[^/]*"),
    )
    .join("/")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\/?\*\*/g, "(?:/.*)?");
  return new RegExp(`^${source}(?:/.*)?$`).test(p);
}
