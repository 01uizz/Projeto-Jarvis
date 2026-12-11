import { COMMON_COLUMNS, SYNC_TABLES } from "./schema";
import type { ColumnType, Database, RepoContext, Row, SqlParams, SqlValue, TableSpec } from "./types";

/** Linha como a aplicação a vê: JSON já convertido, booleanos como boolean. */
export type Rec = Row & { id: string; user_id: string; created_at: string; updated_at: string; deleted_at: string | null; rev: number };

export interface ListOptions {
  where?: Record<string, SqlValue | boolean>;
  /** Fragmento SQL extra (só com constantes do código; valores vão em `params`). Ex.: "due_at < ?" */
  raw?: { sql: string; params: SqlParams };
  orderBy?: string;
  desc?: boolean;
  limit?: number;
  includeDeleted?: boolean;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`Identificador inválido: ${s}`);
  return s;
};

export class RepoError extends Error {
  constructor(message: string, readonly code: "not_found" | "forbidden" | "readonly" | "invalid") {
    super(message);
  }
}

export function toDb(type: ColumnType, v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (type === "bool") return v ? 1 : 0;
  if (type === "json") return typeof v === "string" ? v : JSON.stringify(v);
  if (type === "int" || type === "real") {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new RepoError(`Valor numérico inválido: ${String(v)}`, "invalid");
    return type === "int" ? Math.trunc(n) : n;
  }
  return String(v);
}

function fromDb(type: ColumnType, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (type === "bool") return v === 1 || v === true || v === "1";
  if (type === "json") {
    try {
      return typeof v === "string" ? JSON.parse(v) : v;
    } catch {
      return null;
    }
  }
  return v;
}

export function rowFromDb(spec: TableSpec, raw: Row): Rec {
  const out: Row = {};
  for (const c of COMMON_COLUMNS) out[c] = raw[c] ?? null;
  for (const [c, t] of Object.entries(spec.columns)) out[c] = fromDb(t, raw[c]);
  return out as Rec;
}

/**
 * Repositório genérico de uma tabela sincronizável. Toda escrita local, na MESMA transação:
 * grava a linha (rev+1, updated_at) e coloca a operação na fila de sincronização.
 * Nada aqui fala com a rede.
 */
export class Repo {
  readonly spec: TableSpec;
  private nested = false;
  /** Use quando quem chama já abriu a transação (evita transação aninhada). */
  asNested(): this {
    this.nested = true;
    return this;
  }
  private tx<T>(fn: () => Promise<T>): Promise<T> {
    return this.nested ? fn() : this.db.transaction(fn);
  }
  constructor(private db: Database, readonly table: string, private ctx: RepoContext) {
    const spec = SYNC_TABLES[table];
    if (!spec) throw new Error(`Tabela desconhecida: ${table}`);
    ident(table);
    this.spec = spec;
  }

  private now() {
    return (this.ctx.now ?? (() => new Date().toISOString()))();
  }
  private uuid() {
    return (this.ctx.uuid ?? (() => crypto.randomUUID()))();
  }
  private assertWritable() {
    if (this.spec.global) throw new RepoError(`${this.table} é somente leitura no aparelho.`, "readonly");
  }

