import { z } from "zod";
export declare const SECURITY_POLICY_SCHEMA = "comforge-security-policy/v1";
export declare const DEFAULT_SECURITY_POLICY_PATH = "comforge.security.json";
export declare const DEFAULT_BASELINE_PATH = "comforge.security-baseline.json";
export declare const Action: z.ZodEnum<{
    deny: "deny";
    warn: "warn";
}>;
export type Action = z.infer<typeof Action>;
/** The policy files a `policy-change` rule watches by default. */
export declare const DEFAULT_POLICY_CHANGE_PATHS: string[];
export declare const DEFAULT_AGENT_SETTINGS: string[];
export declare const DEFAULT_MCP_CONFIGS: string[];
export declare const DEFAULT_WORKFLOWS: string[];
export declare const DEFAULT_INSTRUCTIONS: string[];
/**
 * Claude Code permission rules that grant a whole tool or an interpreter (`Bash(node:*)` runs any
 * program). Matched after whitespace is removed; a consumer may replace the list.
 */
export declare const DEFAULT_BROAD_PERMISSIONS: string[];
declare const ScannerConfig: z.ZodObject<{
    required: z.ZodDefault<z.ZodBoolean>;
    action: z.ZodDefault<z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>>;
    timeoutSeconds: z.ZodDefault<z.ZodNumber>;
    network: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
export type ScannerConfig = z.infer<typeof ScannerConfig>;
export declare const SCANNER_NAMES: readonly ["gitleaks", "zizmor", "osv-scanner"];
export type ScannerName = (typeof SCANNER_NAMES)[number];
export declare const SecurityRuleSchema: z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"protected-path">;
    paths: z.ZodArray<z.ZodString>;
    events: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        added: "added";
        deleted: "deleted";
        mode: "mode";
        modified: "modified";
        renamed: "renamed";
    }>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"agent-permissions">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    broad: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"mcp-servers">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"workflows">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    requiredSteps: z.ZodDefault<z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        pattern: z.ZodString;
    }, z.core.$strict>>>;
    unpinnedAllowed: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"package-manifest">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    protectedScripts: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"json-change">;
    paths: z.ZodArray<z.ZodString>;
    pointer: z.ZodString;
    forbid: z.ZodArray<z.ZodEnum<{
        added: "added";
        changed: "changed";
        removed: "removed";
    }>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"policy-change">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    kinds: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        architecture: "architecture";
        config: "config";
        hygiene: "hygiene";
        security: "security";
    }>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"instruction-signals">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    action: z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
        allow: "allow";
        deny: "deny";
        warn: "warn";
    }>>>;
    type: z.ZodLiteral<"secrets">;
    paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>], "type">;
export type SecurityRule = z.infer<typeof SecurityRuleSchema>;
export type SecurityRuleType = SecurityRule["type"];
export declare const SecurityPolicySchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-security-policy/v1">;
    description: z.ZodOptional<z.ZodString>;
    ignoreDirectories: z.ZodDefault<z.ZodArray<z.ZodString>>;
    limits: z.ZodDefault<z.ZodObject<{
        maxFileBytes: z.ZodDefault<z.ZodNumber>;
        maxFindings: z.ZodDefault<z.ZodNumber>;
        maxChangedFiles: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    selfProtection: z.ZodDefault<z.ZodEnum<{
        deny: "deny";
        warn: "warn";
    }>>;
    baseline: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        path: z.ZodDefault<z.ZodString>;
        blockExisting: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>>;
    trustedEndpoints: z.ZodDefault<z.ZodArray<z.ZodString>>;
    scanners: z.ZodDefault<z.ZodObject<{
        gitleaks: z.ZodOptional<z.ZodObject<{
            required: z.ZodDefault<z.ZodBoolean>;
            action: z.ZodDefault<z.ZodEnum<{
                deny: "deny";
                warn: "warn";
            }>>;
            timeoutSeconds: z.ZodDefault<z.ZodNumber>;
            network: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        zizmor: z.ZodOptional<z.ZodObject<{
            required: z.ZodDefault<z.ZodBoolean>;
            action: z.ZodDefault<z.ZodEnum<{
                deny: "deny";
                warn: "warn";
            }>>;
            timeoutSeconds: z.ZodDefault<z.ZodNumber>;
            network: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        "osv-scanner": z.ZodOptional<z.ZodObject<{
            required: z.ZodDefault<z.ZodBoolean>;
            action: z.ZodDefault<z.ZodEnum<{
                deny: "deny";
                warn: "warn";
            }>>;
            timeoutSeconds: z.ZodDefault<z.ZodNumber>;
            network: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    rules: z.ZodArray<z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"protected-path">;
        paths: z.ZodArray<z.ZodString>;
        events: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            added: "added";
            deleted: "deleted";
            mode: "mode";
            modified: "modified";
            renamed: "renamed";
        }>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"agent-permissions">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
        broad: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"mcp-servers">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"workflows">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
        requiredSteps: z.ZodDefault<z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            pattern: z.ZodString;
        }, z.core.$strict>>>;
        unpinnedAllowed: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"package-manifest">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
        protectedScripts: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"json-change">;
        paths: z.ZodArray<z.ZodString>;
        pointer: z.ZodString;
        forbid: z.ZodArray<z.ZodEnum<{
            added: "added";
            changed: "changed";
            removed: "removed";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"policy-change">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
        kinds: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            architecture: "architecture";
            config: "config";
            hygiene: "hygiene";
            security: "security";
        }>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"instruction-signals">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        action: z.ZodEnum<{
            deny: "deny";
            warn: "warn";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        codes: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodEnum<{
            allow: "allow";
            deny: "deny";
            warn: "warn";
        }>>>;
        type: z.ZodLiteral<"secrets">;
        paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
        exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>], "type">>;
}, z.core.$strict>;
export type SecurityPolicy = z.infer<typeof SecurityPolicySchema>;
export interface LoadedSecurityPolicy {
    readonly policy: SecurityPolicy;
    readonly identity: {
        readonly path: string;
        readonly digest: string;
    };
}
export declare function parseSecurityPolicy(text: string, path: string): LoadedSecurityPolicy;
export {};
