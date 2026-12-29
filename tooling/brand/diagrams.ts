/**
 * `bun tooling/brand/diagrams.ts [--check]` — writes (or checks) the architecture and lifecycle
 * diagrams in docs/assets/diagrams/. Boxes and arrows are declared here so the diagrams stay
 * editable as code; the package graph they draw is the one in docs/concepts/architecture.md.
 * Each diagram carries its own background and switches palette with prefers-color-scheme.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PALETTE } from "./brand";

const L = PALETTE.light;
const D = PALETTE.dark;

const OUT = "docs/assets/diagrams";
const REPO = path.resolve(import.meta.dir, "../..");
const SANS = `ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Box = {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines?: string[];
  kind?: "accent" | "plain" | "outer" | "people";
  mono?: boolean;
};

function box(b: Box): string {
  const cls = b.kind ?? "plain";
  const lines = b.lines ?? [];
  const top = b.y + b.h / 2 - (lines.length * 15) / 2 + (lines.length ? 2 : 5);
  return [
    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" class="box ${cls}"/>`,
    `<text x="${b.x + b.w / 2}" y="${top}" text-anchor="middle" class="${cls === "accent" ? "t-accent" : "t-title"}"${b.mono ? ` style="font-family:${MONO}"` : ""}>${esc(b.title)}</text>`,
    ...lines.map(
      (l, i) =>
        `<text x="${b.x + b.w / 2}" y="${top + 16 + i * 15}" text-anchor="middle" class="${cls === "accent" ? "t-on" : "t-sub"}">${esc(l)}</text>`,
    ),
  ].join("\n");
}

const arrow = (x1: number, y1: number, x2: number, y2: number, dashed = false) =>
  `<path d="M${x1} ${y1} L${x2} ${y2}" class="edge${dashed ? " dashed" : ""}" marker-end="url(#arrow)"/>`;

function frame(width: number, height: number, title: string, desc: string, body: string[]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d"><title id="t">${esc(title)}</title><desc id="d">${esc(desc)}</desc>
<style>
.bg{fill:${L.canvas};stroke:${L.border}}.box{stroke-width:1.2}.plain{fill:${L.surface};stroke:${L.border}}.accent{fill:${L.accent};stroke:${L.accent}}
.outer{fill:none;stroke:${L.line};stroke-dasharray:4 4}.people{fill:${L.people.fill};stroke:${L.people.stroke}}
.t-title{fill:${L.ink};font:600 13px ${SANS}}.t-accent{fill:${L.onAccent};font:600 13px ${SANS}}.t-sub{fill:${L.muted};font:11.5px ${SANS}}
.label{fill:${L.muted};font:600 11px ${SANS};letter-spacing:.04em}.edge{stroke:${L.line};stroke-width:1.4;fill:none}.dashed{stroke-dasharray:5 4}.head{fill:${L.line}}
.t-on{fill:${L.onAccent};font:11.5px ${SANS}}
@media (prefers-color-scheme: dark){.bg{fill:${D.canvas};stroke:${D.border}}.plain{fill:${D.surface};stroke:${D.border}}.accent{fill:${D.accent};stroke:${D.accent}}.outer{stroke:${D.line}}.people{fill:${D.people.fill};stroke:${D.people.stroke}}
.t-title{fill:${D.ink}}.t-accent{fill:${D.onAccent}}.t-sub{fill:${D.muted}}.label{fill:${D.muted}}.edge{stroke:${D.line}}.head{fill:${D.line}}.t-on{fill:${D.onAccent}}}
</style>
<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" class="head"/></marker></defs>
<rect class="bg" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10"/>
${body.join("\n")}
</svg>
`;
}

function architecture(): string {
  const W = 1184;
  const three = (i: number) => 24 + i * 384;
  const six = (i: number) => 24 + i * 163;
  const body = [
    `<text x="24" y="30" class="label">WHO CALLS IT</text>`,
    box({
      x: three(0),
      y: 40,
      w: 368,
      h: 46,
      title: "People, scripts, CI, agents with a shell",
      kind: "people",
    }),
    box({
      x: three(1),
      y: 40,
      w: 368,
      h: 46,
      title: "MCP clients",
      lines: ["Claude Code · Codex · other MCP clients"],
      kind: "people",
    }),
    box({
      x: three(2),
      y: 40,
      w: 368,
      h: 46,
      title: "Your own server or platform",
      kind: "people",
    }),
    arrow(three(0) + 184, 86, three(0) + 184, 112),
    arrow(three(1) + 184, 86, three(1) + 184, 112),
    arrow(three(2) + 184, 86, three(2) + 184, 112),
    `<text x="24" y="108" class="label">INTERFACES</text>`,
    box({
      x: three(0),
      y: 114,
      w: 368,
      h: 52,
      title: "comforge",
      lines: ["@comforge/cli"],
      kind: "accent",
      mono: true,
    }),
    box({
      x: three(1),
      y: 114,
      w: 368,
      h: 52,
      title: "comforge-mcp",
      lines: ["@comforge/mcp · stdio, Streamable HTTP"],
      kind: "accent",
      mono: true,
    }),
    box({
      x: three(2),
      y: 114,
      w: 368,
      h: 52,
      title: "TypeScript SDK",
      lines: ["lifecycle services · MCP host services"],
      kind: "accent",
    }),
    arrow(three(0) + 184, 166, three(0) + 184, 196),
    arrow(three(1) + 184, 166, three(1) + 184, 196),
    arrow(three(2) + 184, 166, three(2) + 184, 196),
    box({
      x: 24,
      y: 198,
      w: W - 48,
      h: 52,
      title: "One set of services behind every interface",
      lines: [
        "lifecycle: specification · start · adopt · verify · deliver · recover · cleanup   |   knowledge · repository and security policy · artifacts · local dispatch",
      ],
    }),
    `<text x="24" y="278" class="label">LIBRARIES (BUILT ON)</text>`,
    box({
      x: six(0),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/core",
      lines: ["contracts and", "authorization; no I/O"],
      mono: true,
    }),
    box({
      x: six(1),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/github",
      lines: ["typed reads,", "caller-authorized writes"],
      mono: true,
    }),
    box({
      x: six(2),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/ledger",
      lines: ["durable write records", "memory · file · SQLite"],
      mono: true,
    }),
    box({
      x: six(3),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/knowledge",
      lines: ["optional: committed docs,", "lexical; hybrid via SDK"],
      mono: true,
    }),
    box({
      x: six(4),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/validation",
      lines: ["optional: hygiene,", "architecture, security"],
      mono: true,
    }),
    box({
      x: six(5),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/artifacts",
      lines: ["optional: verified files", "on issues and PRs"],
      mono: true,
    }),
    box({
      x: six(6),
      y: 288,
      w: 155,
      h: 62,
      title: "@comforge/dispatch",
      lines: ["optional: authorized", "jobs, local agents"],
      mono: true,
    }),
    `<text x="1160" y="368" text-anchor="end" class="label">OPTIONAL, EXPERIMENTAL: @comforge/verification (MODEL CHECKING)</text>`,
    `<text x="24" y="380" class="label">WHAT IT TOUCHES</text>`,
    box({
      x: six(0),
      y: 386,
      w: 155,
      h: 46,
      title: "Git",
      lines: ["one checkout per ticket"],
      kind: "outer",
    }),
    box({
      x: six(1),
      y: 386,
      w: 155,
      h: 46,
      title: "GitHub",
      lines: ["issues · pull requests"],
      kind: "outer",
    }),
    box({
      x: six(2),
      y: 386,
      w: 155,
      h: 46,
      title: "Local state",
      lines: ["ledger, initiative records"],
      kind: "outer",
    }),
    box({
      x: six(3),
      y: 386,
      w: 155,
      h: 46,
      title: "Committed documents",
      lines: ["a local SQLite index"],
      kind: "outer",
    }),
    box({
      x: six(4),
      y: 386,
      w: 155,
      h: 46,
      title: "Source and policy",
      lines: ["TS and Rust analyzers"],
      kind: "outer",
    }),
    box({
      x: six(5),
      y: 386,
      w: 155,
      h: 46,
      title: "GitHub file storage",
      lines: ["issue and release assets"],
      kind: "outer",
    }),
    box({
      x: six(6),
      y: 386,
      w: 155,
      h: 46,
      title: "Local agents",
      lines: ["your signed-in clients"],
      kind: "outer",
    }),
    `<text x="24" y="458" class="t-sub">Never merges, approves, deploys or closes an issue: every approval stays with people.</text>`,
  ];
  return frame(
    W,
    476,
    "Comforge architecture: ten packages",
    "Three interfaces (the comforge CLI from @comforge/cli, the comforge-mcp server from @comforge/mcp over stdio or Streamable HTTP, and the TypeScript SDK) call one set of services: the lifecycle (specification, start, adopt, verify, deliver, recover, cleanup), knowledge, repository and security policy, artifacts and local dispatch. They are built on eight libraries: @comforge/core (contracts and authorization, no I/O), @comforge/github (typed reads and caller-authorized writes), @comforge/ledger (durable write records), the optional @comforge/knowledge (an index of committed documents; lexical, hybrid only through the SDK), the optional @comforge/validation (hygiene, architecture and agent-security policy with TypeScript, Rust and Go analyzers), the optional @comforge/artifacts (files exchanged on issues and pull requests with verified manifests) the optional @comforge/dispatch (owner-authorized jobs run by locally signed-in coding agents) and the optional, experimental @comforge/verification (model checking). They act on Git checkouts, GitHub, local state, committed documents, source, GitHub file storage and the person's own agent clients. Comforge never merges, approves, deploys or closes an issue.",
    body,
  );
}

/** The product in one picture: the agent you have, Comforge's interfaces and what they give it. */
function relationship(): string {
  const W = 800;
  const four = (i: number) => 40 + i * 182;
  const six = (i: number) => 40 + i * 122;
  const caps: Array<[string, string, string]> = [
    ["Recall decisions", "committed docs,", "cited by commit"],
    ["Check changes", "a hook before a call,", "policy in CI"],
    ["Exchange files", "verified artifacts", "on issues and PRs"],
    ["Govern writes", "dry run first,", "reconciled"],
    ["Verify evidence", "exact commits,", "review records"],
    ["Adopt work", "existing issues", "and PRs"],
  ];
  const body = [
    box({
      x: 24,
      y: 24,
      w: 436,
      h: 46,
      title: "The coding agents you already use",
      lines: ["Claude Code · Codex · ChatGPT via remote MCP · shell agents"],
      kind: "people",
    }),
    box({
      x: 472,
      y: 24,
      w: W - 496,
      h: 46,
      title: "Their own harness stays in charge",
      lines: ["hooks · skills · permission rules · MCP"],
      kind: "outer",
    }),
    arrow(242, 70, 242, 96),
    `<rect x="24" y="98" width="${W - 48}" height="176" rx="10" class="box outer"/>`,
    `<text x="40" y="120" class="label">COMFORGE · ADOPT ANY PART</text>`,
    box({ x: four(0), y: 132, w: 172, h: 46, title: "CLI", lines: ["comforge"], kind: "accent" }),
    box({
      x: four(1),
      y: 132,
      w: 172,
      h: 46,
      title: "MCP over stdio",
      lines: ["comforge-mcp"],
      kind: "accent",
    }),
    box({
      x: four(2),
      y: 132,
      w: 172,
      h: 46,
      title: "Remote MCP",
      lines: ["HTTP, behind your auth"],
      kind: "accent",
    }),
    box({
      x: four(3),
      y: 132,
      w: 172,
      h: 46,
      title: "TypeScript SDK",
      lines: ["in your own server"],
      kind: "accent",
    }),
    ...caps.map(([t, a, b], i) =>
      box({ x: six(i), y: 196, w: 116, h: 62, title: t, lines: [a, b] }),
    ),
    arrow(W / 2, 274, W / 2, 300),
    box({
      x: 24,
      y: 302,
      w: W - 48,
      h: 46,
      title: "Your repository",
      lines: [
        "code · committed decisions · policy files · issues · pull requests · exchanged files",
      ],
      kind: "outer",
    }),
    `<text x="24" y="374" class="t-sub">Comforge adds to your agent's own harness. People review and merge; Comforge never merges, approves or deploys.</text>`,
  ];
  return frame(
    W,
    390,
    "How Comforge fits around your coding agents",
    "The coding agents you already use (Claude Code, Codex, ChatGPT through remote MCP, or an agent that runs shell commands) keep their own harness in charge: hooks, skills, permission rules and MCP configuration. They reach Comforge through any of four interfaces: the comforge CLI, the comforge-mcp server over stdio, remote MCP over HTTP behind your own authentication, or the TypeScript SDK in your own server. They give them six capabilities, each adoptable on its own: recall decisions from committed documents, cited by commit; check changes, with an opt-in hook before a call and architecture and agent-security policy in CI; exchange verified files on issues and pull requests; govern GitHub writes, a dry run first and reconciled when interrupted; verify evidence at exact commits; and adopt existing issues and pull requests. They act on your repository: code, committed decisions, policy files, issues, pull requests and exchanged files. Comforge adds to the agent's own harness rather than replacing it. People review and merge; Comforge has no model and never merges, approves or deploys.",
    body,
  );
}

