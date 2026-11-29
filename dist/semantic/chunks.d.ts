import type { EmbeddableSection } from "../store/queries.ts";
import { type VectorEncoding } from "./config.ts";
export interface SectionChunk {
    sectionId: number;
    path: string;
    text: string;
    key: string;
}
export interface VectorFormat {
    model: string;
    dimensions: number;
    encoding: VectorEncoding;
    contract: string;
}
export declare const STORED_FORMAT: VectorFormat;
/**
 * Content-addressed identity: model, dimensions, encoding and input contract are all part of
 * the key, so a vector produced under any other format can never match a chunk.
 */
export declare function chunkKey(text: string, format?: VectorFormat): string;
/**
 * One chunk per section, or overlapping windows for a long section, each prefixed with the
 * document title and heading path so a short section keeps its context.
 */
export declare function buildSectionChunks(sections: readonly EmbeddableSection[], format?: VectorFormat): SectionChunk[];
