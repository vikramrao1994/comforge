import { fail } from "../errors.js";
/**
 * `comforge verification` for the models that a repository brings itself (`comforge.models.json`).
 *
 * The repository describes its models, and the owner's file outside every repository says which program may
 * answer for them. The command line can name the models that must be proved: one that a candidate took out
 * of the file is then missed, not forgotten.
 */
export const RUN_SCHEMA = "comforge-model-run/v1";
const readPacks = (c) => {
    const found = c.v.readModels(c.root);
    if (!found)
        return { state: "no-models", problem: `there is no ${c.v.MODELS_FILE} in this repository` };
    return found.read.ok
        ? { packs: found.read.packs, bytes: found.bytes }
        : { state: "refused", problem: found.read.problem };
};
const engineOf = (c) => (c.engine ?? c.v.createModelEngine)({
    checkout: c.root,
    ...(c.enginesFile !== undefined && { enginesFile: c.enginesFile }),
});
/** What can be asked here, and which engine would answer. Nothing is started. */
export function listModels(c) {
    const read = readPacks(c);
    const builtIn = c.v.SCOPES.flatMap((scope) => c.v.QUESTIONS[scope].map((q) => ({
        scope,
        model: q.model,
        says: q.says,
        bounds: q.bounds,
    })));
    const base = {
        schema: RUN_SCHEMA,
        action: "list",
        enabled: c.config.verification.engine?.enabled === true,
        file: c.v.MODELS_FILE,
        settings: c.enginesFile ?? c.v.enginesPath(),
        builtIn,
    };
    if ("problem" in read) {
        const none = read.state === "no-models";
        return {
            result: { ...base, state: read.state, detail: read.problem, packs: [] },
            ...(!none && { exit: 4 }),
        };
    }
    const engine = engineOf(c);
    return {
        result: {
            ...base,
            state: "listed",
            packs: read.packs.map((pack) => ({
                ...engine.inspect(pack),
                packDigest: c.v.packDigest(pack),
                models: pack.models.map((m) => ({
                    model: m.id,
                    says: m.says,
                    bounds: m.bounds,
                    guards: Object.keys(m.guards).length,
                })),
            })),
        },
    };
}
/**
 * The digest of each engine's sources, from bytes that the commit has. The description and the configuration
 * are compared by the bytes that were used, not by what stands there a moment later.
 */
