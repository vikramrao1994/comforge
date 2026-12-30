/**
 * What a report of `comforge verification check --json` claims, for a host that shows evidence
 * (comforge-mcp). In a file of its own, whose types name nothing of the optional package: a host that has
 * only the CLI must compile.
 */
import { loadVerification } from "./verification.ts";

/** `state` is `read`, `unreadable` or `unavailable`; the rest is described by `@comforge/verification`. */
export interface VerificationClaims extends Record<string, unknown> {
  state: string;
}

/**
 * Null for any other text. Where the setting is off, or without the optional package, it is said that the
 * report cannot be read, never what it might mean. Nothing is run.
 */
export async function verificationEvidence(
  text: string,
  options: {
    enabled: boolean;
    expectHead?: string;
    loader?: { resolve(specifier: string): string; load(specifier: string): Promise<unknown> };
  },
): Promise<VerificationClaims | null> {
  if (
    !text.includes('"comforge-verification-report/v1"') &&
    !text.includes('"comforge-model-run/v1"')
  )
    return null;
  // Off is off: nothing of the package is loaded, also not to read what somebody attached.
  if (!options.enabled)
    return {
      state: "unavailable",
      why: "verification.engine is not enabled for this repository",
    };
  try {
    const v = await loadVerification(options.loader);
    return { ...v.readEvidence(text, options.expectHead) };
  } catch (error) {
    return { state: "unavailable", why: (error as Error).message };
  }
}
