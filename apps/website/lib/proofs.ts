/**
 * The homepage's recorded proof, as typed facts: what each layer's visual shows at a glance
 * (components/LayerProof.vue). Every fact is parsed by `scripts/sync.ts` from a `text [output]`
 * block of the guide that owns the task, the same recorded output the guides print. A pattern
 * that no longer matches is a build problem, never a default: the visual cannot show a fact the
 * guide does not record. The raw blocks stay available as `RecordedOutput` (lib/traces.ts).
 */
import { outputBlocks } from "./traces";

/** Where a fact was recorded: a guide and the line of its output fence. */
export interface Ref {
  source: string;
  line: number;
}

export interface KnowledgeProof {
  query: string;
  result: {
    path: string;
    title: string;
    heading: string;
    lines: [number, number];
    snippet: string;
    committed: boolean;
  };
  freshness: { status: string; head: string; current: boolean };
  section: { heading: string; lines: [number, number]; bytes: number; text: string };
  refs: Ref[];
}

export interface GovernanceProof {
  trustedBase: { status: string; detail: string };
  candidate: { commit: string; status: string; checks: { name: string; exit: number }[] };
  denied: { command: string; rule: string; mode: string; route: string };
  accepted: { commit: string; pullRequest: number; outcome: string };
  refs: Ref[];
}

export interface ArtifactsProof {
  files: { name: string; bytes: number; sha256: string; trusted: boolean; by: string }[];
  read: { name: string; presentation: string; bytes: number };
  verify: { name: string; verified: boolean; code: string };
  refs: Ref[];
}

export interface LedgerProof {
  initiative: string;
  executed: boolean;
  operations: { kind: string; state: string; operationId: string | null }[];
  unresolved: string[];
  refs: Ref[];
}

export interface Proofs {
  knowledge: KnowledgeProof;
  governance: GovernanceProof;
  artifacts: ArtifactsProof;
  ledger: LedgerProof;
}

class Missing extends Error {}

/** The one output block of `source` that contains `match`. */
function block(read: (rel: string) => string, source: string, match: string) {
  const found = outputBlocks(read(source)).filter((b) => b.text.includes(match));
  if (found.length !== 1)
    throw new Missing(
      `${source}: ${found.length} text [output] blocks contain "${match}", expected one`,
    );
  const b = found[0] as { line: number; text: string };
  return { text: b.text, ref: { source, line: b.line } };
}

/** The first capture group of `re` in `text`, or a build problem naming the fact. */
function need(text: string, re: RegExp, what: string, ref: Ref): string {
  const m = text.match(re);
  if (!m?.[1]) throw new Missing(`${ref.source}:${ref.line}: recorded output has no ${what}`);
  return m[1];
}

function knowledge(read: (rel: string) => string): KnowledgeProof {
  const src = "docs/guides/find-decisions.md";
  const search = block(read, src, "kind: search");
  const get = block(read, src, "mode: sections");
  const s = search.text;
  const r = search.ref;
  const g = get.text;
  const head = need(s, /"head":"([^"]+)"/, "head", r);
  const indexedHead = need(s, /"indexedHead":"([^"]+)"/, "indexed head", r);
  const content = JSON.parse(
    `"${need(g, /"content":"((?:[^"\\]|\\.)*)"/, "section content", get.ref)}"`,
  ) as string;
  const sectionHeading = need(g, /"heading":"([^"]+)"/, "section heading", get.ref);
  return {
    query: need(read(src), /npx comforge knowledge search "([^"]+)"/, "search query", r),
    result: {
      path: need(s, /"path":"([^"]+)"/, "result path", r),
      title: need(s, /"title":"([^"]+)"/, "result title", r),
      heading: need(s, /"heading":"([^"]+)"/, "result section", r),
      lines: [
        Number(need(s, /"start":(\d+)/, "start line", r)),
        Number(need(s, /"end":(\d+)/, "end line", r)),
      ],
      snippet: need(s, /"snippet":"([^"]+)"/, "snippet", r)
        .replace(/[«»]/g, "")
        .replace(/^##\s+\S+\s+/, ""),
      committed: need(s, /"committed":(true|false)/, "commit state", r) === "true",
    },
    freshness: {
      status: need(s, /"status":"([^"]+)"/, "freshness", r),
      head,
      current: head === indexedHead,
    },
    section: {
      heading: sectionHeading,
      lines: [
        Number(need(g, /"start":(\d+)/, "start line", get.ref)),
        Number(need(g, /"end":(\d+)/, "end line", get.ref)),
      ],
      bytes: Number(need(g, /"bytes":(\d+)/, "section bytes", get.ref)),
      text: content.replace(/^##[^\n]*\n+/, "").trim(),
    },
    refs: [search.ref, get.ref],
  };
}

