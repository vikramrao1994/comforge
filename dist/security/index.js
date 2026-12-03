/** The security engine's public API, re-exported by the package entry. */
export { BASELINE_SCHEMA, BaselineError, parseBaseline, proposeBaseline, } from "./baseline.js";
export { CATALOG, explain } from "./catalog.js";
export { findingId, renderSecurityReport, SECURITY_EXIT, SECURITY_REPORT_SCHEMA, securityExitStatus, } from "./contracts.js";
export { runSecurity, SecurityInputError } from "./engine.js";
export { DEFAULT_BASELINE_PATH, DEFAULT_BROAD_PERMISSIONS, DEFAULT_SECURITY_POLICY_PATH, parseSecurityPolicy, SCANNER_NAMES, SECURITY_POLICY_SCHEMA, SecurityPolicySchema, } from "./policy.js";
export { detectSecrets, redactText, SECRET_KINDS } from "./redact.js";
export { parseSarif, SarifError } from "./sarif.js";
export { ADAPTERS, defaultProcessRunner, resolveBinary, SCANNER_CONFIG_FILES, } from "./scanners.js";
