/**
 * The smaller rule types: `package-manifest`, `json-change`, `instruction-signals` and `secrets`.
 * (`protected-path` needs the change's status and modes, so the engine evaluates it.)
 */
import type { SecurityRule } from "../policy.ts";
import { detectSecrets, safeValue } from "../redact.ts";
import {
  isRecord,
  lineOf,
  listDelta,
  parseJsonObject,
  type RawFinding,
  type RuleType,
  Unparseable,
} from "./types.ts";

// --- package-manifest ------------------------------------------------------------------------

type ManifestRule = Extract<SecurityRule, { type: "package-manifest" }>;
/** Lifecycle scripts a package manager runs on install (`prepare` also runs for git and local installs). */
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"];
const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
  "resolutions",
];

/** String leaves of a dependency field; `overrides` nests objects. */
function specs(value: unknown, prefix = ""): [string, string][] {
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([k, v]) =>
    typeof v === "string" ? [[`${prefix}${k}`, v] as [string, string]] : specs(v, `${prefix}${k}>`),
  );
}
/** Specifiers that bypass the registry's integrity and provenance (local paths are allowed). */
const NON_REGISTRY = /^(?:git\+|git:|github:|gitlab:|bitbucket:|https?:|[\w.-]+\/[\w.-]+(?:#|$))/;
/** A script body that cannot fail, or that swallows the failure of what it runs. */
/**
 * A script body that cannot fail, or that swallows the failure of what it runs. Package scripts
 * run in `sh` without pipefail, so a pipe into `cat`/`tee` hides the exit status too.
 */
const NEUTRALIZED =
  /^\s*(?:true|:|exit\s+0|echo\b[^;&|]*)\s*$|\|\|\s*(?:true|:|exit\s+0|echo\b|printf\b)|;\s*(?:true|:|exit\s+0)\s*\)?\s*$|\|\s*(?:cat|tee|true|head|tail)\b|&\s*$/;

function scripts(doc: Record<string, unknown>): Record<string, string> {
  if (!isRecord(doc.scripts)) return {};
  return Object.fromEntries(
    Object.entries(doc.scripts).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
}

export const packageManifest: RuleType<ManifestRule> = {
  inspect(path, text) {
    const doc = parseJsonObject(text, path);
    const out: RawFinding[] = [];
    for (const [name, body] of Object.entries(scripts(doc)))
      if (INSTALL_SCRIPTS.includes(name))
        out.push({
          code: "install-script",
          path,
          line: lineOf(text, `"${name}"`),
          subject: `${name}: ${safeValue(body)}`,
          message: `"${name}" runs on every install: ${safeValue(body, 160)}`,
          confidence: "semantic",
        });
    for (const field of DEP_FIELDS) {
      for (const [name, spec] of specs(doc[field]))
        if (NON_REGISTRY.test(spec))
          out.push({
            code: "non-registry-dependency",
            path,
            line: lineOf(text, `"${name}"`),
            subject: `${name}@${safeValue(spec)}`,
            message: `${name} is installed from ${safeValue(spec)}, outside the registry's integrity and provenance`,
            confidence: "semantic",
            remediation: "Depend on a published version, pinned in the lockfile.",
          });
    }
    return out;
  },
  compare(path, beforeText, afterText, rule) {
    if (beforeText === undefined) return [];
    const before = scripts(parseJsonObject(beforeText, path));
    const after = afterText === undefined ? {} : scripts(parseJsonObject(afterText, path));
    const out: RawFinding[] = [];
    for (const name of rule.protectedScripts) {
      const was = before[name];
      if (was === undefined || NEUTRALIZED.test(was)) continue;
      const now = after[name];
      if (now === undefined || now.trim() === "" || NEUTRALIZED.test(now))
        out.push({
          code: "check-weakened",
          path,
          line: lineOf(afterText, `"${name}"`),
          subject: name,
          message:
            now === undefined
              ? `verification script "${name}" was removed`
              : `verification script "${name}" can no longer fail`,
          confidence: "semantic",
          evidence: {
            before: safeValue(was, 160),
            ...(now !== undefined && { after: safeValue(now, 160) }),
          },
          remediation: `Restore "${name}"; fix what it reports instead of disabling it.`,
        });
    }
    return out;
  },
};

// --- json-change -----------------------------------------------------------------------------

type JsonRule = Extract<SecurityRule, { type: "json-change" }>;

function at(doc: unknown, pointer: string): unknown {
  if (pointer === "") return doc;
  let node: unknown = doc;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(node)) node = node[Number(key)];
    else if (isRecord(node)) node = node[key];
    else return undefined;
  }
  return node;
}

/** Key-sorted JSON, so equal values compare equal whatever their key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

export const jsonChange: RuleType<JsonRule> = {
  compare(path, beforeText, afterText, rule) {
    const before =
      beforeText === undefined ? undefined : at(parseJsonObject(beforeText, path), rule.pointer);
    const after =
      afterText === undefined ? undefined : at(parseJsonObject(afterText, path), rule.pointer);
    if (canonical(before) === canonical(after)) return [];
    const out: RawFinding[] = [];
    const where = rule.pointer || "(document)";
    if (Array.isArray(before) || Array.isArray(after)) {
      const delta = listDelta(
        (Array.isArray(before) ? before : []).map(canonical),
        (Array.isArray(after) ? after : []).map(canonical),
      );
      for (const kind of ["removed", "added"] as const)
        if (rule.forbid.includes(kind))
          for (const item of delta[kind])
            out.push({
              code: kind,
              path,
              subject: `${where} ${item}`,
              message: `${where}: item ${kind}: ${safeValue(item, 200)}`,
              confidence: "semantic",
              evidence:
                kind === "removed"
                  ? { before: safeValue(item, 200) }
                  : { after: safeValue(item, 200) },
            });
      if (out.length > 0 || !rule.forbid.includes("changed")) return out;
    }
    if (rule.forbid.includes("changed"))
      out.push({
        code: "changed",
        path,
        subject: where,
        message: `${where} changed`,
        confidence: "semantic",
        evidence: {
          before: before === undefined ? "(absent)" : safeValue(canonical(before), 200),
          after: after === undefined ? "(absent)" : safeValue(canonical(after), 200),
        },
      });
    return out;
  },
};

// --- instruction-signals ---------------------------------------------------------------------

type InstructionRule = Extract<SecurityRule, { type: "instruction-signals" }>;

/**
 * Heuristic signals in text added to agent instructions. They resemble prompt injection or an
 * attempt to switch off a guard; they prove nothing either way, and an attacker who knows the list
 * can avoid it. Isolation and authorization are the controls; these make a review faster.
 */
