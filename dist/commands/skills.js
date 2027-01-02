import { mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { planSkillsManifest, skillDirOf } from "../agentAssets.js";
import { fail } from "../errors.js";
import { insideRepository } from "../hooks/install.js";
import { linkIn, present, readText } from "../localState.js";
import { boundedDiff } from "../onboardingPlan.js";
import { parseSkillsManifest, SKILLS, SKILLS_MANIFEST, skillFile, skillState } from "../skills.js";
/**
 * `comforge agent skills status|update|uninstall`: the installed skills against this version's. A
 * skill nobody edited can be updated or removed; an edited one is the owner's, and only a decision
 * that names it changes it. A preview unless `--write`.
 */
export const SKILL_ACTIONS = ["status", "update", "uninstall"];
export function agentSkills(root, o) {
    const named = [...o.keep, ...o.merge, ...o.replace];
    for (const n of named)
        if (!SKILLS.some((s) => s.name === n))
            fail("usage", `${n} is not a Comforge skill`);
    if (new Set(named).size !== named.length)
        fail("usage", "a skill takes one decision: --keep, --merge or --replace");
    const dir = skillDirOf(root, o.client);
    const manifestPath = `${dir}/${SKILLS_MANIFEST}`;
    const manifestText = readText(root, manifestPath);
    const manifest = parseSkillsManifest(manifestText);
    const rows = SKILLS.map((skill) => {
        const rel = `${dir}/${skill.name}/SKILL.md`;
        const text = readText(root, rel);
        const link = linkIn(root, rel);
        const { version, digest, state: read } = skillState(skill, text, manifest);
        // There and not readable is the owner's, not missing.
        const own = read === "missing" && present(root, rel);
        const state = link ? "linked" : own ? "customized" : read;
        const decision = o.replace.includes(skill.name)
            ? "replace"
            : o.merge.includes(skill.name)
                ? "merge"
                : o.keep.includes(skill.name)
                    ? "keep"
                    : null;
        let action = "none";
        if (o.action === "update") {
            if (state === "linked" || state === "newer")
                action = "keep";
            else if (decision === "keep")
                action = "keep";
            else if (state === "missing")
                action = "create";
            else if (state === "stale")
                action = "update";
            else if (state === "customized")
                action =
                    decision === "replace" ? "replace" : decision === "merge" ? "write-beside" : "decide";
        }
        else if (o.action === "uninstall" && state !== "missing")
            action = ["current", "stale"].includes(state) && decision !== "keep" ? "remove" : "keep";
        // Decided on before, and not edited since: it is not asked about again.
        if (action === "decide" &&
            manifest?.kept?.some((k) => k.name === skill.name && k.digest === digest))
            action = "keep";
        return { skill, rel, text, state, version, digest, action };
    });
    const files = [];
    const beside = (rel, version) => `${rel}.comforge-${version}`;
    if (o.write && o.action === "update") {
        for (const r of rows) {
            if (!["create", "update", "replace", "write-beside"].includes(r.action))
                continue;
            const rel = r.action === "write-beside" ? beside(r.rel, r.skill.version) : r.rel;
            // The text beside an edited skill is the owner's from then on: written once, never over it.
            if (r.action === "write-beside" && present(root, rel))
                continue;
            const abs = insideRepository(root, rel);
            mkdirSync(path.dirname(abs), { recursive: true });
            writeFileSync(abs, skillFile(r.skill));
            files.push(rel);
        }
        const decided = rows
            .filter((r) => r.state === "customized" && r.digest && o.keep.includes(r.skill.name))
            .map((r) => ({ name: r.skill.name, digest: r.digest }));
        const ours = rows.filter((r) => r.state === "current" || ["create", "update", "replace"].includes(r.action));
        if ((ours.length > 0 || decided.length > 0) && !linkIn(root, manifestPath)) {
            const next = planSkillsManifest(root, dir, ours.map((r) => r.skill.name), decided);
            if (next.text !== null) {
                writeFileSync(insideRepository(root, next.path), next.text);
                files.push(next.path);
            }
        }
    }
    if (o.write && o.action === "uninstall") {
        for (const r of rows)
            if (r.action === "remove") {
                rmSync(insideRepository(root, r.rel));
                files.push(r.rel);
                try {
                    rmdirSync(path.join(root, path.dirname(r.rel))); // only when nothing else is in it
                }
                catch { }
            }
        if (manifest &&
            !linkIn(root, manifestPath) &&
            rows.every((r) => ["remove", "none"].includes(r.action))) {
            rmSync(insideRepository(root, manifestPath));
            files.push(manifestPath);
        }
    }
    const undecided = rows.filter((r) => r.action === "decide").map((r) => r.skill.name);
    const stale = rows.filter((r) => r.state === "stale" || r.state === "missing");
    return {
        result: {
            schema: "comforge-agent-skills/v1",
            action: o.action,
            client: o.client,
            directory: dir,
            manifest: manifestText === null ? "absent" : manifest ? "present" : "invalid",
            written: files.length > 0,
            files,
            skills: rows.map((r) => ({
                name: r.skill.name,
                state: r.state,
                installedVersion: r.version,
                version: r.skill.version,
                digest: r.digest,
                ...(o.action === "status" ? {} : { action: r.action }),
                ...(o.action === "update" &&
                    ["update", "replace", "decide", "write-beside"].includes(r.action)
                    ? { diff: boundedDiff(r.text, skillFile(r.skill), 6000) }
                    : {}),
                ...(r.action === "write-beside" ? { beside: beside(r.rel, r.skill.version) } : {}),
            })),
            next: [
                ...(o.action === "status" && stale.length > 0
                    ? [`comforge agent skills update --client ${o.client} (a preview without --write)`]
                    : []),
                ...(o.action === "status" && rows.some((r) => r.state === "customized")
                    ? [
                        "an edited skill stays as it is until you decide: update with --keep, --merge or --replace NAME",
                    ]
                    : []),
                ...(undecided.length > 0
                    ? [
                        `edited here, kept until you decide: ${undecided.join(", ")} (--keep, --merge or --replace NAME)`,
                    ]
                    : []),
                ...(o.action !== "status" &&
                    !o.write &&
                    rows.some((r) => !["none", "keep", "decide"].includes(r.action))
                    ? ["review the changes, then rerun with --write"]
                    : []),
                ...rows
                    .filter((r) => r.state === "customized" && !r.digest)
                    .map((r) => `${r.rel} cannot be read: it is kept, and a decision about it is not remembered`),
                ...(files.length > 0 ? ["review the files like code and commit them"] : []),
            ],
        },
    };
}
