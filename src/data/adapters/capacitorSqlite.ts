import type { Database, Row, SqlParams } from "../types";

/** Subconjunto do plugin @capacitor-community/sqlite que usamos (tipado aqui para o app não depender dos tipos do plugin). */
interface PluginConn {
  open(): Promise<void>;
  close(): Promise<void>;
  execute(sql: string, transaction?: boolean): Promise<unknown>;
  run(sql: string, values?: unknown[], transaction?: boolean): Promise<{ changes?: { changes?: number } }>;
  query(sql: string, values?: unknown[]): Promise<{ values?: Row[] }>;
  beginTransaction(): Promise<unknown>;
  commitTransaction(): Promise<unknown>;
  rollbackTransaction(): Promise<unknown>;
}
interface PluginModule {
  CapacitorSQLite: unknown;
  SQLiteConnection: new (p: unknown) => {
    createConnection(name: string, encrypted: boolean, mode: string, version: number, readonly: boolean): Promise<PluginConn>;
    checkConnectionsConsistency(): Promise<{ result?: boolean }>;
    isConnection(name: string, readonly: boolean): Promise<{ result?: boolean }>;
    retrieveConnection(name: string, readonly: boolean): Promise<PluginConn>;
  };
}

/** Banco local no Android (SQLite nativo). Não testado em aparelho real nesta versão. */
export async function openCapacitorDatabase(name = "jarvis"): Promise<Database> {
  const mod = (await import("@capacitor-community/sqlite")) as unknown as PluginModule;
  const sqlite = new mod.SQLiteConnection(mod.CapacitorSQLite);
  let conn: PluginConn;
  const existing = await sqlite.isConnection(name, false).catch(() => ({ result: false }));
  conn = existing.result ? await sqlite.retrieveConnection(name, false) : await sqlite.createConnection(name, false, "no-encryption", 1, false);
  await conn.open();
  await conn.execute("PRAGMA foreign_keys = OFF;", false).catch(() => undefined);

  let chain: Promise<void> = Promise.resolve();
  const params = (p?: SqlParams) => (p ?? []) as unknown[];
  const db: Database = {
    async exec(sql) {
      await conn.execute(sql, false);
    },
    async run(sql, p) {
      const r = await conn.run(sql, params(p), false);
      return { changes: r.changes?.changes ?? 0 };
    },
    async all<T = Row>(sql: string, p?: SqlParams) {
      return ((await conn.query(sql, params(p))).values ?? []) as T[];
    },
    async get<T = Row>(sql: string, p?: SqlParams) {
      return (((await conn.query(sql, params(p))).values ?? [])[0] as T | undefined) ?? null;
    },
    async transaction<T>(fn: () => Promise<T>) {
      // Uma transação por vez (conexão única). Chamadas concorrentes esperam a sua vez; não há transação aninhada.
      const run = chain.then(async () => {
        await conn.beginTransaction();
        try {
          const out = await fn();
          await conn.commitTransaction();
          return out;
        } catch (e) {
          await conn.rollbackTransaction().catch(() => undefined);
          throw e;
        }
      });
      chain = run.then(() => undefined, () => undefined);
      return run;
    },
    async close() {
      await conn.close();
    },
  };
  return db;
}
