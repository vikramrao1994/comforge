import { z } from "zod";
/**
 * `comforge.audit.json` (optional): the indicators a repository chose for itself. Without it the
 * maintainability and performance checks have nothing to compare with and say `not-checked`; no
 * default threshold is ever presented as a rule of the repository. Read from the audited commit.
 */
export declare const AUDIT_CONFIG_FILE = "comforge.audit.json";
export declare const AuditConfigSchema: z.ZodObject<{
    $schema: z.ZodOptional<z.ZodString>;
    schema: z.ZodLiteral<"comforge-audit-config/v1">;
    documentation: z.ZodOptional<z.ZodObject<{
        exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    maintainability: z.ZodOptional<z.ZodObject<{
        maxFileLines: z.ZodOptional<z.ZodNumber>;
        duplicateMinBytes: z.ZodOptional<z.ZodNumber>;
        exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    performance: z.ZodOptional<z.ZodObject<{
        budgets: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            file: z.ZodString;
            pointer: z.ZodString;
            max: z.ZodNumber;
            unit: z.ZodDefault<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type AuditConfig = z.infer<typeof AuditConfigSchema>;
/** `*` within a segment, `**` across segments; a plain directory matches what is under it. */
export declare function globMatch(p: string, glob: string): boolean;
