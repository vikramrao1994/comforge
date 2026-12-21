/**
 * Runs one engine method against the pinned `@comforge/cli` library. The CLI is used exactly as
 * published: its own argument parser refuses an unknown flag, its own services read GitHub and
 * drive the lifecycle, and the dispatcher's decisions stay in `@comforge/dispatch`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  PACKAGE_VERSION as CLI_VERSION,
  CliError,
  defaultRuntime,
  parseArgs,
  runCommand,
} from "@comforge/cli";
import {
  ConfigError,
  DISPATCH_VERSION,
  defaultPaths,
  loadDispatchConfig,
  parseDispatchConfig,
  stateDirectoryOf,
} from "@comforge/dispatch";
import { z } from "zod";
import manifest from "../package.json" with { type: "json" };
import { revisionOf } from "./digest.ts";
import { PolicyRefusal, policyApply, policyPreview, policyRead } from "./policies.ts";
import type { EngineFailure, EngineResponse } from "./protocol.ts";
import { HOST_METHODS, ROUTES, type Route } from "./routes.ts";

export const DESKTOP_VERSION: string = manifest.version;

export type Env = Readonly<Record<string, string | undefined>>;

export interface HostOptions {
  env: Env;
  /** The dispatch configuration file; by default the engine's own XDG location. */
  configFile?: string;
  /** Whether a person consented to an attended run in the desktop window (the watch child only). */
  interactive?: () => boolean;
  now?: () => number;
}

export function versions(): Record<string, string> {
  return {
    desktop: DESKTOP_VERSION,
    cli: CLI_VERSION,
    dispatch: DISPATCH_VERSION,
    runtime: `bun ${typeof Bun === "undefined" ? "unknown" : Bun.version}`,
  };
}

const failure = (
  code: string,
  message: string,
  detail: Record<string, unknown> = {},
  exit?: number,
): EngineFailure => ({ code, message, detail, ...(exit === undefined ? {} : { exit }) });

/** A CLI refusal keeps its own code and exit class; anything else is this engine's failure. */
export function failureOf(error: unknown): EngineFailure {
  if (error instanceof CliError)
    return failure(error.code, error.message, error.detail ?? {}, error.exit);
  if (error instanceof ConfigError)
    return failure(error.code, error.message, error.detail ?? {}, 2);
  if (error instanceof PolicyRefusal) return failure(error.code, error.message, error.detail, 1);
  return failure("engine-failed", error instanceof Error ? error.message : String(error));
}

export { revisionOf };

const configFileOf = (options: HostOptions) =>
  options.configFile ?? defaultPaths(options.env).config;

/**
 * The configuration as the engine reads it, with the revision the next save must name. The file
 * holds names only (secret names, key ids, variable names), never a value.
 */
function configRead(options: HostOptions): Record<string, unknown> {
  const file = configFileOf(options);
  const base = { file, defaults: defaultPaths(options.env) };
  if (!existsSync(file)) return { ...base, exists: false, revision: null, config: null };
  let revision: string | null = null;
  try {
    const config = loadDispatchConfig(file, { uid: process.getuid?.() });
    revision = revisionOf(readFileSync(file));
    return {
      ...base,
      exists: true,
      revision,
      config,
      stateDirectory: stateDirectoryOf(config, options.env),
    };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return { ...base, exists: true, revision, config: null, problem: failureOf(error) };
  }
}

/** Validates a draft with the engine's own schema and returns the exact bytes a save writes. */
function configValidate(params: Record<string, unknown>): Record<string, unknown> {
  const { draft } = z.strictObject({ draft: z.record(z.string(), z.unknown()) }).parse(params);
  try {
    parseDispatchConfig(draft);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const issues = Array.isArray(error.detail?.issues) ? error.detail.issues : [error.message];
    return { ok: false, issues };
  }
  const text = `${JSON.stringify(draft, null, 2)}\n`;
  return { ok: true, issues: [], text, revision: revisionOf(text) };
}

