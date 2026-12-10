/**
 * The phase-aware part of the tool-call policy: for a checkout whose initiative runs a TDD policy,
 * which writes its current cycle permits. Deterministic and local: it reads the initiative's
 * record from the Comforge state in the Git common directory (outside the checkout) and never
 * runs git, a test, a network call or a model.
 *
 * Coverage is the hook's: native file edits are checked before they run; shell writes only when
 * the line names its target in a form the parser models (redirection, mv/cp/rm/tee/sed -i,
 * git checkout/restore/rm/mv, apply_patch). A script, an interpreter or an unmodelled program can
 * still write; those writes are caught later, when `tdd red`, `tdd green` and `verify` compare
 * digests (later detection, not pre-call blocking).
 */
import { createHash } from "node:crypto";
import { closeSync, constants, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  classifyPath,
  isProtectedClass,
  nextAction,
  openCycle,
  type TddState,
} from "../tdd/policy.ts";
import { gitCommonDir, worktreeRoot } from "./paths.ts";
import { type Finding, type ReasonCode, RULES, type ToolCall, writeTargets } from "./policy.ts";

export type TddLookup =
  | { kind: "none" }
  | { kind: "active"; initiative: string; checkout: string; stateDir: string; state: TddState }
  | { kind: "unavailable"; stateDir: string; why: string };

const NAMESPACE = "initiatives";
const INDEX_ID = "comforge-initiative-index";
const MAX_INITIATIVES = 500;
const VERSION_FILE = /^(\d+)\.json$/;

/**
 * The latest version of a record in a @comforge/ledger file ledger, read-only: the operation's
 * directory is the SHA-256 of its id and each version is `<n>.json` (the ledger's documented
 * layout, checked against the ledger itself in the tests). Null when absent.
 */