/** The flagship workflow: two agents and a person around one issue and pull request. Conceptual. */
function workflow(): string {
  const W = 800;
  const body = [
    `<text x="24" y="32" class="label">PLANNING ASSISTANT</text>`,
    box({ x: 24, y: 42, w: 166, h: 52, title: "Recall decisions", lines: ["knowledge search"] }),
    arrow(190, 68, 208, 68),
    box({
      x: 210,
      y: 42,
      w: 186,
      h: 52,
      title: "Publish the specification",
      lines: ["and design references"],
    }),
    box({
      x: 560,
      y: 42,
      w: 216,
      h: 52,
      title: "Review the evidence",
      lines: ["look at the screenshots, revise"],
    }),
    arrow(303, 94, 303, 130),
    `<text x="24" y="122" class="label">GITHUB, THROUGH COMFORGE</text>`,
    box({
      x: 210,
      y: 132,
      w: 186,
      h: 52,
      title: "Issue",
      lines: ["specification · mockups"],
      kind: "accent",
    }),
    box({
      x: 420,
      y: 132,
      w: 210,
      h: 52,
      title: "Pull request",
      lines: ["screenshots bound to a commit"],
      kind: "accent",
    }),
    box({
      x: 654,
      y: 132,
      w: 122,
      h: 52,
      title: "A person",
      lines: ["reviews and merges"],
      kind: "people",
    }),
    arrow(630, 158, 652, 158),
    arrow(600, 132, 600, 96),
    arrow(303, 184, 303, 220),
    `<text x="24" y="212" class="label">LOCAL CODING AGENT</text>`,
    box({
      x: 210,
      y: 222,
      w: 186,
      h: 52,
      title: "Pull the inputs, implement",
      lines: ["in its own checkout"],
    }),
    arrow(396, 248, 418, 248),
    box({
      x: 420,
      y: 222,
      w: 210,
      h: 52,
      title: "Verify, attach evidence",
      lines: ["at the exact head"],
    }),
    arrow(525, 222, 525, 186),
    `<text x="24" y="302" class="t-sub">For example ChatGPT over remote MCP as the assistant, Claude Code or Codex as the coding agent.</text>`,
    `<text x="24" y="320" class="t-sub">A conceptual sequence drawn from an observed workflow, not a trace. Every file is verified on read.</text>`,
  ];
  return frame(
    W,
    338,
    "One feature, two agents, one person",
    "A conceptual sequence drawn from an observed workflow, not a trace. A planning assistant (for example ChatGPT over remote MCP) recalls committed decisions and publishes the specification and design references to an issue. A local coding agent (for example Claude Code or Codex) pulls those files verified, implements in its own checkout, verifies the exact head and attaches screenshots bound to that commit to the pull request. The assistant reviews the screenshots and asks for a revision; a person reviews and merges. Every exchanged file carries a manifest and is verified on read.",
    body,
  );
}