  /** `changed` lista só as colunas alteradas nesta operação: o servidor mescla por campo. */
  private async enqueue(row: Rec, op: "upsert" | "delete", baseRev: number, changed: string[]) {
    await this.db.run("INSERT INTO sync_outbox (op_id, table_name, row_id, op, data, base_rev, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [this.uuid(), this.table, row.id, op, JSON.stringify({ ...row, _changed: changed }), baseRev, this.now()]);
  }

  async get(id: string, opts: { includeDeleted?: boolean } = {}): Promise<Rec | null> {
    const raw = await this.db.get<Row>(`SELECT * FROM ${this.table} WHERE id = ? AND user_id = ?${opts.includeDeleted ? "" : " AND deleted_at IS NULL"}`, [id, this.ctx.userId()]);
    return raw ? rowFromDb(this.spec, raw) : null;
  }

  async list(o: ListOptions = {}): Promise<Rec[]> {
    const where: string[] = ["user_id = ?"];
    const params: SqlParams = [this.ctx.userId()];
    if (!o.includeDeleted) where.push("deleted_at IS NULL");
    for (const [k, v] of Object.entries(o.where ?? {})) {
      const col = ident(k);
      const type = this.spec.columns[col] ?? "text";
      if (v === null) where.push(`${col} IS NULL`);
      else {
        where.push(`${col} = ?`);
        params.push(toDb(type, v));
      }
    }
    if (o.raw) {
      where.push(`(${o.raw.sql})`);
      params.push(...o.raw.params);
    }
    const order = o.orderBy ? ` ORDER BY ${ident(o.orderBy)} ${o.desc ? "DESC" : "ASC"}` : " ORDER BY created_at ASC";
    const limit = o.limit ? ` LIMIT ${Math.max(1, Math.trunc(o.limit))}` : "";
    const rows = await this.db.all<Row>(`SELECT * FROM ${this.table} WHERE ${where.join(" AND ")}${order}${limit}`, params);
    return rows.map((r) => rowFromDb(this.spec, r));
  }

  async insert(data: Record<string, unknown>, opts: { id?: string } = {}): Promise<Rec> {
    this.assertWritable();
    return this.tx(async () => {
      const ts = this.now();
      const id = opts.id ?? this.uuid();
      const cols = ["id", "user_id", "created_at", "updated_at", "rev", "origin_device_id"];
      const vals: SqlValue[] = [id, this.ctx.userId(), ts, ts, 1, this.ctx.deviceId()];
      for (const [k, v] of Object.entries(data)) {
        if ((COMMON_COLUMNS as readonly string[]).includes(k)) continue;
        const type = this.spec.columns[k];
        if (!type) throw new RepoError(`Coluna desconhecida em ${this.table}: ${k}`, "invalid");
        cols.push(ident(k));
        vals.push(toDb(type, v));
      }
      await this.db.run(`INSERT INTO ${this.table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, vals);
      const row = (await this.get(id))!;
      await this.enqueue(row, "upsert", 0, Object.keys(data).filter((k) => !(COMMON_COLUMNS as readonly string[]).includes(k)));
      return row;
    });
  }

  async update(id: string, patch: Record<string, unknown>): Promise<Rec> {
    this.assertWritable();
    if (this.spec.appendOnly && this.table !== "messages") throw new RepoError(`${this.table} é histórico: só aceita novos registros.`, "readonly");
    return this.tx(async () => {
      const cur = await this.get(id);
      if (!cur) throw new RepoError(`Registro não encontrado em ${this.table}.`, "not_found");
      const sets: string[] = ["updated_at = ?", "rev = rev + 1", "origin_device_id = ?"];
      const vals: SqlValue[] = [this.now(), this.ctx.deviceId()];
      for (const [k, v] of Object.entries(patch)) {
        if ((COMMON_COLUMNS as readonly string[]).includes(k)) continue;
        const type = this.spec.columns[k];
        if (!type) throw new RepoError(`Coluna desconhecida em ${this.table}: ${k}`, "invalid");
        sets.push(`${ident(k)} = ?`);
        vals.push(toDb(type, v));
      }
      await this.db.run(`UPDATE ${this.table} SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [...vals, id, this.ctx.userId()]);
      const row = (await this.get(id))!;
      await this.enqueue(row, "upsert", cur.rev, Object.keys(patch).filter((k) => !(COMMON_COLUMNS as readonly string[]).includes(k)));
      return row;
    });
  }

  /** Exclusão lógica: a linha fica (para sincronizar a exclusão) mas some das listagens. */
  async softDelete(id: string): Promise<void> {
    this.assertWritable();
    if (this.spec.appendOnly) throw new RepoError(`${this.table} é histórico e não pode ser apagado.`, "readonly");
    await this.tx(async () => {
      const cur = await this.get(id);
      if (!cur) throw new RepoError(`Registro não encontrado em ${this.table}.`, "not_found");
      const ts = this.now();
      await this.db.run(`UPDATE ${this.table} SET deleted_at = ?, updated_at = ?, rev = rev + 1, origin_device_id = ? WHERE id = ? AND user_id = ?`, [ts, ts, this.ctx.deviceId(), id, this.ctx.userId()]);
      const row = (await this.get(id, { includeDeleted: true }))!;
      await this.enqueue(row, "delete", cur.rev, ["deleted_at"]);
    });
  }

  /** Cria ou atualiza a linha que tem `match` (ex.: {permission:"tasks"}); equivale ao upsert que o app já fazia. */
  async upsertBy(match: Record<string, SqlValue | boolean>, data: Record<string, unknown>): Promise<Rec> {
    const found = (await this.list({ where: match, limit: 1 }))[0];
    return found ? this.update(found.id, data) : this.insert({ ...match, ...data });
  }
}
