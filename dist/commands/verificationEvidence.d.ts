/** `state` is `read`, `unreadable` or `unavailable`; the rest is described by `@comforge/verification`. */
export interface VerificationClaims extends Record<string, unknown> {
    state: string;
}
/**
 * Null for any other text. Where the setting is off, or without the optional package, it is said that the
 * report cannot be read, never what it might mean. Nothing is run.
 */
export declare function verificationEvidence(text: string, options: {
    enabled: boolean;
    expectHead?: string;
    loader?: {
        resolve(specifier: string): string;
        load(specifier: string): Promise<unknown>;
    };
}): Promise<VerificationClaims | null>;