function readLatest(directory: string, id: string): unknown {
  const dir = path.join(directory, NAMESPACE, createHash("sha256").update(id).digest("hex"));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw error;
  }
  const latest = names
    .map((n) => VERSION_FILE.exec(n)?.[1])
    .filter((v): v is string => v !== undefined)
    .map(Number)
    .sort((a, b) => a - b)
    .at(-1);
  if (latest === undefined) return null;
  const fd = openSync(path.join(dir, `${latest}.json`), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/**
 * The primary checkout an initiative checkout was cloned from: `start` records it in the clone's
 * own Git configuration (`comforge.primaryCheckout`), read here from the file without running git.
 */
export function primaryCheckoutFrom(root: string): string | null {
  let text: string;
  try {
    text = readFileSync(path.join(root, ".git", "config"), "utf8");
  } catch {
    return null;
  }
  let inSection = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const section = /^\[([^\]\s"]+)(?:\s+"[^"]*")?\]/.exec(line);
    if (section) {
      inSection = (section[1] as string).toLowerCase() === "comforge";
      continue;
    }
    const kv = inSection ? /^primarycheckout\s*=\s*(.*)$/i.exec(line) : null;
    if (kv) return (kv[1] as string).replace(/^"(.*)"$/, "$1").trim() || null;
  }
  return null;
}

/** The TDD state governing the checkout that holds `projectDir`, if any. */
export function lookupTdd(projectDir: string): TddLookup {
  const root = worktreeRoot(projectDir);
  if (!root) return { kind: "none" };
  // Initiative checkouts are clones: their state is in the primary checkout's Git directory.
  const common = gitCommonDir(primaryCheckoutFrom(root) ?? projectDir);
  if (!common) return { kind: "none" };
  const stateDir = path.join(common, "comforge");
  try {
    readdirSync(path.join(stateDir, NAMESPACE));
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return { kind: "none" };
    return { kind: "unavailable", stateDir, why: "the state directory cannot be read" };
  }
  try {
    const index = readLatest(stateDir, INDEX_ID) as { ids?: unknown } | null;
    const ids = Array.isArray(index?.ids) ? (index.ids as unknown[]).slice(0, MAX_INITIATIVES) : [];
    const here = real(root);
    for (const id of ids) {
      if (typeof id !== "string") continue;
      const r = readLatest(stateDir, id) as {
        checkout?: unknown;
        cleanedAt?: unknown;
        tdd?: TddState;
      } | null;
      if (!r || typeof r.checkout !== "string" || r.cleanedAt) continue;
      if (real(r.checkout) !== here) continue;
      if (!r.tdd) return { kind: "none" };
      if (!Array.isArray(r.tdd.cycles) || !r.tdd.policy)
        return { kind: "unavailable", stateDir, why: "the TDD state is malformed" };
      return { kind: "active", initiative: id, checkout: here, stateDir, state: r.tdd };
    }
    return { kind: "none" };
  } catch {
    return { kind: "unavailable", stateDir, why: "the initiative state cannot be read" };
  }
}

const f = (code: ReasonCode, matched: string): Finding => ({
  code,
  class: RULES[code].class,
  matched,
});

const within = (abs: string, dir: string) => abs === dir || abs.startsWith(`${dir}${path.sep}`);

/** A `git config` invocation naming a comforge.* key (set, unset, edit or rename). */
const COMFORGE_GIT_CONFIG = /\bgit\b[^|;&]*\bconfig\b[^|;&]*\bcomforge\./i;

/** Absolute paths a call writes: the edited file, or the targets a shell line names. */
function targetsOf(call: ToolCall, projectDir: string): { paths: string[]; opaque: boolean } {
  if (call.kind === "file-write")
    return { paths: [path.resolve(call.projectDir || projectDir, call.path)], opaque: false };
  if (call.kind !== "shell") return { paths: [], opaque: false };
  const { targets, opaque } = writeTargets(call.command);
  return {
    paths: targets.filter((t) => !t.startsWith("/dev/")).map((t) => path.resolve(projectDir, t)),
    opaque,
  };
}

/**
 * What the current cycle says about one call. Writes outside the checkout are not the policy's,
 * except to Comforge's own state. An opaque shell line is not denied: running tests and scripts
 * must stay possible, and what such a line writes is detected by digest at the next transition.
 */
export function tddFindings(call: ToolCall, projectDir: string, lookup: TddLookup): Finding[] {
  if (lookup.kind === "none") return [];
  // The checkout's pointer to its state (comforge.primaryCheckout) is policy, not workspace.
  if (call.kind === "shell" && COMFORGE_GIT_CONFIG.test(call.command))
    return [f("tdd-policy-write", "change of comforge Git settings")];
  const { paths } = targetsOf(call, projectDir);
  if (paths.length === 0) return [];
  if (lookup.kind === "unavailable") return [f("tdd-state-unavailable", "TDD state unreadable")];
  const { state, checkout, stateDir } = lookup;
  const out: Finding[] = [];
  const open = openCycle(state);
  for (const abs of paths) {
    const resolved = real(path.dirname(abs));
    const full = path.join(resolved, path.basename(abs));
    if (within(full, real(stateDir))) {
      out.push(f("tdd-policy-write", "write to Comforge state"));
      continue;
    }
    // The checkout's own Git directory holds the pointer to that state.
    if (within(full, path.join(checkout, ".git"))) {
      out.push(f("tdd-policy-write", "write to the checkout's Git directory"));
      continue;
    }
    if (!within(full, checkout)) continue;
    const rel = path.relative(checkout, full).split(path.sep).join("/");
    const cls = classifyPath(rel, state.policy);
    if (cls === "policy") out.push(f("tdd-policy-write", "write to the TDD policy"));
    else if (cls === "exempt") continue;
    else if (!open) {
      if (state.exception) continue;
      out.push(
        cls === "production"
          ? f("tdd-implementation-before-red", "production write with no cycle open")
          : f("tdd-phase-transition-denied", "test write with no cycle open"),
      );
    } else if (open.phase === "test-authoring") {
      if (cls === "production")
        out.push(f("tdd-implementation-before-red", "production write before RED"));
    } else if (isProtectedClass(cls) && state.policy.protectTests)
      out.push(f("tdd-protected-test-write", `${cls} write after RED`));
  }
  return out;
}

/** The denial message for a TDD finding: the rule's guidance and the cycle's next action. */
export function tddMessage(code: ReasonCode, matched: string, lookup: TddLookup): string {
  const next =
    lookup.kind === "active"
      ? ` Current: ${openCycle(lookup.state)?.phase ?? "no cycle open"}; next: ${nextAction(lookup.state, lookup.initiative)}.`
      : "";
  return `Comforge TDD policy denied this call before it ran [${code}: ${matched}]. ${RULES[code].guidance}${next}`;
}
