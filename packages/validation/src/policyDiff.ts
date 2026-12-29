/**
 * Policy change classification: what a candidate does to a repository's policy compared with the
 * trusted base, in the direction of enforcement.
 *
 * Both sides go through the real parsers, so defaults are applied and a missing default is not a
 * change. Rules and domains are matched by id and set-like lists are compared as sets, so a
 * reorder is equivalent. Each recognised field has a direction:
 *
 * - `relaxed`: less is enforced (a rule, domain, command or required check removed; an allowance,
 *   exception or exclusion added; an action or severity lowered, `deny` to `warn`, `error` to
 *   `warning`).
 * - `tightened`: more is enforced (the opposite).
 * - `unknown`: a change whose effect on enforcement cannot be proved from the schema (a command
 *   replaced, a root moved, coverage or analyzer settings changed). It is never treated as safe.
 *
 * The overall classification is conservative: any unknown change makes it `unknown`; relaxed and
 * tightened changes together make it `mixed`. A candidate that cannot be parsed throws
 * `PolicyError`: a malformed policy fails validation, it is never classified.
 */
import { createHash } from "node:crypto";
import { domainOf } from "./domains.ts";
import { staticPrefix } from "./engine.ts";
import { EDGE_KINDS } from "./graph.ts";
import { isWithin } from "./paths.ts";
import {
  type ArchitecturePolicy,
  type HygienePolicy,
  PolicyError,
  parseArchitecturePolicy,
  parseHygienePolicy,
} from "./policy.ts";
import { parseSecurityPolicy, type SecurityPolicy } from "./security/policy.ts";

export const POLICY_DIFF_SCHEMA = "comforge-policy-diff/v1";

export const POLICY_KINDS = ["architecture", "hygiene", "security", "config"] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

/** The default file of each kind. */
export const DEFAULT_POLICY_FILES: Readonly<Record<PolicyKind, string>> = {
  architecture: "comforge.architecture.json",
  hygiene: "comforge.hygiene.json",
  security: "comforge.security.json",
  config: "comforge.config.json",
};

export type ChangeEffect = "tightened" | "relaxed" | "equivalent" | "unknown";
export type PolicyClassification =
  | "unchanged"
  | "equivalent"
  | "tightened"
  | "relaxed"
  | "mixed"
  | "unknown";

export interface PolicyChange {
  /** RFC 6901 pointer into the policy, rules and domains addressed by id (`/rules/<id>/…`). */
  readonly pointer: string;
  readonly effect: Exclude<ChangeEffect, "equivalent">;
  /** Stable code, e.g. `rule-removed`, `import-widened`, `action-lowered`. */
  readonly code: string;
  readonly detail: string;
}

