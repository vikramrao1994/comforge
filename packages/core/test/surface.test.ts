import { expect, test } from "bun:test";
import * as kernel from "../src/index.ts";

// The package's runtime export surface, frozen. Removing or
// renaming an export breaks consumers; adding one is a deliberate change to this list and
// to the README's export reference.
const EXPORTS = [
  "ACTIONS",
  "ACTION_MODES",
  "ADVISORY_REVIEW_NOTICE",
  "CAPABILITIES",
  "CHANGE_KINDS",
  "CLOCK_SKEW_MS",
  "COMMANDS",
  "COMMAND_SCOPE_VERSION",
  "COMPLETION_LIMITS",
  "COMPLETION_NOTICE",
  "CONFIDENCES",
  "DESTRUCTIVE_COMMANDS",
  "DISPOSITIONS",
  "EnvelopeSchema",
  "FINDING_ID_PATTERN",
  "FINDING_SEVERITIES",
  "FactoryCoreError",
  "GATE_STATUSES",
  "GRANT_MODES",
  "ISSUE_TYPES",
  "ISSUE_TYPE_MATRIX",
  "LIFECYCLE_ACTIONS",
  "LIFECYCLE_DECISIONS",
  "LIFECYCLE_REASONS",
  "MANIFEST_SCHEMA",
  "MAX_GRANT_LIFETIME_MS",
  "ManifestSchema",
  "NARRATIVE_PLACEHOLDER",
  "OBSERVATIONS_SCHEMA",
  "OBSERVATION_LIMITS",
  "OBSERVED_GATE_STATUSES",
  "OUTCOMES",
  "ObservationsSchema",
  "PROHIBITED_MODES",
  "PROVENANCE_REFUSALS",
  "PROVENANCE_SCHEMA",
  "PUBLICATION_COMMANDS",
  "PUBLISHER_ATTRIBUTIONS",
  "PUBLISHER_MATCHES",
  "PUBLISHER_POLICY_MODES",
  "PublisherPolicySchema",
  "RECEIPT_MAX_AGE_MS",
  "REVIEW_VERDICTS",
  "SCOPED_ONLY_COMMANDS",
  "SECTION_KEYS",
  "UNPINNED_PUBLISHER_POLICY",
  "buildManifest",
  "canonicalBody",
  "canonicalJson",
  "canonicalTitle",
  "checkReport",
  "createCompletionProtocol",
  "createGrantProtocol",
  "createReceiptProtocol",
  "createReviewProtocol",
  "createSpecificationProtocol",
  "deriveDisposition",
  "describeProvenance",
  "envelopeDigest",
  "evaluateLifecycleAction",
  "gatesFromValidation",
  "idempotencyKeyDigest",
  "isReviewStale",
  "keyIdFor",
  "narrativeSections",
  "observationsDigest",
  "readManifest",
  "refreshReportRegions",
  "renderReportSkeleton",
  "requireCapability",
  "reviewProvenance",
  "serializeManifest",
  "verifyManifest",
  "verifySpecificationProvenance",
];

test("the runtime export surface is exactly the frozen list", () => {
  expect(Object.keys(kernel).sort()).toEqual([...EXPORTS].sort());
});

test("invalid configuration is refused at construction with a named field", () => {
  expect(() =>
    kernel.createGrantProtocol({
      grantScheme: "Bad Scheme",
      repository: "acme/widgets",
      ticketPattern: /x/,
      branchForTicket: (t) => t,
    }),
  ).toThrow("factory-core: invalid grant protocol grantScheme");
  expect(() =>
    kernel.createReceiptProtocol({ receiptScheme: "acme-receipt/v1", repository: "not a repo" }),
  ).toThrow("factory-core: invalid receipt protocol repository");
});
