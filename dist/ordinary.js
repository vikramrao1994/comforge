/** Reading only what ends: a link to a device, or a pipe, never does. */
import { readFileSync, statSync } from "node:fs";
/** More than any file a setup reads; what is larger is not one of them. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Whether it can be read to its end. A directory, and what is not there, fail by themselves when read. */
export const isOrdinary = (file) => {
    try {
        const at = statSync(file);
        return at.isDirectory() || (at.isFile() && at.size <= MAX_FILE_BYTES);
    }
    catch {
        return true;
    }
};
/** The text, or an error as `readFileSync` gives one. */
export const readOrdinary = (file) => {
    if (!isOrdinary(file))
        throw new Error("not an ordinary file");
    return readFileSync(file, "utf8");
};
