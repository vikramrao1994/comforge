/**
 * What a report of `comforge verification check --json` claims, for a host that shows evidence
 * (comforge-mcp). In a file of its own, whose types name nothing of the optional package: a host that has
 * only the CLI must compile.
 */
import { loadVerification } from "./verification.js";
/**
 * Null for any other text. Where the setting is off, or without the optional package, it is said that the
 * report cannot be read, never what it might mean. Nothing is run.
 */
export async function verificationEvidence(text, options) {
    if (!text.includes('"comforge-verification-report/v1"') &&
        !text.includes('"comforge-model-run/v1"'))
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
    }
    catch (error) {
        return { state: "unavailable", why: error.message };
    }
}
