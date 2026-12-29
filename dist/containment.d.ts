export declare const CONTAINMENTS: readonly ["macos-sandbox", "bubblewrap", "none"];
export type Containment = (typeof CONTAINMENTS)[number];
/** The program and arguments that start `file` with this containment. Nothing goes through a shell. */
export declare function contained(how: Containment, file: string): readonly [string, readonly string[]];
/** The containment that works here, tried once with a program of the system that does nothing. */
export declare function containment(platform?: string): Containment;