export interface PolicyDiff {
  readonly schema: typeof POLICY_DIFF_SCHEMA;
  readonly kind: PolicyKind;
  readonly path: string;
  readonly classification: PolicyClassification;
  /** sha256 of each side's bytes; null when the file is absent on that side. */
  readonly base: { readonly digest: string | null };
  readonly head: { readonly digest: string | null };
  /** Changes that affect enforcement, in a stable order; equivalent changes are not listed. */
  readonly changes: readonly PolicyChange[];
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Canonical JSON: sorted keys, so key order never reads as a change. */
function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const same = (a: unknown, b: unknown) => canon(a) === canon(b);
const esc = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const label = (v: unknown) => (typeof v === "string" ? v : canon(v));

class Collector {
  readonly changes: PolicyChange[] = [];
  add(pointer: string, effect: PolicyChange["effect"], code: string, detail: string) {
    this.changes.push({ pointer, effect, code, detail });
  }
  /** A set-like list: what an added item and a removed item each do to enforcement. */
  set(
    pointer: string,
    before: unknown,
    after: unknown,
    onAdd: PolicyChange["effect"],
    onRemove: PolicyChange["effect"],
    noun: string,
  ) {
    const b = new Map(list(before).map((x) => [canon(x), x]));
    const a = new Map(list(after).map((x) => [canon(x), x]));
    for (const [k, x] of a)
      if (!b.has(k)) this.add(pointer, onAdd, `${noun}-added`, `adds ${noun} ${label(x)}`);
    for (const [k, x] of b)
      if (!a.has(k)) this.add(pointer, onRemove, `${noun}-removed`, `removes ${noun} ${label(x)}`);
  }
  /** Any other change to a value whose effect is not modelled. */
  opaque(pointer: string, before: unknown, after: unknown, what: string) {
    if (!same(before, after))
      this.add(
        pointer,
        "unknown",
        "unmodelled-change",
        `${what} changed; its effect is not proved`,
      );
  }
}

const RANK: Record<string, number> = { allow: 0, warn: 1, warning: 1, deny: 2, error: 2 };

function actionChange(
  c: Collector,
  pointer: string,
  before: unknown,
  after: unknown,
  what: string,
) {
  if (before === after) return;
  const b = RANK[String(before)];
  const a = RANK[String(after)];
  if (b === undefined || a === undefined) return c.opaque(pointer, before, after, what);
  c.add(
    pointer,
    a < b ? "relaxed" : "tightened",
    a < b ? "action-lowered" : "action-raised",
    `${what} ${String(before)} → ${String(after)}`,
  );
}

/**
 * Rule fields by direction. A list in `MORE_IS_STRICTER` covers or requires more when it grows;
 * a list in `MORE_IS_LOOSER` allows or excludes more. Text fields only explain.
 */
const MORE_IS_STRICTER = new Set([
  "paths",
  "from",
  "to",
  "packages",
  "files",
  "sources",
  "haystack",
  "watch",
  "protectedScripts",
  "broad",
  "forbid",
  "events",
  "symbols",
  "extensions",
  "specifiers",
  "usages",
  "domains",
  "disallow",
  "relations",
]);
const MORE_IS_LOOSER = new Set([
  "exceptions",
  "knownEdges",
  "allow",
  "exclude",
  "ignoreKinds",
  "unpinnedAllowed",
  "owners",
]);
const EXPLANATORY = new Set(["description", "remediation", "reason", "summary"]);

function compareRule(
  c: Collector,
  pointer: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  if (before.type !== after.type) {
    c.add(
      pointer,
      "unknown",
      "rule-replaced",
      `rule type ${label(before.type)} → ${label(after.type)}`,
    );
    return;
  }
  for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    // An owner's roots are kept from everyone else and its own file is let off: more or fewer owners is
    // looser for some literals and stricter for others.
    if (key === "owners" && before.type === "literal-ownership") {
      c.opaque(`${pointer}/${key}`, before[key], after[key], key);
      continue;
    }
    const p = `${pointer}/${esc(key)}`;
    const b = before[key];
    const a = after[key];
    if (same(b, a) || key === "id" || key === "type" || EXPLANATORY.has(key)) continue;
    if (key === "action" || key === "severity") actionChange(c, p, b, a, key);
    else if (key === "codes") {
      const fallbackB = before.action;
      const fallbackA = after.action;
      const bc = isRecord(b) ? b : {};
      const ac = isRecord(a) ? a : {};
      for (const code of [...new Set([...Object.keys(bc), ...Object.keys(ac)])].sort())
        actionChange(
          c,
          `${p}/${esc(code)}`,
          bc[code] ?? fallbackB,
          ac[code] ?? fallbackA,
          `code ${code}`,
        );
    } else if (key === "requiredSteps") {
      const byName = (v: unknown) =>
        new Map(
          list(v)
            .filter(isRecord)
            .map((s) => [String(s.name), s]),
        );
      const bs = byName(b);
      const as = byName(a);
      for (const [name, s] of as)
        if (!bs.has(name)) c.add(p, "tightened", "required-step-added", `requires check ${name}`);
        else if (!same(bs.get(name), s))
          c.add(p, "unknown", "required-step-changed", `check ${name} matches another step now`);
      for (const name of bs.keys())
        if (!as.has(name))
          c.add(p, "relaxed", "required-step-removed", `no longer requires check ${name}`);
    } else if (key === "maxBytes" && typeof b === "number" && typeof a === "number")
      c.add(
        p,
        a > b ? "relaxed" : "tightened",
        a > b ? "limit-raised" : "limit-lowered",
        `maxBytes ${b} → ${a}`,
      );
    else if (MORE_IS_STRICTER.has(key) && (Array.isArray(b) || Array.isArray(a)))
      c.set(p, b, a, "tightened", "relaxed", key === "paths" || key === "from" ? "scope" : key);
    else if (MORE_IS_LOOSER.has(key) && (Array.isArray(b) || Array.isArray(a)))
      c.set(p, b, a, "relaxed", "tightened", key === "ignoreKinds" ? "ignored-kind" : key);
    else c.opaque(p, b, a, key);
  }
}