async function runRoute(
  route: Route,
  params: Record<string, unknown>,
  options: HostOptions,
): Promise<{ result: Record<string, unknown>; exit: number }> {
  const { args, grant, files = [], output } = route.argv(params as never);
  const repository = route.scope === "repository";
  const argv = repository ? [...args] : ["dispatch", ...args];
  if (!repository && options.configFile) argv.push("--config", options.configFile);
  // A repository route runs in the checkout the native shell resolved; it must be a directory
  // that exists, and it is the CLI's own code that decides whether it is a repository.
  const cwd = repository ? String(params.checkout) : (options.env.HOME ?? tmpdir());
  if (repository && !(existsSync(cwd) && statSync(cwd).isDirectory()))
    throw new CliError("not-found", "the repository folder is not there any more", {});
  let scratch: string | null = null;
  try {
    if (grant !== undefined || files.length > 0 || output)
      scratch = mkdtempSync(path.join(tmpdir(), "comforge-desktop-"));
    const outFile = output ? path.join(scratch as string, output.name) : null;
    if (output && outFile) argv.push(output.flag, outFile);
    // The pinned CLI reads a signed envelope and a specification's body from files: private
    // ones in a directory of their own, removed afterwards. Their names are the route's, never
    // the window's.
    for (const f of files) {
      const file = path.join(scratch as string, f.name);
      writeFileSync(file, f.text, { mode: 0o600 });
      argv.push(f.flag, file);
    }
    if (grant !== undefined) {
      const file = path.join(scratch as string, "envelope.json");
      writeFileSync(file, JSON.stringify(grant), { mode: 0o600 });
      argv.push("--grant", file);
    }
    const rt = {
      ...defaultRuntime(),
      cwd,
      env: options.env,
      now: options.now ?? Date.now,
      interactive: options.interactive ?? (() => false),
    };
    const r = await runCommand(parseArgs(argv), rt);
    if (output && outFile)
      return { result: readOutput(r.result, outFile, output.maxBytes), exit: r.exit ?? 0 };
    return { result: r.result, exit: r.exit ?? 0 };
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The file a route asked the CLI to write, read back: bounded, with its size and SHA-256 computed
 * here, as base64. The CLI's own answer loses the private path it was given.
 */
export function readOutput(
  result: Record<string, unknown>,
  file: string,
  maxBytes: number,
): Record<string, unknown> {
  const { file: _path, ...rest } = result;
  if (!existsSync(file)) throw new CliError("not-found", "the CLI wrote no file", {});
  const size = statSync(file).size;
  if (size > maxBytes)
    throw new CliError(
      "conflict",
      `the file is ${size} bytes; the viewer reads at most ${maxBytes}`,
      { size, maxBytes, code: "artifact-too-large" },
    );
  const bytes = readFileSync(file);
  return {
    ...rest,
    size,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    base64: bytes.toString("base64"),
  };
}

/** One request, one response. Never throws: a refusal is a typed failure. */
export async function call(
  id: string,
  method: string,
  params: Record<string, unknown>,
  options: HostOptions,
): Promise<EngineResponse> {
  try {
    if ((HOST_METHODS as readonly string[]).includes(method)) {
      const result =
        method === "configRead"
          ? configRead(options)
          : method === "configValidate"
            ? configValidate(params)
            : method === "policyRead"
              ? policyRead(params)
              : method === "policyPreview"
                ? policyPreview(params)
                : method === "policyApply"
                  ? policyApply(params)
                  : versions();
      return { id, ok: true, result, exit: 0 };
    }
    const route = Object.hasOwn(ROUTES, method) ? ROUTES[method as keyof typeof ROUTES] : null;
    if (!route)
      return { id, ok: false, error: failure("method-unknown", `no engine method ${method}`) };
    const parsed = route.params.safeParse(params);
    if (!parsed.success)
      return {
        id,
        ok: false,
        error: failure("params-invalid", `invalid parameters for ${method}`, {
          issues: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
        }),
      };
    const r = await runRoute(route, parsed.data, options);
    return { id, ok: true, result: r.result, exit: r.exit };
  } catch (error) {
    if (error instanceof z.ZodError)
      return {
        id,
        ok: false,
        error: failure("params-invalid", `invalid parameters for ${method}`, {
          issues: error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
        }),
      };
    return { id, ok: false, error: failureOf(error) };
  }
}