function committedSources(c, packs, description) {
    const commit = c.commit();
    if (!commit)
        return { problem: "the files of the commit could not be listed" };
    const known = new Set(commit.paths);
    const differs = (file, bytes) => !known.has(file)
        ? `${file} is not in the commit`
        : commit.holds(file, bytes)
            ? null
            : `${file} differs from the commit; commit or stash first`;
    const first = differs(c.v.MODELS_FILE, description) ?? differs(c.configFile.name, c.configFile.bytes);
    if (first)
        return { problem: first };
    const digests = new Map();
    for (const { engine } of packs) {
        if (digests.has(engine.id))
            continue;
        let files;
        try {
            files = c.v.readSources(c.root, engine.source);
        }
        catch (error) {
            return { problem: error.message };
        }
        const there = new Set(files.map((f) => `${engine.source}/${f.path}`));
        const gone = commit.paths.find((f) => f.startsWith(`${engine.source}/`) &&
            c.v.isSource(f.slice(engine.source.length + 1)) &&
            !there.has(f));
        if (gone)
            return { problem: `${gone} is in the commit and not there` };
        for (const f of files) {
            const problem = differs(`${engine.source}/${f.path}`, f.bytes);
            if (problem)
                return { problem };
        }
        digests.set(engine.id, c.v.sourceDigest(engine.main, files));
    }
    return { digests };
}
export async function checkModels(c, only) {
    const base = { schema: RUN_SCHEMA, action: "check", scope: "consumer", head: c.head };
    const not = (state, detail) => ({
        result: { ...base, advisory: true, state, detail, outcome: "not-run", results: [] },
        exit: 4,
    });
    const chosen = c.config.verification.engine;
    if (!chosen?.enabled)
        return not("disabled", "verification.engine.enabled is not true in comforge.config.json");
    const read = readPacks(c);
    if ("problem" in read)
        return not(read.state, read.problem);
    const all = read.packs.flatMap((pack) => pack.models.map((m) => ({ pack, id: m.id })));
    const missing = (only ?? []).filter((id) => !all.some((m) => m.id === id));
    if (missing.length > 0)
        return not("unknown-model", `${c.v.MODELS_FILE} does not have ${missing.join(", ")}`);
    const asked = all.filter((m) => only === null || only.includes(m.id));
    const packs = [...new Set(asked.map((m) => m.pack))];
    const sources = committedSources(c, packs, read.bytes);
    if ("problem" in sources)
        return not("not-this-commit", sources.problem);
    const limits = c.v.LimitsSchema.parse(chosen.limits ?? {});
    const repository = `${c.config.repository.owner}/${c.config.repository.name}`;
    const engine = engineOf(c);
    const results = [];
    // One model at a time, so that each has the time and the memory that its limits give it.
    for (const { pack, id } of asked) {
        if (c.signal?.aborted)
            return not("cancelled", "it was cancelled before every model was asked");
        const question = { repository, head: c.head, pack, model: id };
        results.push(await engine.verify(question, limits, c.signal));
    }
    // Each answer must be of an engine for exactly the sources that the commit has.
    if (results.some((r) => r.sourceDigest !== sources.digests.get(r.engine.id)))
        return not("not-this-commit", "the sources of an engine changed while it was asked");
    const exit = c.v.modelExitStatus(results);
    return {
        result: {
            ...base,
            advisory: true,
            state: "completed",
            outcome: c.v.modelRunOutcome(results),
            notAsked: all.filter((m) => !asked.includes(m)).map((m) => m.id),
            results,
        },
        ...(exit && { exit }),
    };
}
/** Builds the engine of this repository's models, and says what the owner may register. */
export function buildModels(c, o) {
    const read = readPacks(c);
    if ("problem" in read)
        return fail("usage", read.problem);
    const ids = [...new Set(read.packs.map((p) => p.engine.id))];
    if (o.engine === undefined && ids.length > 1)
        return fail("usage", `name one of the engines: verification build <${ids.join("|")}>`);
    const packs = read.packs.filter((p) => p.engine.id === (o.engine ?? ids[0]));
    if (packs.length === 0)
        return fail("usage", `${c.v.MODELS_FILE} has no engine ${o.engine}`);
    const built = c.v.buildModelEngine({ checkout: c.root, packs, archive: o.archive, out: o.out });
    if (!built.ok)
        return fail("io", built.problem, { reason: "engine-not-built" });
    return {
        result: {
            schema: RUN_SCHEMA,
            action: "build",
            state: "built",
            detail: "nothing is registered: the owner puts this in the file below",
            settings: c.v.enginesPath(),
            registration: { schema: c.v.ENGINES_SCHEMA, engines: [built.registration] },
        },
    };
}
const MARK = { proved: "proved", counterexample: "COUNTEREXAMPLE" };
const within = (bounds) => Object.entries(bounds)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
/** Human rendering; `--json` prints the result itself. */
export function renderModels(result) {
    const lines = [
        `comforge verification ${String(result.action)}: ${String(result.outcome ?? result.state)} (advisory, experimental)`,
    ];
    if (result.detail)
        lines.push(`  ${String(result.detail)}`);
    if (result.action === "build")
        lines.push(`  ${String(result.settings)}:`, JSON.stringify(result.registration, null, 2));
    if (result.action === "list") {
        if (!result.enabled)
            lines.push("  OFF: verification.engine.enabled is not true in comforge.config.json");
        for (const q of result.builtIn)
            lines.push(`  ${q.model} (--scope ${q.scope}): ${q.says}`);
        for (const p of result.packs) {
            lines.push(`  ${p.namespace}, engine ${p.engine}: ${p.state === "registered" ? `registered by the owner (${p.sha256.slice(0, 12)})` : `${p.reason}: ${p.detail}`}`);
            for (const m of p.models)
                lines.push(`    ${m.model}: ${m.says} [${within(m.bounds)}; ${m.guards} guards]`);
        }
    }
    for (const r of (result.action === "check" ? result.results : [])) {
        lines.push(`  ${r.model.id}: ${MARK[r.outcome] ?? r.outcome}${r.reason ? ` (${r.reason})` : ""}`, `    asked: ${r.model.says}`, `    within: ${within(r.model.bounds)}`, `    ${r.states} states, ${r.transitions} transitions${r.complete ? ", all of them" : ", not all"}; ${r.resources.totalMs} ms`, `    engine: ${r.engine.id} ${r.engine.version}, ${r.engine.containment === null ? "not started" : r.engine.containment === "none" ? "NOT CONTAINED" : `contained by ${r.engine.containment}`}`);
        if (r.outcome !== "proved" && r.detail)
            lines.push(`    ${r.detail}`);
        if (r.guards.length > 0) {
            const redundant = r.guards.filter((g) => g.ok && g.expected === "redundant").length;
            const caught = r.guards.filter((g) => g.ok).length - redundant;
            lines.push(`    guards: ${caught} needed, ${redundant} redundant, of ${r.guards.length} as declared`);
        }
        for (const g of r.guards.filter((x) => !x.ok))
            lines.push(`    without ${g.name}: ${g.outcome}${g.property ? ` (${g.property})` : ""}${g.reason ? ` (${g.reason})` : ""}, declared: ${g.expected}`);
        if (r.property)
            lines.push(`    broken: ${r.property}`);
        r.witness.slice(1).forEach((s, i) => {
            lines.push(`    ${i + 1}. ${s.action}`);
        });
    }
    const left = (result.notAsked ?? []);
    if (left.length > 0)
        lines.push(`  not asked: ${left.join(", ")}`);
    return `${lines.join("\n")}\n`;
}