/** Before and after adoption: the same issue and pull request, joined in place. An explanation, not a recording. */
function adoption(): string {
  const W = 760;
  const four = (i: number) => 24 + i * 180;
  const before: Array<[string, string]> = [
    ["hand-written issue", "a request in prose"],
    ["branch and commits", "made by an agent"],
    ["pull request #12", "opened by hand"],
    ["review", "on what the diff shows"],
  ];
  const after: Array<[string, string, string]> = [
    ["spec adopt", "the issue becomes the", "spec, digest-checked"],
    ["adopt", "the same PR, bound to", "its exact head; earlier"],
    ["verify", "your validation on", "the exact commit"],
    ["deliver", "updates the same PR,", "completion record"],
  ];
  const body = [
    `<text x="24" y="30" class="label">BEFORE: WORK OUTSIDE ANY LIFECYCLE</text>`,
    ...before.map(([t, l], i) => box({ x: four(i), y: 40, w: 164, h: 50, title: t, lines: [l] })),
    ...[0, 1, 2].map((i) => arrow(four(i) + 164, 65, four(i + 1) - 2, 65)),
    `<text x="24" y="128" class="label">AFTER: THE SAME ISSUE AND PULL REQUEST, ADOPTED IN PLACE</text>`,
    ...after.map(([t, a, b], i) =>
      box({
        x: four(i),
        y: 138,
        w: 164,
        h: 64,
        title: t,
        lines: i === 1 ? [a, b, "commits stay ungoverned"] : [a, b],
        kind: "accent",
        mono: true,
      }),
    ),
    ...[0, 1, 2].map((i) => arrow(four(i) + 164, 170, four(i + 1) - 2, 170)),
    arrow(four(3) + 82, 202, four(3) + 82, 230),
    box({
      x: four(3) - 20,
      y: 232,
      w: 184,
      h: 46,
      title: "people review and merge",
      lines: ["one pull request, not two"],
      kind: "people",
    }),
    `<text x="24" y="250" class="t-sub">No history rewritten, no second pull request,</text>`,
    `<text x="24" y="267" class="t-sub">no control relaxed. Recorded run: docs/demos/adopt-existing-work.md</text>`,
  ];
  return frame(
    W,
    296,
    "Adopting existing work",
    "Before: a hand-written issue, a branch with commits, a pull request opened by hand, and review on whatever the diff shows. After: spec adopt makes the same issue the digest-checked specification; adopt --expect-head binds the same pull request at its exact head, with earlier commits labelled ungoverned; verify runs your validation on the exact commit; deliver updates the same pull request with a completion record; people review and merge one pull request. No history is rewritten and no control is relaxed. An explanatory diagram; the recorded run is docs/demos/adopt-existing-work.md.",
    body,
  );
}

