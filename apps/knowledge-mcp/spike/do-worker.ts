import { DurableObject } from "cloudflare:workers";
export class Probe extends DurableObject {
  probe() {
    const sql = (this.ctx.storage as any).sql;
    const out: Record<string, unknown> = {};
    const t = (k: string, f: () => unknown) => {
      try {
        out[k] = f();
      } catch (e: any) {
        out[k] = "ERR " + String(e?.message ?? e).slice(0, 200);
      }
    };
    t("version", () => sql.exec("SELECT sqlite_version() AS v").one().v);
    t("fts5", () => {
      sql.exec(
        "CREATE VIRTUAL TABLE IF NOT EXISTS p USING fts5(body, tokenize = \"porter unicode61 remove_diacritics 2 tokenchars '_'\")",
      );
      return "ok";
    });
    t("ftsQuery", () => {
      sql.exec("INSERT INTO p(body) VALUES ('knowledge bundles are verified')");
      return sql.exec("SELECT rowid, bm25(p) AS s FROM p WHERE p MATCH 'knowledg*' ").toArray();
    });
    t("quickCheck", () => sql.exec("PRAGMA quick_check").toArray());
    t("queryOnly", () => sql.exec("PRAGMA query_only = ON").toArray());
    t("multi", () =>
      sql.exec("CREATE TABLE IF NOT EXISTS a(x); CREATE TABLE IF NOT EXISTS b(y);").toArray(),
    );
    t("txn", () => sql.exec("BEGIN IMMEDIATE").toArray());
    t("vacuum", () => sql.exec("VACUUM INTO '/tmp/x'").toArray());
    t("savepoint", () => sql.exec("SAVEPOINT s1").toArray());
    t("tempTable", () => sql.exec("CREATE TEMP TABLE tt(x)").toArray());
    t("databaseSize", () => sql.databaseSize);
    return out;
  }
}
export default {
  async fetch(req: Request, env: any) {
    const stub = env.PROBE.get(env.PROBE.idFromName("x"));
    return Response.json(await stub.probe());
  },
};
