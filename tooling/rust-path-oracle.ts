/**
 * A compiler-checked oracle for the Rust analyzer's qualified-path resolution (issue #122, revision
 * L3), with stable `rustc` only.
 *
 *   bun tooling/rust-path-oracle.ts --rustc /absolute/path/to/rustc [--out evidence/…/rust-path-oracle.json]
 *
 * Each case is a std-only crate holding one written type path `W` in a probe
 * `let _probe: fn(W) -> W = |x| x;` (for a trait, `fn(&dyn W) -> &dyn W`). The analyzer reads the
 * case as written; its claim for the probe line is the canonical path of `W`:
 * - an external `path` edge with specifier `S`: `::S`;
 * - a resolved `path` edge whose specifier is `crate::…`: that path; another resolved edge:
 *   `crate::<module of the target file>::<last segment>`;
 * - no edge: the case's declared local type (the analyzer says "not a dependency").
 * The compiler then decides: the probe with the return type replaced by the claim compiles exactly
 * when `W` and the claim denote the same type or trait. A negative control (the return type
 * replaced by `()`, which `W` never is, or for a trait `::core::marker::Send`, which `dyn W`
 * does not coerce to) must fail with a type error, so the probe is shown to discriminate, and the
 * case as written must compile, so the fixture is legal Rust.
 *
 * Compiler legality is checked for every fixture; resolution is checked only through these type
 * identities (a type or trait path; function and macro paths are outside this oracle). Isolation:
 * every case is written to a fresh temporary directory; rustc runs with a fixed argv
 * (`--edition 2021 --crate-type lib --emit=metadata`), no shell, a minimal environment, no cargo,
 * no build script, no proc macro, no dependency. Maintainer tooling: never run by tests or CI.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GraphEdge } from "../packages/validation/src/graph.ts";
import { openRepository } from "../packages/validation/src/repository.ts";
import { type CargoRunner, createRustAnalyzer } from "../packages/validation/src/rust.ts";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const RUSTC = arg("--rustc");
if (!RUSTC || !path.isAbsolute(RUSTC)) {
  console.error(
    "usage: bun tooling/rust-path-oracle.ts --rustc /absolute/path/to/rustc [--out file]",
  );
  process.exit(2);
}

interface Case {
  readonly name: string;
  /** Files relative to the crate root; exactly one holds the marker `PROBE`. */
  readonly files: Record<string, string>;
  /** The written path under test. */
  readonly written: string;
  readonly trait?: boolean;
  /** The local type `W` denotes when the analyzer reports no edge. */
  readonly local?: string;
  /**
   * For a local item with no absolute name (declared in a block): the external path `W` must not
   * be. The analyzer's "no edge" then agrees when the compiler refuses `W` as that path.
   */
  readonly notExternal?: string;
  /** Module path of each file (`src/a/b.rs` → `a::b`). */
  readonly modules?: Record<string, string>;
}