function lifecycle(): string {
  const W = 760;
  const steps: Array<[string, string, string]> = [
    ["spec publish", "specification issue", "with a digest"],
    ["start", "isolated checkout", "on agent/<ticket>"],
    ["agent works", "commits with", "a Ticket: trailer"],
    ["verify", "validation of the", "exact commit"],
    ["deliver", "pull request and", "completion record"],
  ];
  const bw = 128;
  const gap = (W - 48 - steps.length * bw) / (steps.length - 1);
  const x = (i: number) => 24 + i * (bw + gap);
  const body: string[] = [`<text x="24" y="30" class="label">THE GOVERNED PATH</text>`];
  steps.forEach(([title, a, b], i) => {
    body.push(
      box({
        x: x(i),
        y: 42,
        w: bw,
        h: 62,
        title,
        lines: [a, b],
        kind: i === 2 ? "plain" : "accent",
        mono: i !== 2,
      }),
    );
    if (i < steps.length - 1) body.push(arrow(x(i) + bw, 73, x(i + 1) - 2, 73));
  });
  const d = x(4);
  body.push(
    arrow(d + bw / 2, 104, d + bw / 2, 150),
    box({
      x: d - 40,
      y: 152,
      w: bw + 40,
      h: 52,
      title: "people review and merge",
      lines: ["on GitHub, never Comforge"],
      kind: "people",
    }),
    arrow(d - 40, 178, x(2) + 202, 178),
    box({
      x: x(2),
      y: 152,
      w: 200,
      h: 52,
      title: "cleanup",
      lines: ["checkout removed, record closed"],
      kind: "accent",
      mono: true,
    }),
    `<text x="24" y="246" class="label">WHEN DELIVER, RECOVER OR CLEANUP IS INTERRUPTED</text>`,
    box({
      x: 24,
      y: 258,
      w: 210,
      h: 52,
      title: "exit 4: incomplete",
      lines: ["a write's answer was lost"],
    }),
    arrow(234, 284, 268, 284),
    box({
      x: 270,
      y: 258,
      w: 210,
      h: 52,
      title: "recover --execute",
      lines: ["settle each write from GitHub"],
      kind: "accent",
      mono: true,
    }),
    arrow(480, 284, 514, 284),
    box({
      x: 516,
      y: 258,
      w: 220,
      h: 52,
      title: "rerun the same command",
      lines: ["reuses what GitHub shows"],
    }),
    `<text x="24" y="340" class="t-sub">Every GitHub write is recorded before it is sent; an unknown outcome is reconciled, never re-sent blindly.</text>`,
  );
  return frame(
    W,
    358,
    "Comforge lifecycle",
    "A ticket moves through spec publish, start (isolated checkout), the agent's commits, verify (validation of the exact commit) and deliver (pull request and completion record). People review and merge on GitHub; cleanup then removes the checkout. If a run is interrupted it exits 4; recover settles each recorded write from GitHub and the same command is rerun without creating a duplicate pull request.",
    body,
  );
}

export const DIAGRAMS: Record<string, () => string> = {
  [`${OUT}/relationship.svg`]: relationship,
  [`${OUT}/workflow.svg`]: workflow,
  [`${OUT}/adoption.svg`]: adoption,
  [`${OUT}/architecture.svg`]: architecture,
  [`${OUT}/lifecycle.svg`]: lifecycle,
};

export function checkDiagrams(): string[] {
  return Object.entries(DIAGRAMS)
    .filter(
      ([rel, make]) =>
        !existsSync(path.join(REPO, rel)) || readFileSync(path.join(REPO, rel), "utf8") !== make(),
    )
    .map(
      ([rel]) => `${rel} differs from tooling/brand/diagrams.ts: run bun tooling/brand/diagrams.ts`,
    );
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const problems = checkDiagrams();
    for (const p of problems) console.log(p);
    process.exit(problems.length ? 1 : 0);
  }
  mkdirSync(path.join(REPO, OUT), { recursive: true });
  for (const [rel, make] of Object.entries(DIAGRAMS)) writeFileSync(path.join(REPO, rel), make());
  console.log(`wrote ${Object.keys(DIAGRAMS).length} diagrams to ${OUT}`);
}