function compareRules(c: Collector, before: unknown, after: unknown) {
  const byId = (v: unknown) =>
    new Map(
      list(v)
        .filter(isRecord)
        .map((r) => [String(r.id), r] as const),
    );
  const b = byId(before);
  const a = byId(after);
  for (const [id, rule] of a) {
    const p = `/rules/${esc(id)}`;
    const was = b.get(id);
    if (!was) c.add(p, "tightened", "rule-added", `adds ${label(rule.type)} rule ${id}`);
    else compareRule(c, p, was, rule);
  }
  for (const [id, rule] of b)
    if (!a.has(id))
      c.add(
        `/rules/${esc(id)}`,
        "relaxed",
        "rule-removed",
        `removes ${label(rule.type)} rule ${id}`,
      );
}

/** Whether two domains have one id or one root: which of them counts then depends on their order. */
const ambiguous = (domains: ArchitecturePolicy["domains"]) =>
  new Set(domains.map((d) => d.id)).size < domains.length ||
  new Set(domains.map((d) => d.root)).size < domains.length;

/**
 * What domains that are added let through, by the id of the domain that does it. A file belongs to the
 * domain with the longest root above it, so a new domain inside another takes files out of it, with
 * their limits; and a name that a `mayImport` or an exception already had starts to mean something. So
 * every folder that is a root before or after is asked what it may import of every other, before and
 * after. Files without a domain are limited only where an `unmodeled-dependency` rule watches them.
 */
function liftedByAdded(b: ArchitecturePolicy, a: ArchitecturePolicy): Map<string, string> {
  const out = new Map<string, string>();
  const had = new Set(b.domains.map((d) => d.id));
  const added = a.domains.filter((d) => !had.has(d.id));
  if (added.length === 0) return out;
  // Which kinds of import fail, not only which imports: a rule that ignores a kind, that only warns or that
  // is not there bans nothing of it.
  const kindsOf = (rules: ArchitecturePolicy["rules"], type: string): ReadonlySet<string> =>
    new Set(
      rules.flatMap((r) =>
        r.type === type && r.severity === "error" && "ignoreKinds" in r
          ? EDGE_KINDS.filter((k) => !(r.ignoreKinds as readonly string[]).includes(k))
          : [],
      ),
    );
  const judged = {
    before: kindsOf(b.rules, "domain-dependencies"),
    after: kindsOf(a.rules, "domain-dependencies"),
  };
  const watching = (root: string) =>
    kindsOf(
      b.rules.filter(
        (r) =>
          r.type === "unmodeled-dependency" &&
          r.watch.map(staticPrefix).some((w) => w === "" || isWithin(root, w) || isWithin(w, root)),
      ),
      "unmodeled-dependency",
    );
  const roots = [...new Set([...b.domains, ...a.domains].map((d) => d.root))].map((root) => ({
    root,
    before: domainOf(root, b.domains),
    after: domainOf(root, a.domains),
    watched: watching(root),
  }));
  type Root = (typeof roots)[number];
  const none: ReadonlySet<string> = new Set();
  const banned = (x: Root, y: Root, when: "before" | "after"): ReadonlySet<string> => {
    const [from, to] = [x[when], y[when]];
    if (!to || from?.id === to.id) return none;
    if (!from) return x.watched;
    return from.mayImport.includes(to.id) ? none : judged[when];
  };
  const lifts = (x: Root, y: Root) => {
    const after = banned(x, y, "after");
    return [...banned(x, y, "before")].some((k) => !after.has(k));
  };
  for (const x of roots)
    for (const y of roots) {
      const by = [x.after, y.after].find((d) => d && !had.has(d.id));
      if (by && !out.has(by.id) && lifts(x, y))
        out.set(by.id, `lets ${x.root} import ${y.root}, which it might not before`);
    }
  const excepted = new Set(
    [...b.rules, ...a.rules].flatMap((r) =>
      r.type === "domain-dependencies" ? r.exceptions.map((e) => e.fromDomain) : [],
    ),
  );
  // Files that no domain had and no rule watched were not banned from anything: nothing is excepted.
  for (const d of added)
    if (
      !out.has(d.id) &&
      excepted.has(d.id) &&
      (domainOf(d.root, b.domains) || watching(d.root).size > 0)
    )
      out.set(d.id, `makes an exception count that names ${d.id}`);
  return out;
}

