import { createHash } from "node:crypto";
import { EMBEDDING_MODEL, INPUT_CONTRACT, MAX_INPUT_CHARS, STORED_DIMENSIONS, STORED_ENCODING, WINDOW_CHARS, WINDOW_OVERLAP, } from "./config.js";
export const STORED_FORMAT = {
    model: EMBEDDING_MODEL,
    dimensions: STORED_DIMENSIONS,
    encoding: STORED_ENCODING,
    contract: INPUT_CONTRACT,
};
/**
 * Content-addressed identity: model, dimensions, encoding and input contract are all part of
 * the key, so a vector produced under any other format can never match a chunk.
 */
export function chunkKey(text, format = STORED_FORMAT) {
    return createHash("sha256")
        .update(`${format.model}|${format.dimensions}|${format.encoding}|${format.contract}|${text}`)
        .digest("hex");
}
/**
 * One chunk per section, or overlapping windows for a long section, each prefixed with the
 * document title and heading path so a short section keeps its context.
 */
export function buildSectionChunks(sections, format = STORED_FORMAT) {
    const chunks = [];
    for (const s of sections) {
        const prefix = `${s.title}\n${s.heading_path}`;
        const windows = [];
        if (s.body.length <= WINDOW_CHARS)
            windows.push(s.body);
        else
            for (let at = 0; at < s.body.length; at += WINDOW_CHARS - WINDOW_OVERLAP)
                windows.push(s.body.slice(at, at + WINDOW_CHARS));
        for (const w of windows) {
            const text = `${prefix}\n\n${w}`.slice(0, MAX_INPUT_CHARS);
            chunks.push({ sectionId: s.id, path: s.path, text, key: chunkKey(text, format) });
        }
    }
    return chunks;
}
