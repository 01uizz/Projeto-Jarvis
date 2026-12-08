/**
 * Camada de dados local do JARVIS (independente de plataforma: nada aqui importa Capacitor, Tauri ou node:*).
 * Cada plataforma fornece um adaptador de `Database`:
 *   Android  → @capacitor-community/sqlite     Navegador → SQLite WASM (OPFS)
 *   Desktop  → SQLite via Tauri                 Node (servidor/testes) → server/db/nodeSqlite.ts
 */
export type SqlValue = string | number | null;
export type SqlParams = SqlValue[];
export type Row = Record<string, unknown>;

export interface Database {
  /** Executa um ou mais comandos sem parâmetros (DDL, PRAGMA, scripts de migração). */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>;
  all<T = Row>(sql: string, params?: SqlParams): Promise<T[]>;
  get<T = Row>(sql: string, params?: SqlParams): Promise<T | null>;
  /** Roda `fn` numa transação; se lançar erro, desfaz tudo. Chamadas aninhadas viram savepoints. */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export type ColumnType = "text" | "int" | "real" | "bool" | "json";

export interface TableSpec {
  /** Colunas além das comuns de sincronização (id, user_id, created_at, updated_at, deleted_at, rev, origin_device_id). */
  columns: Record<string, ColumnType>;
  /** Conjuntos de colunas com valor único por usuário (ignorando linhas excluídas). */
  unique?: string[][];
  indexes?: string[][];
  /** Tabela só de acréscimo (histórico): nunca é editada nem apagada. */
  appendOnly?: boolean;
  /** Dados globais do servidor (ex.: versões do app): sem dono, somente leitura no cliente. */
  global?: boolean;
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export interface RepoContext {
  userId: () => string;
  deviceId: () => string;
  now?: () => string;
  uuid?: () => string;
}
