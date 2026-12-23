import { fail } from "../errors.js";
import { AUDIT_SCHEMAS, sha256Hex, } from "./contracts.js";
const MAX_SELECTED = 20;
/** Repository-derived text inside a specification: no marker, no mention, one paragraph. */
const quote = (text) => text
    // Escaped, not removed: removing one marker can leave another behind.
    .replace(/<(?=!)/g, "&lt;")
    .replace(/--+>/g, "--&gt;")
    .replace(/(^|[^\w`])@([A-Za-z0-9][\w-]*)/g, "$1`@$2`")
    .replace(/\s+/g, " ")
    .trim();
const location = (e) => e.path
    ? `\`${e.path}${e.startLine ? `:${e.startLine}${e.endLine && e.endLine !== e.startLine ? `-${e.endLine}` : ""}` : ""}\``
    : `check \`${e.adapterId}\``;
const TESTS = {
    documentation: "The documentation checks report no finding for the changed pages.",
    architecture: "The architecture and hygiene policies pass, unchanged.",
    validation: "The new or corrected test fails without the fix and passes with it.",
    security: "The security policy passes, unchanged; no secret value appears in the change.",
    "agent-readiness": "`comforge doctor` reports the capability as intended.",
    maintainability: "The existing tests pass before and after the change.",
    performance: "The measurement is taken again on the same terms and committed.",
};
export function draftRemediation(report, fingerprints) {
    const wanted = [...new Set(fingerprints)].sort();
    if (wanted.length === 0 || wanted.length > MAX_SELECTED)
        fail("usage", `select 1 to ${MAX_SELECTED} findings`);
    const chosen = wanted.map((f) => report.findings.find((x) => x.fingerprint === f) ??
        fail("not-found", "that finding is not in this report", { fingerprint: f }));
    const unverified = chosen.filter((f) => f.assurance === "unverified");
    if (unverified.length > 0)
        fail("policy-denied", "an unverified finding is not work yet: check it yourself, or audit again", { reason: "finding-unverified", fingerprints: unverified.map((f) => f.fingerprint) });
    const evidence = new Map(report.evidence.map((e) => [e.id, e]));
    const key = sha256Hex(`${report.repositoryKey}\n${wanted.join("\n")}`);
    const scopes = [...new Set(chosen.map((f) => f.scope))];
    const worst = ["critical", "high", "medium"].find((s) => chosen.some((f) => f.severity === s));
    const risk = scopes.includes("security") || worst === "critical" ? "high" : worst ? "medium" : "low";
    const title = chosen.length === 1
        ? quote(chosen[0].title).slice(0, 200)
        : `Repository health: ${chosen.length} findings in ${scopes.join(", ")}`;
    const lines = [
        "## Goal",
        "",
        `Fix ${chosen.length === 1 ? "one finding" : `${chosen.length} findings`} of a repository health audit of commit \`${report.commit}\`.`,
        "",
        "## Findings",
        "",
        ...chosen.flatMap((f, i) => [
            `### ${i + 1}. ${quote(f.title)}`,
            "",
            `- Severity: ${f.severity}; assurance: ${f.assurance}; scope: ${f.scope}; rule: \`${f.ruleId}\``,
            `- Finding: \`${f.fingerprint}\``,
            `- Evidence: ${f.evidenceIds
                .flatMap((id) => {
                const e = evidence.get(id);
                return e ? [location(e)] : [];
            })
                .join(", ")}`,
            `- Problem: ${quote(f.explanation)}`,
            `- Suggested change: ${quote(f.remediation)}`,
            "",
        ]),
        "## Acceptance criteria",
        "",
        ...chosen.map((f) => `- [ ] ${quote(f.title)}: ${f.assurance === "deterministic" ? "a comparable audit of the delivered commit no longer reports it" : "a reviewer confirms at the delivered commit that it no longer holds"}.`),
        "- [ ] The repository's validation passes at the delivered commit.",
        "",
        "## Required tests and evidence",
        "",
        ...scopes.map((s) => `- ${TESTS[s]}`),
        "",
        "## Risk",
        "",
        `${risk[0]?.toUpperCase()}${risk.slice(1)}. Change only what the findings name. Never relax a policy, a check or a test to make a finding disappear.`,
        "",
        "## Out of scope",
        "",
        "Findings that are not listed above.",
        "",
    ];
    return {
        schema: AUDIT_SCHEMAS.remediation,
        key,
        suggestedTicket: `HEALTH-${(Number.parseInt(key.slice(0, 12), 16) % 90_000_000) + 10_000_000}`,
        title,
        body: lines.join("\n"),
        risk,
        findings: wanted,
        commit: report.commit,
    };
}
