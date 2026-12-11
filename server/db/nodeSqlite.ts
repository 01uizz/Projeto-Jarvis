import { DatabaseSync } from "node:sqlite";
import type { Database, Row, SqlParams } from "../../src/data/types";

/** Adaptador de `Database` sobre o SQLite embutido do Node (servidor e testes). Não entra no pacote do app. */
export function openNodeDatabase(path = ":memory:"): Database {
  const raw = new DatabaseSync(path);
  let chain: Promise<void> = Promise.resolve();
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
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
      // Uma transação por vez (a conexão é única). Chamadas concorrentes esperam a sua vez; não há transação aninhada.
      const run = chain.then(async () => {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const out = await fn();
          raw.exec("COMMIT");
          return out;
        } catch (e) {
          try { raw.exec("ROLLBACK"); } catch { /* já desfeito */ }
          throw e;
        }
      });
      chain = run.then(() => undefined, () => undefined);
      return run;
    },
    async close() {
      raw.close();
    },
  };
  return db;
}
