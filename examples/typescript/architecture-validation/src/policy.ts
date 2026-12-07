// The architecture rule, as data. Commit it as comforge.architecture.json (the CLI reads that
// file); this example writes it from here so the policy has one source. The package exports the
// parsed type (`ArchitecturePolicy`, every default filled in), not an input type, so the object
// is plain data and `parseArchitecturePolicy` validates it at run time.
// #region policy
/** ui may import api, api may import storage; nothing else crosses a boundary. */
export const policy = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"], tsconfig: "tsconfig.json" } },
  domains: [
    { id: "ui", root: "src/ui", description: "Rendering only.", mayImport: ["api"] },
    {
      id: "api",
      root: "src/api",
      description: "The only caller of storage.",
      mayImport: ["storage"],
    },
    { id: "storage", root: "src/storage", description: "Owns the database." },
  ],
  rules: [
    {
      id: "layers",
      type: "domain-dependencies",
      severity: "error",
      remediation: "Call storage through src/api.",
    },
  ],
};
// #endregion policy
