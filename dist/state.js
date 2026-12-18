import path from "node:path";
import { isLedgerError, LedgerError } from "@comforge/ledger";
import { createFileLedger } from "@comforge/ledger/file";
import { CliError, fail } from "./errors.js";
/**
 * Local state, outside every committed artifact: `<git common dir>/comforge/`. Each
 * initiative is one versioned record in the `initiatives` namespace of a @comforge/ledger
 * file ledger, so concurrent commands on one machine update it by compare-and-swap and a
 * crash leaves the last complete version. The GitHub write ledger lives beside it, in the
 * namespace the trusted configuration names. Nothing here is a credential.
 */
export const INITIATIVE_SCHEMA = "comforge-initiative/v1";
const INDEX_ID = "comforge-initiative-index";
/**
 * cli 0.24.0 (issue #175, owner revision 2, R9): what refused or failed lifecycle actions an
 * initiative met, kept apart from the initiative's own record (which a refusal never changes).
 * Closed codes only: the command, the error code and the outcome, with when and how often. No
 * message, detail or anything the caller supplied. Bounded; a repeat of the same kind is counted.
 */
export const AUDIT_SCHEMA = "comforge-initiative-audit/v1";
export const MAX_AUDIT_ENTRIES = 100;
const auditId = (id) => `audit.${id}`;
export const stateDir = (commonDir) => path.join(commonDir, "comforge");
function wrap(run) {
    return run().catch((error) => {
        if (error instanceof CliError)
            throw error;
        if (isLedgerError(error))
            throw new CliError("ledger", `local state is unusable: ${error.message}`, {
                code: error.code,
                ...error.detail,
            });
        throw error;
    });
}
export function openState(commonDir) {
    const ledger = createFileLedger({
        directory: stateDir(commonDir),
        namespace: "initiatives",
        validate: (record) => {
            if (record.schema !== INITIATIVE_SCHEMA &&
                record.schema !== "comforge-initiative-index/v1" &&
                record.schema !== AUDIT_SCHEMA)
                throw new LedgerError("foreign", "not a comforge initiative record");
        },
    });
    return stateStoreOn(ledger);
}
/** The initiative store over any @comforge/ledger: the file ledger above, or an injected one. */
export function stateStoreOn(ledger) {
    const getInitiative = async (id) => {
        const record = await ledger.get(id);
        if (record && record.schema !== INITIATIVE_SCHEMA)
            fail("ledger", `${id} is not an initiative record`);
        return record;
    };
    const addToIndex = async (id) => {
        for (let attempt = 0; attempt < 16; attempt++) {
            const index = (await ledger.get(INDEX_ID));
            if (!index) {
                const created = {
                    schema: "comforge-initiative-index/v1",
                    operationId: INDEX_ID,
                    version: 1,
                    ids: [id],
                };
                if (await ledger.create(created))
                    return;
                continue;
            }
            if (index.ids.includes(id))
                return;
            const next = {
                ...index,
                version: index.version + 1,
                ids: [...index.ids, id].sort(),
            };
            if (await ledger.replace(INDEX_ID, index.version, next))
                return;
        }
        fail("ledger", "the initiative index is changing too fast; rerun");
    };
    return {
        get: (id) => wrap(() => getInitiative(id)),
        create: (fields, id) => wrap(async () => {
            const record = {
                ...fields,
                schema: INITIATIVE_SCHEMA,
                operationId: id,
                version: 1,
            };
            if (!(await ledger.create(record)))
                fail("conflict", `${id} already has local state`, { initiative: id });
            await addToIndex(id);
            return record;
        }),
        update: (id, change) => wrap(async () => {
            for (let attempt = 0; attempt < 16; attempt++) {
                const current = await getInitiative(id);
                if (!current)
                    fail("not-found", `${id} has no local state; run comforge start`);
                const next = structuredClone(current);
                change(next);
                next.version = current.version + 1;
                next.operationId = id;
                next.schema = INITIATIVE_SCHEMA;
                if (await ledger.replace(id, current.version, next))
                    return next;
            }
            return fail("ledger", `${id} is changing too fast; rerun`);
        }),
        list: () => wrap(async () => {
            const index = (await ledger.get(INDEX_ID));
            const records = await Promise.all((index?.ids ?? []).map((id) => getInitiative(id)));
            return records.filter((r) => r !== null);
        }),
        audit: (id) => wrap(async () => {
            const r = (await ledger.get(auditId(id)));
            return r?.schema === AUDIT_SCHEMA ? r.entries : [];
        }),
        recordAudit: (id, entry) => wrap(async () => {
            // Only for an initiative that exists: an unknown id stores nothing and says nothing.
            if (!(await getInitiative(id)))
                return;
            for (let attempt = 0; attempt < 16; attempt++) {
                const current = (await ledger.get(auditId(id)));
                const entries = [...(current?.entries ?? [])];
                const last = entries.at(-1);
                if (last &&
                    last.command === entry.command &&
                    last.code === entry.code &&
                    last.outcome === entry.outcome &&
                    Date.parse(entry.at) - Date.parse(last.lastAt) < 60_000)
                    entries[entries.length - 1] = { ...last, lastAt: entry.at, count: last.count + 1 };
                else
                    entries.push({ ...entry, lastAt: entry.at, count: 1 });
                const next = {
                    schema: AUDIT_SCHEMA,
                    operationId: auditId(id),
                    version: (current?.version ?? 0) + 1,
                    initiative: id,
                    entries: entries.slice(-MAX_AUDIT_ENTRIES),
                };
                if (current
                    ? await ledger.replace(auditId(id), current.version, next)
                    : await ledger.create(next))
                    return;
            }
        }),
    };
}
export const nowIso = (now) => new Date(now).toISOString();