function compareArchitecture(c: Collector, b: ArchitecturePolicy, a: ArchitecturePolicy) {
  const domains = (p: ArchitecturePolicy) => new Map(p.domains.map((d) => [d.id, d]));
  const bd = domains(b);
  const ad = domains(a);
  if (
    (ambiguous(b.domains) || ambiguous(a.domains)) &&
    JSON.stringify(b.domains) !== JSON.stringify(a.domains)
  )
    c.add(
      "/domains",
      "unknown",
      "domains-ambiguous",
      "two domains have one id or one root, so which limits count depends on their order",
    );
  const lifted = liftedByAdded(b, a);
  for (const [id, d] of ad) {
    const p = `/domains/${esc(id)}`;
    const was = bd.get(id);
    if (!was) {
      c.add(p, "tightened", "domain-added", `adds domain ${id} (${d.root})`);
      const lets = lifted.get(id);
      if (lets) c.add(p, "relaxed", "domain-lifts-ban", `domain ${id} (${d.root}) ${lets}`);
      continue;
    }
    c.set(`${p}/mayImport`, was.mayImport, d.mayImport, "relaxed", "tightened", "import");
    if (was.root !== d.root)
      c.add(`${p}/root`, "unknown", "root-moved", `${id} root ${was.root} → ${d.root}`);
    c.opaque(`${p}/language`, was.language, d.language, `${id} language`);
  }
  for (const [id, d] of bd)
    if (!ad.has(id))
      c.add(
        `/domains/${esc(id)}`,
        "relaxed",
        "domain-removed",
        `removes domain ${id} (${d.root}); its files are no longer checked`,
      );
  for (const key of [
    "files",
    "relevantPaths",
    "sources",
    "analyzers",
    "coverage",
    "graphImport",
    "declaredRelationships",
  ] as const)
    c.opaque(`/${key}`, b[key], a[key], key);
  compareRules(c, b.rules, a.rules);
}

function compareHygiene(c: Collector, b: HygienePolicy, a: HygienePolicy) {
  c.set(
    "/localOnly/patterns",
    b.localOnly.patterns,
    a.localOnly.patterns,
    "relaxed",
    "tightened",
    "local-only",
  );
  c.set(
    "/localOnly/tracked",
    b.localOnly.tracked,
    a.localOnly.tracked,
    "relaxed",
    "tightened",
    "local-only",
  );
  // `plan` is a read-only inventory: it never decides a check.
  for (const key of [
    "files",
    "relevantPaths",
    "pathSets",
    "analyzers",
    "coverage",
    "graphImport",
  ] as const)
    c.opaque(`/${key}`, b[key], a[key], key);
  compareRules(c, b.rules, a.rules);
}