const CASES: Case[] = [
  {
    name: "use alias of a crate",
    files: { "src/lib.rs": "use std as s;\npub fn site() { PROBE }\n" },
    written: "s::net::TcpStream",
  },
  {
    name: "use {self as t}",
    files: { "src/lib.rs": "use std::{self as t};\npub fn site() { PROBE }\n" },
    written: "t::net::UdpSocket",
  },
  {
    name: "extern crate alias at the root",
    files: { "src/lib.rs": "extern crate std as estd;\npub fn site() { PROBE }\n" },
    written: "estd::net::TcpStream",
  },
  {
    name: "extern crate alias seen from a submodule",
    files: {
      "src/lib.rs": "extern crate std as estd;\npub mod sub;\n",
      "src/sub.rs": "pub fn site() { PROBE }\n",
    },
    written: "estd::net::Ipv4Addr",
  },
  {
    name: "a function named like the crate does not shadow it",
    files: { "src/lib.rs": "#[allow(dead_code)]\nfn std() {}\npub fn site() { PROBE }\n" },
    written: "std::net::Ipv4Addr",
  },
  {
    name: "a module-level module named std shadows the crate",
    files: {
      "src/lib.rs":
        "#[allow(dead_code)]\nmod std { pub mod net { pub struct TcpStream; } }\npub fn site() { PROBE }\n",
    },
    written: "std::net::TcpStream",
    local: "crate::std::net::TcpStream",
  },
  {
    name: "a block-level module named std shadows the crate in its block",
    files: {
      "src/lib.rs":
        "pub fn site() {\n    #[allow(dead_code)]\n    mod std { pub mod io { pub struct Error; } }\n    PROBE\n}\n",
    },
    written: "std::io::Error",
    notExternal: "::std::io::Error",
  },
  {
    name: "a block-level struct shadows only its block",
    files: {
      "src/lib.rs":
        "pub fn other() { #[allow(dead_code)] struct net; }\nuse std::net;\npub fn site() { PROBE }\n",
    },
    written: "net::TcpListener",
  },
  {
    name: "external glob of the crate root",
    files: { "src/lib.rs": "#[allow(unused_imports)]\nuse std::*;\npub fn site() { PROBE }\n" },
    written: "net::Ipv6Addr",
  },
  {
    name: "external glob of a module",
    files: {
      "src/lib.rs": "#[allow(unused_imports)]\nuse std::collections::*;\npub fn site() { PROBE }\n",
    },
    written: "hash_map::HashMap<u8, u8>",
  },
  {
    name: "super:: from a nested module file",
    files: {
      "src/lib.rs": "pub mod a;\n",
      "src/a.rs": "pub struct T;\npub mod b;\n",
      "src/a/b.rs": "pub fn site() { PROBE }\n",
    },
    written: "super::T",
    modules: { "src/a.rs": "a", "src/a/b.rs": "a::b" },
  },
  {
    name: "crate:: from a deep module",
    files: {
      "src/lib.rs": "pub mod net;\npub mod a;\n",
      "src/net.rs": "pub struct Conn;\n",
      "src/a.rs": "pub fn site() { PROBE }\n",
    },
    written: "crate::net::Conn",
    modules: { "src/net.rs": "net", "src/a.rs": "a" },
  },
  {
    name: "a sibling module through a local glob",
    files: {
      "src/lib.rs": "pub mod net;\npub mod tests;\n",
      "src/net.rs": "pub struct Conn;\n",
      "src/tests.rs": "#[allow(unused_imports)]\nuse super::*;\npub fn site() { PROBE }\n",
    },
    written: "net::Conn",
    modules: { "src/net.rs": "net", "src/tests.rs": "tests" },
  },
  {
    name: "a relative use binding through a local glob",
    files: {
      "src/lib.rs": "pub mod a;\npub mod tests;\n#[allow(unused_imports)]\nuse a::inner;\n",
      "src/a.rs": "pub mod inner { pub struct X; }\n",
      "src/tests.rs": "#[allow(unused_imports)]\nuse super::*;\npub fn site() { PROBE }\n",
    },
    written: "inner::X",
    modules: { "src/a.rs": "a", "src/tests.rs": "tests" },
  },
  {
    name: "self:: in the same file (a local type, no edge)",
    files: { "src/lib.rs": "pub mod m;\n", "src/m.rs": "pub struct T;\npub fn site() { PROBE }\n" },
    written: "self::T",
    local: "crate::m::T",
  },
  {
    name: "a trait through a crate alias",
    files: { "src/lib.rs": "use std as s;\npub fn site() { PROBE }\n" },
    written: "s::fmt::Debug",
    trait: true,
  },
];

const probe = (c: Case, ret: string): string =>
  c.trait
    ? `let _probe: fn(&dyn ${c.written}) -> &dyn ${ret} = |x| x;`
    : `let _probe: fn(${c.written}) -> ${ret} = |x| x;`;

function writeCase(dir: string, c: Case, ret: string): string {
  rmSync(dir, { recursive: true, force: true });
  for (const [file, content] of Object.entries(c.files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content.replace("PROBE", probe(c, ret)));
  }
  return dir;
}

function compiles(dir: string): { ok: boolean; error?: string } {
  const r = spawnSync(
    RUSTC as string,
    [
      "--edition",
      "2021",
      "--crate-type",
      "lib",
      "--crate-name",
      "probe",
      "--emit=metadata",
      "-o",
      path.join(dir, "out.rmeta"),
      path.join(dir, "src/lib.rs"),
    ],
    {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: path.dirname(RUSTC as string), HOME: dir },
      timeout: 120_000,
    },
  );
  if (r.status === 0) return { ok: true };
  const first =
    (r.stderr ?? "").split("\n").find((l) => l.startsWith("error")) ?? `status ${r.status}`;
  return { ok: false, error: first.slice(0, 200) };
}

