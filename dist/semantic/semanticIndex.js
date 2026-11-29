import { listEmbeddableSections } from "../store/queries.js";
import { buildSectionChunks } from "./chunks.js";
import { decodeVector } from "./vectorCodec.js";
export function loadSemanticIndex(db, store) {
    const { dimensions, encoding } = store.format;
    const chunks = buildSectionChunks(listEmbeddableSections(db), store.format);
    const paths = [];
    const sections = [];
    const rows = [];
    for (const c of chunks) {
        const bytes = store.get(c.key);
        if (!bytes || !decodeVector(bytes, encoding, dimensions))
            continue;
        paths.push(c.path);
        sections.push(c.sectionId);
        rows.push(bytes);
    }
    const n = rows.length;
    // f32: unit vectors as floats. i8: raw int8 components plus one multiplier per row
    // (scale / norm of the dequantized row), so the scan never materializes floats.
    const floats = encoding === "f32" ? new Float32Array(n * dimensions) : null;
    const ints = encoding === "i8" ? new Int8Array(n * dimensions) : null;
    const rowScale = new Float32Array(n);
    rows.forEach((bytes, r) => {
        if (floats) {
            floats.set(decodeVector(bytes, "f32", dimensions), r * dimensions);
            rowScale[r] = 1;
            return;
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const scale = view.getFloat32(0, true);
        const q = new Int8Array(bytes.buffer, bytes.byteOffset + 4, dimensions);
        let norm = 0;
        for (let i = 0; i < dimensions; i++)
            norm += ((q[i] ?? 0) * scale) ** 2;
        ints.set(q, r * dimensions);
        rowScale[r] = norm > 0 ? scale / Math.sqrt(norm) : 0;
    });
    return {
        coverage: { chunks: chunks.length, withVectors: n },
        dimensions,
        rank(query, allowed) {
            const best = new Map();
            if (query.length !== dimensions)
                return { ranked: [], bestSection: new Map() };
            for (let r = 0; r < n; r++) {
                const p = paths[r];
                if (allowed && !allowed.has(p))
                    continue;
                const off = r * dimensions;
                let dot = 0;
                if (floats)
                    for (let d = 0; d < dimensions; d++)
                        dot += (floats[off + d] ?? 0) * (query[d] ?? 0);
                else
                    for (let d = 0; d < dimensions; d++)
                        dot += (ints[off + d] ?? 0) * (query[d] ?? 0);
                const score = dot * (rowScale[r] ?? 0);
                const prev = best.get(p);
                if (!prev || score > prev.score)
                    best.set(p, { score, section: sections[r] });
            }
            const ordered = [...best].sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1));
            return {
                ranked: ordered.map(([p]) => p),
                bestSection: new Map(ordered.map(([p, s]) => [p, s.section])),
            };
        },
    };
}
