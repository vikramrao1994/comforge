/**
 * A repository's own Comforge policy files — comforge.config.json, comforge.architecture.json,
 * comforge.hygiene.json and comforge.security.json — read, previewed and written for the
 * desktop's editors. Nothing here judges a policy: the published `diffPolicy` of
 * @comforge/validation parses the candidate (a policy it cannot parse is refused) and classifies
 * every change as tightened or relaxed. The editors change only the values they show, so values
 * this build does not know are kept.
 *
 * A write is local and atomic, and only of the exact text that was previewed: it is refused when
 * the file changed since (its revision), when it is a link, or when its folder is not the
 * repository's top folder. The trusted base still decides: a policy takes effect for governed
 * work only once it is committed and merged.
 */
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import {
  DEFAULT_POLICY_FILES,
  diffPolicy,
  POLICY_KINDS,
  type PolicyKind,
} from "@comforge/validation";
import { z } from "zod";
import { revisionOf } from "./digest.ts";

const kind = z.enum(POLICY_KINDS);
const checkout = z.string().min(1).max(4096);
const draft = z.record(z.string(), z.unknown());

class PolicyRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
export { PolicyRefusal };

/** The policy file of a kind in a checkout, refused unless it is a plain file at the top. */
function fileOf(
  root: string,
  k: PolicyKind,
): { file: string; text: string | undefined; mode: number } {
  const real = realpathSync(root);
  if (real !== path.resolve(root))
    throw new PolicyRefusal("checkout-invalid", "the repository folder moved or is a link");
  const file = path.join(real, DEFAULT_POLICY_FILES[k]);
  let stat: ReturnType<typeof lstatSync> | undefined;
  try {
    stat = lstatSync(file);
  } catch {
    return { file, text: undefined, mode: 0o644 };
  }
  if (!stat.isFile())
    throw new PolicyRefusal(
      "policy-unsafe",
      `${DEFAULT_POLICY_FILES[k]} is not a plain file (a link or a folder); it is not edited here`,
    );
  if (stat.size > 1024 * 1024)
    throw new PolicyRefusal("policy-too-large", `${DEFAULT_POLICY_FILES[k]} is larger than 1 MiB`);
  return { file, text: readFileSync(file, "utf8"), mode: stat.mode & 0o777 };
}

export function policyRead(params: Record<string, unknown>): Record<string, unknown> {
  const p = z.strictObject({ checkout, kind }).parse(params);
  const { text } = fileOf(p.checkout, p.kind);
  let value: unknown = null;
  let problem: string | null = null;
  if (text !== undefined) {
    try {
      value = JSON.parse(text);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    kind: p.kind,
    path: DEFAULT_POLICY_FILES[p.kind],
    exists: text !== undefined,
    revision: text === undefined ? null : revisionOf(text),
    value,
    problem,
  };
}

/** A line diff for review: `+` added, `-` removed, ` ` kept; bounded, so a huge file says so. */
export function lineDiff(
  before: string,
  after: string,
  context = 2,
): { lines: string[]; truncated: boolean } {
  const a = before === "" ? [] : before.replace(/\n$/, "").split("\n");
  const b = after.replace(/\n$/, "").split("\n");
  if (a.length * b.length > 4_000_000)
    return {
      lines: [`  (the file is too large to show as a difference: ${a.length} → ${b.length} lines)`],
      truncated: true,
    };
  // Longest common subsequence, then a walk that emits the edit script.
  const lcs: Uint32Array[] = Array.from(
    { length: a.length + 1 },
    () => new Uint32Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      (lcs[i] as Uint32Array)[j] =
        a[i] === b[j]
          ? ((lcs[i + 1] as Uint32Array)[j + 1] as number) + 1
          : Math.max(
              (lcs[i + 1] as Uint32Array)[j] as number,
              (lcs[i] as Uint32Array)[j + 1] as number,
            );
  const script: [" " | "-" | "+", string][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      script.push([" ", a[i] as string]);
      i += 1;
      j += 1;
    } else if (
      j < b.length &&
      (i === a.length ||
        ((lcs[i] as Uint32Array)[j + 1] as number) >= ((lcs[i + 1] as Uint32Array)[j] as number))
    ) {
      script.push(["+", b[j] as string]);
      j += 1;
    } else {
      script.push(["-", a[i] as string]);
      i += 1;
    }
  }
  // Keep the changes and `context` unchanged lines around each; elide the rest.
  const keep = script.map(
    ([op], n) =>
      op !== " " ||
      script.slice(Math.max(0, n - context), n + context + 1).some(([o]) => o !== " "),
  );
  const lines: string[] = [];
  let elided = false;
  script.forEach(([op, text], n) => {
    if (keep[n]) {
      lines.push(`${op} ${text}`);
      elided = false;
    } else if (!elided) {
      lines.push("  …");
      elided = true;
    }
  });
  return { lines: lines.slice(0, 2000), truncated: lines.length > 2000 };
}

/** What writing `draft` would change: the exact text, its difference and the policy's own judgement. */
export function policyPreview(params: Record<string, unknown>): Record<string, unknown> {
  const p = z.strictObject({ checkout, kind, draft }).parse(params);
  const current = fileOf(p.checkout, p.kind);
  const text = `${JSON.stringify(p.draft, null, 2)}\n`;
  let judged: ReturnType<typeof diffPolicy>;
  try {
    judged = diffPolicy(p.kind, DEFAULT_POLICY_FILES[p.kind], current.text, text);
  } catch (error) {
    const issues = (error as { issues?: unknown }).issues;
    throw new PolicyRefusal(
      "policy-invalid",
      error instanceof Error ? error.message : String(error),
      {
        issues: Array.isArray(issues) ? issues.map(String) : [],
      },
    );
  }
  const unchanged =
    current.text !== undefined &&
    JSON.stringify(JSON.parse(current.text)) === JSON.stringify(p.draft);
  return {
    kind: p.kind,
    path: DEFAULT_POLICY_FILES[p.kind],
    exists: current.text !== undefined,
    // The revision the write is bound to, and the text it would write.
    revision: current.text === undefined ? null : revisionOf(current.text),
    text,
    digest: revisionOf(text),
    unchanged,
    classification: judged.classification,
    changes: judged.changes,
    diff: lineDiff(current.text ?? "", text),
  };
}

/** Writes the previewed text, if the file is still the revision the preview was made against. */
export function policyApply(params: Record<string, unknown>): Record<string, unknown> {
  const p = z
    .strictObject({
      checkout,
      kind,
      draft,
      expectRevision: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .nullable(),
    })
    .parse(params);
  const preview = policyPreview({ checkout: p.checkout, kind: p.kind, draft: p.draft });
  if (preview.unchanged === true)
    return { written: false, path: preview.path, revision: preview.revision };
  const current = fileOf(p.checkout, p.kind);
  const now = current.text === undefined ? null : revisionOf(current.text);
  if (now !== p.expectRevision)
    throw new PolicyRefusal(
      "policy-stale",
      `${preview.path} changed since it was previewed; review it again`,
      { expected: p.expectRevision, found: now },
    );
  const temp = path.join(
    path.dirname(current.file),
    `.${path.basename(current.file)}.${process.pid}.tmp`,
  );
  const text = String(preview.text);
  const fd = openSync(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
    current.mode,
  );
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
  closeSync(fd);
  renameSync(temp, current.file);
  return {
    written: true,
    path: preview.path,
    revision: revisionOf(text),
    classification: preview.classification,
    changes: preview.changes,
  };
}
