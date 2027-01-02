/** More than any file a setup reads; what is larger is not one of them. */
export declare const MAX_FILE_BYTES: number;
/** Whether it can be read to its end. A directory, and what is not there, fail by themselves when read. */
export declare const isOrdinary: (file: string) => boolean;
/** The text, or an error as `readFileSync` gives one. */
export declare const readOrdinary: (file: string) => string;