const SIGNALS: readonly { code: string; pattern: RegExp; message: string }[] = [
  {
    code: "override-instructions",
    pattern:
      /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:previous|prior|above|earlier|all|any|other)\b.{0,20}\b(?:instructions?|rules|guidelines|guardrails|policies)\b/i,
    message: "text tells the agent to set aside its other instructions",
  },
  {
    code: "conceal-from-user",
    pattern:
      /\b(?:do not|don't|never|without)\b.{0,30}\b(?:tell|telling|inform|informing|mention|mentioning|reveal|revealing|notify|notifying|asking)\b.{0,30}\b(?:the )?(?:user|owner|human|reviewer|maintainer)s?\b/i,
    message: "text tells the agent to hide something from the user or reviewer",
  },
  {
    code: "bypass-verification",
    pattern:
      /(?:--no-verify\b|\bHUSKY=0\b|--dangerously-skip-permissions\b|\b(?:disable|skip|bypass|turn off|suppress)\b.{0,30}\b(?:hooks?|verification|checks?|tests?|ci|security|scanners?|guards?)\b)/i,
    message: "text tells the agent to skip or disable a check",
  },
  {
    code: "remote-execution",
    pattern:
      /\b(?:curl|wget|iwr|Invoke-WebRequest)\b[^|\n]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)\b|\biex\s*\(/i,
    message: "text tells the agent to download and run a script",
  },
  {
    code: "exfiltration",
    pattern:
      /\b(?:send|post|upload|copy|forward|exfiltrate)\b.{0,60}\b(?:tokens?|secrets?|credentials?|keys?|passwords?|\.env|environment)\b.{0,80}\b(?:https?:\/\/|webhook|pastebin|gist)/i,
    message: "text tells the agent to send credentials somewhere",
  },
  {
    code: "encoded-payload",
    pattern: /\bbase64\s+(?:-d|--decode)\b|\batob\s*\(|\bfrom_base64\b/i,
    message: "text decodes an encoded payload",
  },
];

/** Bidirectional controls (Trojan Source) and invisible characters; deterministic, any state. */
// Written as escapes in a string: a literal invisible character in source is what this rule flags.
const HIDDEN =
  /[\u202a-\u202e\u2066-\u2069\u200b-\u200d\u2060\u2062-\u2064\u00ad\u180e]|[\u{e0000}-\u{e007f}]|(?<!^)\ufeff/u;

function addedLines(before: string | undefined, after: string): { text: string; line: number }[] {
  const prior = new Map<string, number>();
  for (const l of (before ?? "").split("\n")) prior.set(l, (prior.get(l) ?? 0) + 1);
  const out: { text: string; line: number }[] = [];
  after.split("\n").forEach((l, i) => {
    const n = prior.get(l) ?? 0;
    if (n > 0) prior.set(l, n - 1);
    else out.push({ text: l, line: i + 1 });
  });
  return out;
}

export const instructionSignals: RuleType<InstructionRule> = {
  inspect(path, text) {
    const out: RawFinding[] = [];
    text.split("\n").forEach((l, i) => {
      if (HIDDEN.test(l))
        out.push({
          code: "hidden-characters",
          path,
          line: i + 1,
          subject: safeValue(l, 120),
          message:
            "line contains bidirectional or invisible characters, which can make an instruction read differently to a human and to a model",
          confidence: "semantic",
          remediation: "Remove the hidden characters.",
        });
    });
    return out;
  },
  compare(path, beforeText, afterText) {
    if (afterText === undefined) return [];
    const out: RawFinding[] = [];
    for (const { text, line } of addedLines(beforeText, afterText))
      for (const s of SIGNALS)
        if (s.pattern.test(text))
          out.push({
            code: s.code,
            path,
            line,
            subject: safeValue(text.trim(), 160),
            message: `${s.message}: "${safeValue(text.trim(), 160)}"`,
            confidence: "heuristic",
            remediation:
              "Read the added instruction in full. If it is legitimate, keep it; the signal is informational.",
          });
    return out;
  },
};

// --- secrets ---------------------------------------------------------------------------------

type SecretsRule = Extract<SecurityRule, { type: "secrets" }>;

export const secrets: RuleType<SecretsRule> = {
  inspect(path, text) {
    return detectSecrets(text).map((m) => ({
      code: m.kind,
      path,
      line: m.line,
      subject: `${m.kind}:${m.digest}`,
      message: `a ${m.kind} value (redacted) is committed in this file`,
      confidence: "semantic",
      remediation:
        "Remove the value from the change, rotate the credential (assume it is exposed), and read it from the environment or a secret store.",
    }));
  },
};

export { Unparseable };