function compareSecurity(c: Collector, b: SecurityPolicy, a: SecurityPolicy) {
  actionChange(c, "/selfProtection", b.selfProtection, a.selfProtection, "selfProtection");
  if (b.baseline === null || a.baseline === null) {
    if (b.baseline === null && a.baseline !== null)
      c.add("/baseline", "relaxed", "baseline-enabled", "enables a baseline of accepted findings");
    else if (b.baseline !== null && a.baseline === null)
      c.add(
        "/baseline",
        "tightened",
        "baseline-disabled",
        "disables the baseline of accepted findings",
      );
  } else {
    if (b.baseline.blockExisting !== a.baseline.blockExisting)
      c.add(
        "/baseline/blockExisting",
        a.baseline.blockExisting ? "tightened" : "relaxed",
        a.baseline.blockExisting ? "existing-findings-block" : "existing-findings-allowed",
        `blockExisting ${b.baseline.blockExisting} → ${a.baseline.blockExisting}`,
      );
    if (b.baseline.path !== a.baseline.path)
      c.add(
        "/baseline/path",
        "unknown",
        "baseline-moved",
        `baseline ${b.baseline.path} → ${a.baseline.path}`,
      );
  }
  c.set(
    "/trustedEndpoints",
    b.trustedEndpoints,
    a.trustedEndpoints,
    "relaxed",
    "tightened",
    "trusted-endpoint",
  );
  c.set(
    "/ignoreDirectories",
    b.ignoreDirectories,
    a.ignoreDirectories,
    "relaxed",
    "tightened",
    "ignored-directory",
  );
  c.opaque("/limits", b.limits, a.limits, "limits");
  const scanners = [...new Set([...Object.keys(b.scanners), ...Object.keys(a.scanners)])].sort();
  for (const name of scanners) {
    const p = `/scanners/${esc(name)}`;
    const bs = (b.scanners as Record<string, Record<string, unknown> | undefined>)[name];
    const as = (a.scanners as Record<string, Record<string, unknown> | undefined>)[name];
    if (!bs && as) c.add(p, "tightened", "scanner-added", `runs scanner ${name}`);
    else if (bs && !as) c.add(p, "relaxed", "scanner-removed", `no longer runs scanner ${name}`);
    else if (bs && as) {
      if (bs.required !== as.required)
        c.add(
          `${p}/required`,
          as.required ? "tightened" : "relaxed",
          as.required ? "scanner-required" : "scanner-optional",
          `${name} required ${String(bs.required)} → ${String(as.required)}`,
        );
      actionChange(c, `${p}/action`, bs.action, as.action, `${name} action`);
      c.opaque(`${p}/network`, bs.network, as.network, `${name} network`);
      c.opaque(`${p}/timeoutSeconds`, bs.timeoutSeconds, as.timeoutSeconds, `${name} timeout`);
    }
  }
  compareRules(c, b.rules, a.rules);
}

/**
 * comforge.config.json, read structurally (its schema belongs to @comforge/cli). Only the parts
 * that decide enforcement are classified; a candidate cannot publish a change to any trusted
 * section anyway (`untrusted-config-change`), so this is the reviewer's view of an owner change.
 */
