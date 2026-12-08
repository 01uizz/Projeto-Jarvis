import type { Database, Row, SqlParams } from "../types";

/** Subconjunto do @sqlite.org/sqlite-wasm usado aqui. */
interface Oo1Db {
  pointer: number;
  exec(o: { sql: string; bind?: unknown[]; rowMode?: "object"; returnValue?: "resultRows"; }): unknown;
  changes(): number;
  close(): void;
}
interface Sqlite3 {
  oo1: { DB: new (file: string, mode?: string) => Oo1Db };
  capi: { sqlite3_js_db_export(p: number): Uint8Array; sqlite3_deserialize(p: number, schema: string, data: number, size: number, max: number, flags: number): number; SQLITE_DESERIALIZE_FREEONCLOSE: number; SQLITE_DESERIALIZE_RESIZEABLE: number };
  wasm: { allocFromTypedArray(b: Uint8Array): number };
}

const IDB_NAME = "jarvis-sqlite";
const STORE = "files";

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = fn(open.result.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    };
  });
}

/**
 * Banco local no navegador/PWA/desktop (WebView): SQLite em WASM, em memória, com o arquivo inteiro
 * gravado no IndexedDB depois de cada transação confirmada. Serve para dados pessoais de tamanho
 * moderado. Não testado em navegador real nesta versão.
 */
export async function openWebDatabase(name = "jarvis"): Promise<Database> {
  const init = (await import("@sqlite.org/sqlite-wasm")) as unknown as { default: () => Promise<Sqlite3> };
  const sqlite3 = await init.default();
  const raw = new sqlite3.oo1.DB(":memory:", "c");

  const saved = (await idb("readonly", (s) => s.get(name))) as Uint8Array | undefined;
  if (saved && saved.length) {
    const p = sqlite3.wasm.allocFromTypedArray(saved);
    const rc = sqlite3.capi.sqlite3_deserialize(raw.pointer, "main", p, saved.length, saved.length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE);
    if (rc !== 0) throw new Error("Não consegui abrir o banco local salvo neste navegador.");
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const persistNow = async () => {
    saveTimer = null;
    const bytes = sqlite3.capi.sqlite3_js_db_export(raw.pointer);
    await idb("readwrite", (s) => s.put(bytes, name));
  };
  const schedule = () => {
    if (!saveTimer) saveTimer = setTimeout(() => void persistNow(), 300);
  };

  let depth = 0;
  const rows = (sql: string, p?: SqlParams) => raw.exec({ sql, bind: (p ?? []) as unknown[], rowMode: "object", returnValue: "resultRows" }) as Row[];
  const db: Database = {
    async exec(sql) {
      raw.exec({ sql });
      schedule();
    },
    async run(sql, p) {
      raw.exec({ sql, bind: (p ?? []) as unknown[] });
      schedule();
      return { changes: raw.changes() };
    },
    async all<T = Row>(sql: string, p?: SqlParams) {
      return rows(sql, p) as T[];
    },
    async get<T = Row>(sql: string, p?: SqlParams) {
      return (rows(sql, p)[0] as T | undefined) ?? null;
    },
    async transaction<T>(fn: () => Promise<T>) {
      const sp = `sp${depth}`;
      raw.exec({ sql: depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${sp}` });
      depth++;
      try {
        const out = await fn();
        depth--;
        raw.exec({ sql: depth === 0 ? "COMMIT" : `RELEASE ${sp}` });
        schedule();
        return out;
      } catch (e) {
        depth--;
        try { raw.exec({ sql: depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}` }); } catch { /* já desfeito */ }
        throw e;
      }
    },
    async close() {
      if (saveTimer) clearTimeout(saveTimer);
      await persistNow();
      raw.close();
    },
  };
  if (typeof window !== "undefined") window.addEventListener("pagehide", () => { if (saveTimer) void persistNow(); });
  return db;
}
