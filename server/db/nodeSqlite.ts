import { DatabaseSync } from "node:sqlite";
import type { Database, Row, SqlParams } from "../../src/data/types";

/** Adaptador de `Database` sobre o SQLite embutido do Node (servidor e testes). Não entra no pacote do app. */
export function openNodeDatabase(path = ":memory:"): Database {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  let depth = 0;
  const bind = (p?: SqlParams) => (p ?? []) as Array<string | number | null>;
  const db: Database = {
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params) {
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: Number(r.changes) };
    },
    async all<T = Row>(sql: string, params?: SqlParams) {
      return raw.prepare(sql).all(...bind(params)) as T[];
    },
    async get<T = Row>(sql: string, params?: SqlParams) {
      return (raw.prepare(sql).get(...bind(params)) as T | undefined) ?? null;
    },
    async transaction<T>(fn: () => Promise<T>) {
      const name = `sp${depth}`;
      raw.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
      depth++;
      try {
        const out = await fn();
        depth--;
        raw.exec(depth === 0 ? "COMMIT" : `RELEASE ${name}`);
        return out;
      } catch (e) {
        depth--;
        raw.exec(depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
        throw e;
      }
    },
    async close() {
      raw.close();
    },
  };
  return db;
}