function compareConfig(c: Collector, b: Record<string, unknown>, a: Record<string, unknown>) {
  const at = (o: Record<string, unknown>, ...keys: string[]): unknown =>
    keys.reduce<unknown>((v, k) => (isRecord(v) ? v[k] : undefined), o);
  for (const key of ["owner", "name", "baseBranch", "remote"])
    if (!same(at(b, "repository", key), at(a, "repository", key)))
      c.add(
        `/repository/${key}`,
        "unknown",
        "trust-root-changed",
        `repository.${key} ${label(at(b, "repository", key))} → ${label(at(a, "repository", key))}`,
      );
  const commands = (o: Record<string, unknown>) =>
    new Map(
      list(at(o, "validation", "commands"))
        .filter(isRecord)
        .map((x) => [String(x.name), x.run]),
    );
  const bc = commands(b);
  const ac = commands(a);
  for (const [name, run] of ac)
    if (!bc.has(name))
      c.add(
        "/validation/commands",
        "tightened",
        "validation-added",
        `adds validation command ${name}`,
      );
    else if (!same(bc.get(name), run))
      c.add(
        "/validation/commands",
        "unknown",
        "validation-changed",
        `validation command ${name} runs something else`,
      );
  for (const name of bc.keys())
    if (!ac.has(name))
      c.add(
        "/validation/commands",
        "relaxed",
        "validation-removed",
        `removes validation command ${name}`,
      );
  c.opaque(
    "/validation/timeoutSeconds",
    at(b, "validation", "timeoutSeconds"),
    at(a, "validation", "timeoutSeconds"),
    "validation timeout",
  );
  const bs = at(b, "verification", "security");
  const as = at(a, "verification", "security");
  if ((bs ?? null) === null && (as ?? null) !== null)
    c.add(
      "/verification/security",
      "tightened",
      "security-gate-enabled",
      "verify runs the security check",
    );
  else if ((bs ?? null) !== null && (as ?? null) === null)
    c.add(
      "/verification/security",
      "relaxed",
      "security-gate-disabled",
      "verify no longer runs the security check",
    );
  else c.opaque("/verification/security", bs, as, "verification.security");
  const ba = at(b, "security", "authorization");
  const aa = at(a, "security", "authorization");
  const mode = (v: unknown) => (isRecord(v) ? String(v.mode) : "none");
  // none refuses every write; owner-grant needs a signed grant per write; operator trusts the runner.
  const strictness: Record<string, number> = { none: 2, "owner-grant": 1, operator: 0 };
  if (mode(ba) !== mode(aa)) {
    const b0 = strictness[mode(ba)];
    const a0 = strictness[mode(aa)];
    if (b0 === undefined || a0 === undefined)
      c.add(
        "/security/authorization",
        "unknown",
        "authorization-changed",
        `authorization ${mode(ba)} → ${mode(aa)}`,
      );
    else
      c.add(
        "/security/authorization",
        a0 < b0 ? "relaxed" : "tightened",
        a0 < b0 ? "authorization-widened" : "authorization-narrowed",
        `authorization ${mode(ba)} → ${mode(aa)}`,
      );
  } else if (isRecord(ba) && isRecord(aa)) {
    c.set(
      "/security/authorization/trustedKeys",
      ba.trustedKeys,
      aa.trustedKeys,
      "relaxed",
      "tightened",
      "trusted-key",
    );
    c.set(
      "/security/authorization/revokedGrants",
      ba.revokedGrants,
      aa.revokedGrants,
      "tightened",
      "relaxed",
      "revoked-grant",
    );
    c.opaque("/security/authorization/grantScheme", ba.grantScheme, aa.grantScheme, "grantScheme");
  }
  c.set(
    "/security/capabilities",
    at(b, "security", "capabilities"),
    at(a, "security", "capabilities"),
    "relaxed",
    "tightened",
    "capability",
  );
  const rest = (o: Record<string, unknown>) => {
    const s = isRecord(o.security) ? { ...o.security } : {};
    delete s.authorization;
    delete s.capabilities;
    return s;
  };
  c.opaque("/security", rest(b), rest(a), "another security setting");
  const req = (o: Record<string, unknown>) => at(o, "specification", "required");
  if (req(b) === true && req(a) !== true)
    c.add(
      "/specification/required",
      "relaxed",
      "specification-optional",
      "work no longer needs a published specification",
    );
  else if (req(b) !== true && req(a) === true)
    c.add(
      "/specification/required",
      "tightened",
      "specification-required",
      "work needs a published specification",
    );
  const spec = (o: Record<string, unknown>) => {
    const s = isRecord(o.specification) ? { ...o.specification } : {};
    delete s.required;
    return s;
  };
  c.opaque("/specification", spec(b), spec(a), "another specification setting");
  compareTdd(c, at(b, "workflow", "tdd"), at(a, "workflow", "tdd"));
  const workflowRest = (o: Record<string, unknown>) => {
    const w = isRecord(o.workflow) ? { ...o.workflow } : {};
    delete w.tdd;
    return w;
  };
  c.opaque("/workflow", workflowRest(b), workflowRest(a), "another workflow setting");
  // Every other section (checkout provisioning runs commands, completion, context, evidence…):
  // its effect is not modelled, so any change is unknown rather than silently equivalent.
  const MODELLED = new Set([
    "schema",
    "repository",
    "validation",
    "verification",
    "security",
    "specification",
    "workflow",
  ]);
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)]))
    if (!MODELLED.has(key)) c.opaque(`/${key}`, b[key], a[key], key);
  const otherVerification = (o: Record<string, unknown>) => {
    const v = isRecord(o.verification) ? { ...o.verification } : {};
    delete v.security;
    return v;
  };
  c.opaque(
    "/verification",
    otherVerification(b),
    otherVerification(a),
    "another verification setting",
  );
}

