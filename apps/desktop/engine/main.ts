#!/usr/bin/env bun
/**
 * The engine's entry point. Three fixed modes, chosen by the native shell and never by the
 * window: `serve` (requests on stdin), `watch` (the dispatcher's loop) and `version`.
 */
import { versions } from "./host.ts";
import { PROTOCOL } from "./protocol.ts";
import { linesOf, serve } from "./serve.ts";
import { watch } from "./watch.ts";

const [mode, ...rest] = process.argv.slice(2);
const configFile = process.env.COMFORGE_DESKTOP_CONFIG || undefined;
const out = (text: string) => void process.stdout.write(text);

if (mode === "version") {
  out(`${JSON.stringify({ protocol: PROTOCOL, versions: versions() })}\n`);
} else if (mode === "serve" && rest.length === 0) {
  await serve({ env: process.env, configFile }, { lines: linesOf(process.stdin), write: out });
} else if (mode === "watch") {
  const known = new Set(["--attended"]);
  if (rest.some((a) => !known.has(a))) {
    process.stderr.write("usage: engine watch [--attended]\n");
    process.exit(2);
  }
  // `--attended` is passed by the native shell only after the person confirmed an attended run
  // in a native dialog. The engine still honours it only for an undeclared deployment.
  const attended = rest.includes("--attended");
  const closed = (async () => {
    for await (const _ of process.stdin) {
      // Nothing is read from stdin in this mode; its end is the signal.
    }
  })();
  const code = await watch(
    { env: process.env, configFile, attended, interactive: () => attended },
    { write: out, closed },
  );
  process.exit(code);
} else {
  process.stderr.write("usage: engine <serve|watch [--attended]|version>\n");
  process.exit(2);
}