function governance(read: (rel: string) => string): GovernanceProof {
  const src = "docs/guides/govern-writes.md";
  const doctor = block(read, src, "comforge doctor");
  const verify = block(read, src, "comforge verify");
  const status = block(read, src, "comforge status");
  const deny = block(read, "docs/integrations/claude-code.md", "deny: Comforge tool-call policy");
  const trusted = need(
    doctor.text,
    /(\{"id":"trusted-config"[^}]*\})/,
    "trusted-config check",
    doctor.ref,
  );
  const checks = [
    ...need(verify.text, /commands: (\[.*\])/, "commands", verify.ref).matchAll(
      /"name":"([^"]+)","exitStatus":(\d+)/g,
    ),
  ].map((m) => ({ name: m[1] as string, exit: Number(m[2]) }));
  if (!checks.length)
    throw new Missing(`${src}:${verify.ref.line}: recorded verify has no commands`);
  const publication = need(
    status.text,
    /lastPublication: (\{.*\})/,
    "last publication",
    status.ref,
  );
  const completion = need(status.text, /lastCompletion: (\{.*\})/, "last completion", status.ref);
  const [rule, command] = need(deny.text, /\[([\w-]+: [^\]]+)\]/, "denied rule", deny.ref).split(
    ": ",
  ) as [string, string];
  return {
    trustedBase: {
      status: need(trusted, /"status":"([^"]+)"/, "trusted-config status", doctor.ref),
      detail: need(trusted, /"detail":"([^"]+)"/, "trusted-config detail", doctor.ref),
    },
    candidate: {
      commit: need(verify.text, /commit: ([0-9a-f]{40})/, "verified commit", verify.ref),
      status: need(verify.text, /status: (\w+)/, "verify status", verify.ref),
      checks,
    },
    denied: {
      command,
      rule,
      mode: need(deny.text, /policy \((\w+)\)/, "hook mode", deny.ref),
      route: need(
        deny.text,
        /Push through Comforge instead: (`[^`]+`, then `[^`]+`)/,
        "governed route",
        deny.ref,
      ).replaceAll("`", ""),
    },
    accepted: {
      commit: need(publication, /"commit":"([0-9a-f]{40})"/, "published commit", status.ref),
      pullRequest: Number(need(publication, /"prNumber":(\d+)/, "pull request", status.ref)),
      outcome: need(completion, /"outcome":"(\w+)"/, "completion outcome", status.ref),
    },
    refs: [doctor.ref, verify.ref, status.ref, deny.ref],
  };
}

function artifacts(read: (rel: string) => string): ArtifactsProof {
  const src = "docs/guides/exchange-artifacts.md";
  const run = block(read, src, "plan: plan, 0 comments posted");
  const t = run.text;
  const files = [...t.matchAll(/^published (\S+) (\d+) bytes sha256 ([0-9a-f]+)$/gm)].map((m) => {
    const listed = t.match(
      new RegExp(
        `^listed ${(m[1] as string).replace(".", "\\.")} trusted=(true|false) by (\\S+)$`,
        "m",
      ),
    );
    if (!listed) throw new Missing(`${src}:${run.ref.line}: ${m[1]} was published but not listed`);
    return {
      name: m[1] as string,
      bytes: Number(m[2]),
      sha256: m[3] as string,
      trusted: listed[1] === "true",
      by: listed[2] as string,
    };
  });
  if (files.length < 2)
    throw new Missing(`${src}:${run.ref.line}: recorded output publishes fewer than two files`);
  const read1 = t.match(/^read (\S+): (\w+), (\d+) bytes$/m);
  const verify = t.match(/^verify (\S+): verified=(true|false)(?: \((\w+)\))?$/m);
  if (!read1 || !verify)
    throw new Missing(`${src}:${run.ref.line}: recorded output has no verified read`);
  return {
    files,
    read: { name: read1[1] as string, presentation: read1[2] as string, bytes: Number(read1[3]) },
    verify: { name: verify[1] as string, verified: verify[2] === "true", code: verify[3] ?? "" },
    refs: [run.ref],
  };
}

function ledger(read: (rel: string) => string): LedgerProof {
  const src = "docs/guides/govern-writes.md";
  const rec = block(read, src, '"state": "indeterminate"');
  const t = rec.text;
  const operations = [
    ...t.matchAll(/\{ "kind": "([^"]+)",(?:.*?"operationId": "([^"]+)",)?.*?"state": "(\w+)" \}/g),
  ].map((m) => ({
    kind: m[1] as string,
    operationId: m[2] ?? null,
    state: m[3] as string,
  }));
  if (!operations.length)
    throw new Missing(`${src}:${rec.ref.line}: recorded recover has no operations`);
  return {
    initiative: need(t, /"initiative": "([^"]+)"/, "initiative", rec.ref),
    executed: need(t, /"executed": (true|false)/, "executed", rec.ref) === "true",
    operations,
    unresolved: [
      ...need(t, /"unresolved": \[([^\]]*)\]/, "unresolved list", rec.ref).matchAll(/"([^"]+)"/g),
    ].map((m) => m[1] as string),
    refs: [rec.ref],
  };
}

/** Every layer's proof from the guides, or the reasons it cannot be built. */
export function buildProofs(read: (rel: string) => string): {
  proofs: Proofs | null;
  problems: string[];
} {
  try {
    return {
      proofs: {
        knowledge: knowledge(read),
        governance: governance(read),
        artifacts: artifacts(read),
        ledger: ledger(read),
      },
      problems: [],
    };
  } catch (e) {
    if (e instanceof Missing) return { proofs: null, problems: [`homepage proof: ${e.message}`] };
    throw e;
  }
}