const TDD_RANK: Record<string, number> = { off: 0, observe: 1, enforce: 2 };

/**
 * workflow.tdd (the opt-in test-driven development policy). The mode is ranked; turning test
 * protection off, exempting more files or trusting fewer runner files is a relaxation; a runner,
 * test-path or selection change can move what counts as a test, so it is unknown.
 */
function compareTdd(c: Collector, before: unknown, after: unknown) {
  const b = isRecord(before) ? before : {};
  const a = isRecord(after) ? after : {};
  const mode = (o: Record<string, unknown>) => (typeof o.mode === "string" ? o.mode : "off");
  if (mode(b) !== mode(a)) {
    const b0 = TDD_RANK[mode(b)];
    const a0 = TDD_RANK[mode(a)];
    if (b0 === undefined || a0 === undefined)
      c.add("/workflow/tdd/mode", "unknown", "tdd-mode-changed", `tdd ${mode(b)} → ${mode(a)}`);
    else
      c.add(
        "/workflow/tdd/mode",
        a0 < b0 ? "relaxed" : "tightened",
        a0 < b0 ? "tdd-mode-lowered" : "tdd-mode-raised",
        `tdd ${mode(b)} → ${mode(a)}`,
      );
  }
  const protect = (o: Record<string, unknown>) => o.protectTests !== false;
  if (protect(b) !== protect(a))
    c.add(
      "/workflow/tdd/protectTests",
      protect(a) ? "tightened" : "relaxed",
      protect(a) ? "tests-protected" : "tests-unprotected",
      `protectTests ${protect(b)} → ${protect(a)}`,
    );
  c.set(
    "/workflow/tdd/exemptPaths",
    b.exemptPaths,
    a.exemptPaths,
    "relaxed",
    "tightened",
    "exempt-path",
  );
  c.opaque("/workflow/tdd/testPaths", b.testPaths, a.testPaths, "tdd testPaths");
  c.opaque("/workflow/tdd/supportPaths", b.supportPaths, a.supportPaths, "tdd supportPaths");
  const br = isRecord(b.runner) ? b.runner : null;
  const ar = isRecord(a.runner) ? a.runner : null;
  if (!br || !ar) {
    c.opaque("/workflow/tdd/runner", br, ar, "the tdd runner");
    return;
  }
  c.set(
    "/workflow/tdd/runner/trustedFiles",
    br.trustedFiles,
    ar.trustedFiles,
    "tightened",
    "relaxed",
    "trusted-runner-file",
  );
  const runner = (o: Record<string, unknown>) => {
    const r = { ...o };
    delete r.trustedFiles;
    return r;
  };
  c.opaque("/workflow/tdd/runner", runner(br), runner(ar), "the tdd runner");
}

