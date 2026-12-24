/**
 * Tauri's `beforeBundleCommand` on macOS: signs the staged runtime for the bundle (scripts/signing.ts).
 * It runs in the build step's own environment, where the release's certificate is, if there is one.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { signRuntime } from "./signing.ts";

const native = path.join(import.meta.dir, "..", "src-tauri");
const binaries = path.join(native, "binaries");
const staged = existsSync(binaries) ? readdirSync(binaries).filter((f) => /^comforge-runtime-[a-z0-9_]+-apple-darwin$/.test(f)) : [];
if (staged.length !== 1) throw new Error(`expected one staged macOS runtime, found ${staged.length}: run \`bun run engine:build\` first`);

const { APPLE_CERTIFICATE: data, APPLE_CERTIFICATE_PASSWORD: password, COMFORGE_DESKTOP_SIGNING: mode } = process.env;
if (Boolean(data) !== Boolean(password)) throw new Error("APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD go together: one is missing");
if (mode === "signed" && !(data && password)) throw new Error("a signed build needs APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD for the runtime too");
if (mode === "adhoc" && data) throw new Error("an ad-hoc build must not be given a certificate");
const signed = signRuntime({
  source: path.join(binaries, staged[0] as string),
  target: path.join(binaries, "comforge-runtime"),
  entitlements: path.join(native, "runtime-entitlements.plist"),
  certificate: data && password ? { data, password } : null,
});
process.stdout.write(`${JSON.stringify({ runtime: staged[0], ...signed })}\n`);
