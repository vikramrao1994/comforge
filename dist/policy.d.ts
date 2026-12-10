import { z } from "zod";
import type { PolicyIdentity } from "./contracts.ts";
export declare const HYGIENE_POLICY_SCHEMA = "comforge-hygiene-policy/v1";
export declare const ARCHITECTURE_POLICY_SCHEMA = "comforge-architecture-policy/v1";
export declare const DEFAULT_POLICY_PATHS: {
    readonly hygiene: "comforge.hygiene.json";
    readonly architecture: "comforge.architecture.json";
};
/** Shared by both policies: how the working tree is enumerated and what counts as archived. */
export declare const FilesSchema: z.ZodDefault<z.ZodObject<{
    ignoreDirectories: z.ZodDefault<z.ZodArray<z.ZodString>>;
    archive: z.ZodDefault<z.ZodObject<{
        directoryNames: z.ZodDefault<z.ZodArray<z.ZodString>>;
        patterns: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
}, z.core.$strict>>;
export declare const TypeScriptAnalyzerSchema: z.ZodObject<{
    extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
    aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
        prefix: z.ZodString;
        target: z.ZodString;
    }, z.core.$strict>>>;
    tsconfig: z.ZodOptional<z.ZodString>;
    workspaces: z.ZodDefault<z.ZodBoolean>;
    rewriteJsExtensions: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
export declare const RustAnalyzerSchema: z.ZodObject<{
    workspace: z.ZodOptional<z.ZodString>;
    grammar: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const GoAnalyzerSchema: z.ZodObject<{
    profiles: z.ZodDefault<z.ZodArray<z.ZodObject<{
        goos: z.ZodString;
        goarch: z.ZodString;
        cgo: z.ZodDefault<z.ZodBoolean>;
        tags: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>>;
    goVersion: z.ZodOptional<z.ZodString>;
    goWork: z.ZodDefault<z.ZodEnum<{
        auto: "auto";
        off: "off";
    }>>;
    grammar: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const AnalyzersSchema: z.ZodDefault<z.ZodObject<{
    typescript: z.ZodOptional<z.ZodObject<{
        extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
        aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
            prefix: z.ZodString;
            target: z.ZodString;
        }, z.core.$strict>>>;
        tsconfig: z.ZodOptional<z.ZodString>;
        workspaces: z.ZodDefault<z.ZodBoolean>;
        rewriteJsExtensions: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>;
    rust: z.ZodOptional<z.ZodObject<{
        workspace: z.ZodOptional<z.ZodString>;
        grammar: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    go: z.ZodOptional<z.ZodObject<{
        profiles: z.ZodDefault<z.ZodArray<z.ZodObject<{
            goos: z.ZodString;
            goarch: z.ZodString;
            cgo: z.ZodDefault<z.ZodBoolean>;
            tags: z.ZodDefault<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>>;
        goVersion: z.ZodOptional<z.ZodString>;
        goWork: z.ZodDefault<z.ZodEnum<{
            auto: "auto";
            off: "off";
        }>>;
        grammar: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>>;
export declare const CoverageSchema: z.ZodDefault<z.ZodObject<{
    require: z.ZodOptional<z.ZodArray<z.ZodEnum<{
        go: "go";
        rust: "rust";
        typescript: "typescript";
    }>>>;
    parseFailures: z.ZodDefault<z.ZodEnum<{
        error: "error";
        ignore: "ignore";
        incomplete: "incomplete";
        warn: "warn";
    }>>;
    unresolved: z.ZodDefault<z.ZodEnum<{
        error: "error";
        ignore: "ignore";
        incomplete: "incomplete";
        warn: "warn";
    }>>;
    unsupported: z.ZodDefault<z.ZodEnum<{
        error: "error";
        ignore: "ignore";
        incomplete: "incomplete";
        warn: "warn";
    }>>;
    acknowledged: z.ZodDefault<z.ZodArray<z.ZodObject<{
        glob: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>>;
/**
 * Producers whose supplied graphs (`--graph`) may count as authoritative once they bind to the
 * working tree. A reviewed decision about the channel a graph arrives through — the producer
 * name is self-declared by the graph, so it identifies, it does not authenticate.
 */
export declare const GraphImportSchema: z.ZodDefault<z.ZodObject<{
    trustedProducers: z.ZodDefault<z.ZodArray<z.ZodObject<{
        producer: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>>;
export declare const HygieneRuleSchema: z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"path-exists">;
    set: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"protected-change">;
    set: z.ZodString;
    changes: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        D: "D";
        R: "R";
    }>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"reference-integrity">;
    sources: z.ZodArray<z.ZodString>;
    references: z.ZodObject<{
        prefixes: z.ZodArray<z.ZodString>;
        extensions: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
    ignoreRegions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        start: z.ZodString;
        end: z.ZodString;
    }, z.core.$strict>>>;
    targets: z.ZodDefault<z.ZodEnum<{
        "local-only": "local-only";
        repository: "repository";
    }>>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        target: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
    archive: z.ZodOptional<z.ZodObject<{
        manifests: z.ZodArray<z.ZodString>;
        roots: z.ZodArray<z.ZodString>;
        anchor: z.ZodUnion<readonly [z.ZodLiteral<"head">, z.ZodObject<{
            remote: z.ZodString;
            branch: z.ZodString;
        }, z.core.$strict>]>;
        limits: z.ZodOptional<z.ZodObject<{
            objectBytes: z.ZodOptional<z.ZodNumber>;
            batchBytes: z.ZodOptional<z.ZodNumber>;
            totalBytes: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"command-target">;
    manifest: z.ZodDefault<z.ZodString>;
    archive: z.ZodDefault<z.ZodBoolean>;
    targets: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"import-restriction">;
    from: z.ZodArray<z.ZodString>;
    archive: z.ZodDefault<z.ZodBoolean>;
    targets: z.ZodDefault<z.ZodArray<z.ZodString>>;
    specifier: z.ZodOptional<z.ZodObject<{
        regex: z.ZodString;
        flags: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"restricted-symbol-import">;
    files: z.ZodArray<z.ZodString>;
    names: z.ZodArray<z.ZodString>;
    exempt: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"version-pin-consistency">;
    subject: z.ZodString;
    sources: z.ZodArray<z.ZodObject<{
        files: z.ZodArray<z.ZodString>;
        regex: z.ZodString;
        flags: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>>;
    exact: z.ZodDefault<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"unreferenced-new-file">;
    files: z.ZodArray<z.ZodString>;
    haystack: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"large-file">;
    maxBytes: z.ZodNumber;
    exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
    allow: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"duplicate-content">;
    files: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"required-pattern">;
    files: z.ZodArray<z.ZodString>;
    regex: z.ZodString;
    flags: z.ZodDefault<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"metadata-block">;
    files: z.ZodArray<z.ZodString>;
    marker: z.ZodString;
    fields: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        required: z.ZodDefault<z.ZodBoolean>;
        allowed: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"frontmatter-field">;
    files: z.ZodArray<z.ZodString>;
    field: z.ZodString;
    disallow: z.ZodDefault<z.ZodArray<z.ZodString>>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"deleted-reference">;
    sources: z.ZodArray<z.ZodString>;
    exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
    extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
    comments: z.ZodDefault<z.ZodEnum<{
        c: "c";
        hash: "hash";
    }>>;
    aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
        prefix: z.ZodString;
        target: z.ZodString;
    }, z.core.$strict>>>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        target: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>], "type">;
export type HygieneRule = z.infer<typeof HygieneRuleSchema>;
export declare const HygienePolicySchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-hygiene-policy/v1">;
    files: z.ZodDefault<z.ZodObject<{
        ignoreDirectories: z.ZodDefault<z.ZodArray<z.ZodString>>;
        archive: z.ZodDefault<z.ZodObject<{
            directoryNames: z.ZodDefault<z.ZodArray<z.ZodString>>;
            patterns: z.ZodDefault<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    relevantPaths: z.ZodOptional<z.ZodArray<z.ZodString>>;
    localOnly: z.ZodDefault<z.ZodObject<{
        patterns: z.ZodDefault<z.ZodArray<z.ZodString>>;
        tracked: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    pathSets: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
        path: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        glob: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        regex: z.ZodString;
        flags: z.ZodDefault<z.ZodString>;
        reason: z.ZodString;
    }, z.core.$strict>]>>>>;
    analyzers: z.ZodDefault<z.ZodObject<{
        typescript: z.ZodOptional<z.ZodObject<{
            extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
            aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
                prefix: z.ZodString;
                target: z.ZodString;
            }, z.core.$strict>>>;
            tsconfig: z.ZodOptional<z.ZodString>;
            workspaces: z.ZodDefault<z.ZodBoolean>;
            rewriteJsExtensions: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        rust: z.ZodOptional<z.ZodObject<{
            workspace: z.ZodOptional<z.ZodString>;
            grammar: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        go: z.ZodOptional<z.ZodObject<{
            profiles: z.ZodDefault<z.ZodArray<z.ZodObject<{
                goos: z.ZodString;
                goarch: z.ZodString;
                cgo: z.ZodDefault<z.ZodBoolean>;
                tags: z.ZodDefault<z.ZodArray<z.ZodString>>;
            }, z.core.$strict>>>;
            goVersion: z.ZodOptional<z.ZodString>;
            goWork: z.ZodDefault<z.ZodEnum<{
                auto: "auto";
                off: "off";
            }>>;
            grammar: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    coverage: z.ZodDefault<z.ZodObject<{
        require: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            go: "go";
            rust: "rust";
            typescript: "typescript";
        }>>>;
        parseFailures: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        unresolved: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        unsupported: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        acknowledged: z.ZodDefault<z.ZodArray<z.ZodObject<{
            glob: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    graphImport: z.ZodDefault<z.ZodObject<{
        trustedProducers: z.ZodDefault<z.ZodArray<z.ZodObject<{
            producer: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    rules: z.ZodArray<z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"path-exists">;
        set: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"protected-change">;
        set: z.ZodString;
        changes: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            D: "D";
            R: "R";
        }>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"reference-integrity">;
        sources: z.ZodArray<z.ZodString>;
        references: z.ZodObject<{
            prefixes: z.ZodArray<z.ZodString>;
            extensions: z.ZodArray<z.ZodString>;
        }, z.core.$strict>;
        ignoreRegions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            start: z.ZodString;
            end: z.ZodString;
        }, z.core.$strict>>>;
        targets: z.ZodDefault<z.ZodEnum<{
            "local-only": "local-only";
            repository: "repository";
        }>>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            target: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
        archive: z.ZodOptional<z.ZodObject<{
            manifests: z.ZodArray<z.ZodString>;
            roots: z.ZodArray<z.ZodString>;
            anchor: z.ZodUnion<readonly [z.ZodLiteral<"head">, z.ZodObject<{
                remote: z.ZodString;
                branch: z.ZodString;
            }, z.core.$strict>]>;
            limits: z.ZodOptional<z.ZodObject<{
                objectBytes: z.ZodOptional<z.ZodNumber>;
                batchBytes: z.ZodOptional<z.ZodNumber>;
                totalBytes: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"command-target">;
        manifest: z.ZodDefault<z.ZodString>;
        archive: z.ZodDefault<z.ZodBoolean>;
        targets: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"import-restriction">;
        from: z.ZodArray<z.ZodString>;
        archive: z.ZodDefault<z.ZodBoolean>;
        targets: z.ZodDefault<z.ZodArray<z.ZodString>>;
        specifier: z.ZodOptional<z.ZodObject<{
            regex: z.ZodString;
            flags: z.ZodDefault<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"restricted-symbol-import">;
        files: z.ZodArray<z.ZodString>;
        names: z.ZodArray<z.ZodString>;
        exempt: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"version-pin-consistency">;
        subject: z.ZodString;
        sources: z.ZodArray<z.ZodObject<{
            files: z.ZodArray<z.ZodString>;
            regex: z.ZodString;
            flags: z.ZodDefault<z.ZodString>;
        }, z.core.$strict>>;
        exact: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"unreferenced-new-file">;
        files: z.ZodArray<z.ZodString>;
        haystack: z.ZodArray<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"large-file">;
        maxBytes: z.ZodNumber;
        exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
        allow: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"duplicate-content">;
        files: z.ZodArray<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"required-pattern">;
        files: z.ZodArray<z.ZodString>;
        regex: z.ZodString;
        flags: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"metadata-block">;
        files: z.ZodArray<z.ZodString>;
        marker: z.ZodString;
        fields: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            required: z.ZodDefault<z.ZodBoolean>;
            allowed: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"frontmatter-field">;
        files: z.ZodArray<z.ZodString>;
        field: z.ZodString;
        disallow: z.ZodDefault<z.ZodArray<z.ZodString>>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"deleted-reference">;
        sources: z.ZodArray<z.ZodString>;
        exclude: z.ZodDefault<z.ZodArray<z.ZodString>>;
        extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
        comments: z.ZodDefault<z.ZodEnum<{
            c: "c";
            hash: "hash";
        }>>;
        aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
            prefix: z.ZodString;
            target: z.ZodString;
        }, z.core.$strict>>>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            target: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>], "type">>;
    plan: z.ZodOptional<z.ZodObject<{
        targets: z.ZodArray<z.ZodString>;
        references: z.ZodArray<z.ZodString>;
        keep: z.ZodDefault<z.ZodArray<z.ZodObject<{
            set: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type HygienePolicy = z.infer<typeof HygienePolicySchema>;
export declare const ArchitectureRuleSchema: z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"manifest-integrity">;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"domain-dependencies">;
    ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        fromDomain: z.ZodString;
        toFile: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"cycles">;
    kinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
    relations: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        "dynamic-import": "dynamic-import";
        "extern-crate": "extern-crate";
        import: "import";
        "module-declaration": "module-declaration";
        "package-dependency": "package-dependency";
        path: "path";
        reexport: "reexport";
        require: "require";
        use: "use";
    }>>>;
    scope: z.ZodDefault<z.ZodEnum<{
        domains: "domains";
        sources: "sources";
    }>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"restricted-dependency">;
    from: z.ZodArray<z.ZodString>;
    to: z.ZodDefault<z.ZodArray<z.ZodString>>;
    packages: z.ZodDefault<z.ZodArray<z.ZodString>>;
    ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
    excludeArchivedTargets: z.ZodDefault<z.ZodBoolean>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        target: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"resource-ownership">;
    from: z.ZodArray<z.ZodString>;
    specifiers: z.ZodDefault<z.ZodArray<z.ZodString>>;
    files: z.ZodDefault<z.ZodArray<z.ZodString>>;
    owners: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
    unowned: z.ZodOptional<z.ZodString>;
    ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"literal-ownership">;
    from: z.ZodArray<z.ZodString>;
    owners: z.ZodArray<z.ZodObject<{
        owner: z.ZodString;
        label: z.ZodString;
        roots: z.ZodArray<z.ZodString>;
        api: z.ZodDefault<z.ZodArray<z.ZodString>>;
        reason: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"unmapped-directories">;
    watch: z.ZodArray<z.ZodString>;
    extensions: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"documentation-drift">;
    document: z.ZodString;
    domains: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"unmodeled-dependency">;
    watch: z.ZodArray<z.ZodString>;
    ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
    knownEdges: z.ZodDefault<z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"symbol-usage">;
    language: z.ZodEnum<{
        go: "go";
    }>;
    from: z.ZodArray<z.ZodString>;
    symbols: z.ZodArray<z.ZodObject<{
        package: z.ZodString;
        names: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    usages: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        call: "call";
        reference: "reference";
    }>>>;
    ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>>>;
    exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        package: z.ZodString;
        name: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    severity: z.ZodEnum<{
        error: "error";
        warning: "warning";
    }>;
    description: z.ZodOptional<z.ZodString>;
    remediation: z.ZodOptional<z.ZodString>;
    type: z.ZodLiteral<"typescript/bundler-ignore-local">;
    from: z.ZodArray<z.ZodString>;
    localPrefixes: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>], "type">;
export type ArchitectureRule = z.infer<typeof ArchitectureRuleSchema>;
export declare const DomainSchema: z.ZodObject<{
    id: z.ZodString;
    root: z.ZodString;
    description: z.ZodString;
    mayImport: z.ZodDefault<z.ZodArray<z.ZodString>>;
    language: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type Domain = z.infer<typeof DomainSchema>;
export declare const ArchitecturePolicySchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-architecture-policy/v1">;
    files: z.ZodDefault<z.ZodObject<{
        ignoreDirectories: z.ZodDefault<z.ZodArray<z.ZodString>>;
        archive: z.ZodDefault<z.ZodObject<{
            directoryNames: z.ZodDefault<z.ZodArray<z.ZodString>>;
            patterns: z.ZodDefault<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    relevantPaths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    sources: z.ZodDefault<z.ZodArray<z.ZodString>>;
    analyzers: z.ZodDefault<z.ZodObject<{
        typescript: z.ZodOptional<z.ZodObject<{
            extensions: z.ZodDefault<z.ZodArray<z.ZodString>>;
            aliases: z.ZodDefault<z.ZodArray<z.ZodObject<{
                prefix: z.ZodString;
                target: z.ZodString;
            }, z.core.$strict>>>;
            tsconfig: z.ZodOptional<z.ZodString>;
            workspaces: z.ZodDefault<z.ZodBoolean>;
            rewriteJsExtensions: z.ZodDefault<z.ZodBoolean>;
        }, z.core.$strict>>;
        rust: z.ZodOptional<z.ZodObject<{
            workspace: z.ZodOptional<z.ZodString>;
            grammar: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        go: z.ZodOptional<z.ZodObject<{
            profiles: z.ZodDefault<z.ZodArray<z.ZodObject<{
                goos: z.ZodString;
                goarch: z.ZodString;
                cgo: z.ZodDefault<z.ZodBoolean>;
                tags: z.ZodDefault<z.ZodArray<z.ZodString>>;
            }, z.core.$strict>>>;
            goVersion: z.ZodOptional<z.ZodString>;
            goWork: z.ZodDefault<z.ZodEnum<{
                auto: "auto";
                off: "off";
            }>>;
            grammar: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    coverage: z.ZodDefault<z.ZodObject<{
        require: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            go: "go";
            rust: "rust";
            typescript: "typescript";
        }>>>;
        parseFailures: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        unresolved: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        unsupported: z.ZodDefault<z.ZodEnum<{
            error: "error";
            ignore: "ignore";
            incomplete: "incomplete";
            warn: "warn";
        }>>;
        acknowledged: z.ZodDefault<z.ZodArray<z.ZodObject<{
            glob: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    graphImport: z.ZodDefault<z.ZodObject<{
        trustedProducers: z.ZodDefault<z.ZodArray<z.ZodObject<{
            producer: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    domains: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        root: z.ZodString;
        description: z.ZodString;
        mayImport: z.ZodDefault<z.ZodArray<z.ZodString>>;
        language: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    declaredRelationships: z.ZodDefault<z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        kind: z.ZodEnum<{
            api: "api";
            build: "build";
            ffi: "ffi";
            other: "other";
            service: "service";
        }>;
        reason: z.ZodString;
    }, z.core.$strict>>>;
    rules: z.ZodArray<z.ZodDiscriminatedUnion<readonly [z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"manifest-integrity">;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"domain-dependencies">;
        ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            fromDomain: z.ZodString;
            toFile: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"cycles">;
        kinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
        relations: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            "dynamic-import": "dynamic-import";
            "extern-crate": "extern-crate";
            import: "import";
            "module-declaration": "module-declaration";
            "package-dependency": "package-dependency";
            path: "path";
            reexport: "reexport";
            require: "require";
            use: "use";
        }>>>;
        scope: z.ZodDefault<z.ZodEnum<{
            domains: "domains";
            sources: "sources";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"restricted-dependency">;
        from: z.ZodArray<z.ZodString>;
        to: z.ZodDefault<z.ZodArray<z.ZodString>>;
        packages: z.ZodDefault<z.ZodArray<z.ZodString>>;
        ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
        excludeArchivedTargets: z.ZodDefault<z.ZodBoolean>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            target: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"resource-ownership">;
        from: z.ZodArray<z.ZodString>;
        specifiers: z.ZodDefault<z.ZodArray<z.ZodString>>;
        files: z.ZodDefault<z.ZodArray<z.ZodString>>;
        owners: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
        unowned: z.ZodOptional<z.ZodString>;
        ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"literal-ownership">;
        from: z.ZodArray<z.ZodString>;
        owners: z.ZodArray<z.ZodObject<{
            owner: z.ZodString;
            label: z.ZodString;
            roots: z.ZodArray<z.ZodString>;
            api: z.ZodDefault<z.ZodArray<z.ZodString>>;
            reason: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"unmapped-directories">;
        watch: z.ZodArray<z.ZodString>;
        extensions: z.ZodArray<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"documentation-drift">;
        document: z.ZodString;
        domains: z.ZodArray<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"unmodeled-dependency">;
        watch: z.ZodArray<z.ZodString>;
        ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
        knownEdges: z.ZodDefault<z.ZodArray<z.ZodObject<{
            from: z.ZodString;
            to: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"symbol-usage">;
        language: z.ZodEnum<{
            go: "go";
        }>;
        from: z.ZodArray<z.ZodString>;
        symbols: z.ZodArray<z.ZodObject<{
            package: z.ZodString;
            names: z.ZodArray<z.ZodString>;
        }, z.core.$strict>>;
        usages: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            call: "call";
            reference: "reference";
        }>>>;
        ignoreKinds: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>>>;
        exceptions: z.ZodDefault<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            package: z.ZodString;
            name: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        severity: z.ZodEnum<{
            error: "error";
            warning: "warning";
        }>;
        description: z.ZodOptional<z.ZodString>;
        remediation: z.ZodOptional<z.ZodString>;
        type: z.ZodLiteral<"typescript/bundler-ignore-local">;
        from: z.ZodArray<z.ZodString>;
        localPrefixes: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>], "type">>;
}, z.core.$strict>;
export type ArchitecturePolicy = z.infer<typeof ArchitecturePolicySchema>;
export declare class PolicyError extends Error {
    readonly issues: readonly string[];
    constructor(message: string, issues: readonly string[]);
}
export interface LoadedPolicy<P> {
    readonly policy: P;
    readonly identity: PolicyIdentity;
}
export declare function parseHygienePolicy(text: string, path: string): LoadedPolicy<HygienePolicy>;
export declare function parseArchitecturePolicy(text: string, path: string): LoadedPolicy<ArchitecturePolicy>;