async function claim(dir: string, c: Case): Promise<{ claim: string; edge?: string }> {
  const cargo: CargoRunner = () => ({
    status: 0,
    stderr: "",
    stdout: JSON.stringify({
      packages: [
        {
          name: "probe",
          manifest_path: path.join(dir, "Cargo.toml"),
          targets: [{ name: "probe", kind: ["lib"], src_path: path.join(dir, "src/lib.rs") }],
          dependencies: [],
        },
      ],
    }),
  });
  writeFileSync(path.join(dir, "Cargo.toml"), '[package]\nname = "probe"\n');
  const analyzer = await createRustAnalyzer({}, cargo);
  const graph = await analyzer.analyze({
    repo: openRepository(dir, { git: () => ({ status: 128, stdout: "" }) }),
    files: Object.keys(c.files),
  });
  const [file, content] = Object.entries(c.files).find(([, t]) => t.includes("PROBE")) as [
    string,
    string,
  ];
  const line = content.slice(0, content.indexOf("PROBE")).split("\n").length;
  const plain = c.written.replace(/<.*>$/, "");
  const last = plain.split("::").pop() as string;
  const edges = graph.edges.filter(
    (e: GraphEdge) => e.from === file && e.line === line && e.relation === "path",
  );
  // Over-approximated glob readings name paths the compiler may not know; the claim is the
  // edge whose last segment is the written type's.
  const edge = edges.find((e) => e.specifier.split("::").pop() === last) ?? edges[0];
  if (!edge)
    return {
      claim:
        c.local ??
        (c.notExternal ? `not ${c.notExternal}` : "(no edge and no declared local type)"),
    };
  const generic = c.written.endsWith(">") ? c.written.slice(c.written.indexOf("<")) : "";
  if (edge.resolution === "external")
    return { claim: `::${edge.specifier}${generic}`, edge: `external ${edge.specifier}` };
  if (edge.specifier.startsWith("crate::"))
    return {
      claim: `${edge.specifier}${generic}`,
      edge: `resolved ${edge.specifier} -> ${edge.to}`,
    };
  const module = edge.to ? c.modules?.[edge.to] : undefined;
  return {
    claim: module
      ? `crate::${module}::${last}${generic}`
      : `(resolved to ${edge.to}, module unknown)`,
    edge: `resolved ${edge.specifier} -> ${edge.to}`,
  };
}

const scratch = mkdtempSync(path.join(tmpdir(), "comforge-rust-oracle-"));
const version = spawnSync(RUSTC, ["--version"], { encoding: "utf8" }).stdout.trim();
const results = [];
for (const [i, c] of CASES.entries()) {
  const dir = path.join(scratch, `case-${i}`);
  const legal = compiles(writeCase(dir, c, c.trait ? c.written : c.written));
  const analyzed = await claim(writeCase(dir, c, c.trait ? c.written : c.written), c);
  const notExternal = analyzed.claim.startsWith("not ");
  const positive = compiles(
    writeCase(dir, c, notExternal ? (c.notExternal as string) : analyzed.claim),
  );
  // A type `W` never is; for a trait, one `W` is not a subtrait of (an object-safe mismatch).
  const negative = compiles(writeCase(dir, c, c.trait ? "::core::marker::Send" : "()"));
  results.push({
    case: c.name,
    written: c.written,
    analyzer: analyzed.edge ?? "no edge",
    claim: analyzed.claim,
    fixtureCompiles: legal.ok,
    claimCompiles: notExternal ? `the external path is refused: ${!positive.ok}` : positive.ok,
    negativeControlFails: !negative.ok,
    verdict: !legal.ok
      ? "illegal fixture"
      : negative.ok
        ? "probe does not discriminate"
        : positive.ok !== notExternal
          ? "agree"
          : "DISAGREE",
    ...(positive.error && { error: positive.error }),
  });
}
rmSync(scratch, { recursive: true, force: true });
const summary = {
  cases: results.length,
  agree: results.filter((r) => r.verdict === "agree").length,
  disagree: results.filter((r) => r.verdict === "DISAGREE").length,
  inconclusive: results.filter((r) => r.verdict !== "agree" && r.verdict !== "DISAGREE").length,
};
const text = `${JSON.stringify({ tool: "tooling/rust-path-oracle.ts", rustc: version, summary, results }, null, 2)}\n`;
const out = arg("--out");
if (out) writeFileSync(out, text);
for (const r of results) console.log(`${r.verdict.padEnd(9)} ${r.case}: ${r.written} → ${r.claim}`);
console.log(JSON.stringify(summary));