function parseConfigJson(text: string, path: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new PolicyError(`${path} is not valid JSON`, [
      error instanceof Error ? error.message : String(error),
    ]);
  }
  if (!isRecord(value) || value.schema !== "comforge-config/v1")
    throw new PolicyError(`${path} is not a comforge-config/v1 configuration`, []);
  return value;
}

function parse(kind: PolicyKind, text: string, path: string): unknown {
  switch (kind) {
    case "architecture":
      return parseArchitecturePolicy(text, path).policy;
    case "hygiene":
      return parseHygienePolicy(text, path).policy;
    case "security":
      return parseSecurityPolicy(text, path).policy;
    case "config":
      return parseConfigJson(text, path);
  }
}

/** The kind of a default policy file name, or null. */
export function policyKindOf(path: string): PolicyKind | null {
  const name = path.split("/").pop();
  return (POLICY_KINDS.find((k) => DEFAULT_POLICY_FILES[k] === name) ?? null) as PolicyKind | null;
}

export function classifyChanges(
  changes: readonly PolicyChange[],
): Exclude<PolicyClassification, "unchanged"> {
  const effects = new Set(changes.map((c) => c.effect));
  if (effects.has("unknown")) return "unknown";
  if (effects.has("relaxed") && effects.has("tightened")) return "mixed";
  if (effects.has("relaxed")) return "relaxed";
  if (effects.has("tightened")) return "tightened";
  return "equivalent";
}

/**
 * Classifies the change from `baseText` (the trusted base; undefined when absent there) to
 * `headText` (the candidate; undefined when it deletes the file). Throws `PolicyError` when the
 * candidate does not parse. A base that does not parse makes the change `unknown`.
 */
export function diffPolicy(
  kind: PolicyKind,
  path: string,
  baseText: string | undefined,
  headText: string | undefined,
): PolicyDiff {
  const result = (classification: PolicyClassification, changes: PolicyChange[]): PolicyDiff => ({
    schema: POLICY_DIFF_SCHEMA,
    kind,
    path,
    classification,
    base: { digest: baseText === undefined ? null : sha256(baseText) },
    head: { digest: headText === undefined ? null : sha256(headText) },
    changes: [...changes].sort(
      (x, y) =>
        x.pointer.localeCompare(y.pointer) ||
        x.code.localeCompare(y.code) ||
        x.detail.localeCompare(y.detail),
    ),
  });
  if (baseText === headText) return result("unchanged", []);
  const head = headText === undefined ? undefined : parse(kind, headText, path);
  if (baseText === undefined)
    return result("tightened", [
      { pointer: "", effect: "tightened", code: "policy-introduced", detail: `introduces ${path}` },
    ]);
  if (head === undefined)
    return result("relaxed", [
      {
        pointer: "",
        effect: "relaxed",
        code: "policy-deleted",
        detail: `deletes ${path}; nothing it enforced is checked`,
      },
    ]);
  let base: unknown;
  try {
    base = parse(kind, baseText, path);
  } catch {
    return result("unknown", [
      {
        pointer: "",
        effect: "unknown",
        code: "base-unreadable",
        detail: `${path} at the base does not parse, so the change cannot be compared`,
      },
    ]);
  }
  const c = new Collector();
  if (same(base, head)) return result("equivalent", []);
  if (kind === "architecture")
    compareArchitecture(c, base as ArchitecturePolicy, head as ArchitecturePolicy);
  else if (kind === "hygiene") compareHygiene(c, base as HygienePolicy, head as HygienePolicy);
  else if (kind === "security") compareSecurity(c, base as SecurityPolicy, head as SecurityPolicy);
  else compareConfig(c, base as Record<string, unknown>, head as Record<string, unknown>);
  return result(classifyChanges(c.changes), c.changes);
}
