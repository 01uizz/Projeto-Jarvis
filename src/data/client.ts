import { COMMON_COLUMNS, SYNC_TABLES } from "./schema";
import { Repo, RepoError, rowFromDb, toDb, type Rec } from "./repo";
import type { Database, RepoContext, Row, SqlParams, SqlValue } from "./types";

export interface DataError { message: string; code: string; details?: string }
export interface DataResult<T = any> { data: T; error: DataError | null; count?: number | null }

type Filter = { col: string; op: "eq" | "neq" | "in" | "is" | "lt" | "lte" | "gt" | "gte" | "ilike"; val: unknown };
const IDENT = /^[a-z_][a-z0-9_]*$/;

function toError(e: unknown): DataError {
  if (e instanceof RepoError) return { message: e.message, code: e.code === "not_found" ? "PGRST116" : e.code === "readonly" || e.code === "forbidden" ? "42501" : "22023" };
  const msg = e instanceof Error ? e.message : String(e);
  if (/UNIQUE constraint failed/i.test(msg)) return { message: "Registro duplicado.", code: "23505", details: msg };
  if (/NOT NULL constraint failed/i.test(msg)) return { message: "Campo obrigatório ausente.", code: "23502", details: msg };
  if (/no such column|no such table/i.test(msg)) return { message: msg, code: "42703" };
  return { message: msg, code: "XX000" };
}

/**
 * Interface de consulta encadeada (from/select/eq/insert/update/delete/upsert) sobre o banco LOCAL.
 * Existe para que os serviços e o Action Engine, que recebem o cliente por injeção, rodem sobre SQLite
 * sem reescrever cada chamada. Toda escrita passa pelo `Repo` (rev, exclusão lógica e fila de sincronização).
 */
export class DataClient {
  constructor(private db: Database, private ctx: RepoContext) {}
  /** Banco bruto (diagnóstico e manutenção). Escritas de dados devem passar por `from()`. */
  get database(): Database {
    return this.db;
  }
  get userId(): string {
    return this.ctx.userId();
  }
  from(table: string) {
    return new QueryBuilder(this.db, this.ctx, table);
  }
}

class QueryBuilder implements PromiseLike<DataResult> {
  private mode: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private cols = "*";
  private filters: Filter[] = [];
  private orders: Array<{ col: string; asc: boolean; nullsFirst?: boolean }> = [];
  private lim?: number;
  private payload: any;
  private onConflict?: string;
  private returning = false;
  private single_: "none" | "one" | "maybe" = "none";
  private countMode = false;
  private head = false;

  constructor(private db: Database, private ctx: RepoContext, private table: string) {}

  select(cols = "*", opts?: { count?: string; head?: boolean }) {
    if (this.mode === "select") this.cols = cols;
    else this.returning = true, (this.cols = cols);
    if (opts?.count) this.countMode = true;
    if (opts?.head) this.head = true;
    return this;
  }
  insert(v: unknown) { this.mode = "insert"; this.payload = v; return this; }
  update(v: unknown) { this.mode = "update"; this.payload = v; return this; }
  delete() { this.mode = "delete"; return this; }
  upsert(v: unknown, o?: { onConflict?: string }) { this.mode = "upsert"; this.payload = v; this.onConflict = o?.onConflict; return this; }
  eq(col: string, val: unknown) { this.filters.push({ col, op: "eq", val }); return this; }
  neq(col: string, val: unknown) { this.filters.push({ col, op: "neq", val }); return this; }
  in(col: string, val: unknown[]) { this.filters.push({ col, op: "in", val }); return this; }
  is(col: string, val: unknown) { this.filters.push({ col, op: "is", val }); return this; }
  lt(col: string, val: unknown) { this.filters.push({ col, op: "lt", val }); return this; }
  lte(col: string, val: unknown) { this.filters.push({ col, op: "lte", val }); return this; }
  gt(col: string, val: unknown) { this.filters.push({ col, op: "gt", val }); return this; }
  gte(col: string, val: unknown) { this.filters.push({ col, op: "gte", val }); return this; }
  ilike(col: string, val: string) { this.filters.push({ col, op: "ilike", val }); return this; }
  order(col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) { this.orders.push({ col, asc: o?.ascending !== false, nullsFirst: o?.nullsFirst }); return this; }
  limit(n: number) { this.lim = n; return this; }
  single() { this.single_ = "one"; return this; }
  maybeSingle() { this.single_ = "maybe"; return this; }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  then<A = DataResult, B = never>(ok?: ((v: DataResult) => A | PromiseLike<A>) | null, bad?: ((r: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.run().then(ok, bad);
  }

  private spec() {
    const s = SYNC_TABLES[this.table];
    if (!s) throw new RepoError(`Tabela desconhecida: ${this.table}`, "invalid");
    return s;
  }
  private colType(col: string) {
    if (!IDENT.test(col)) throw new RepoError(`Coluna inválida: ${col}`, "invalid");
    if ((COMMON_COLUMNS as readonly string[]).includes(col)) return "text" as const;
    const t = this.spec().columns[col];
    if (!t) throw new RepoError(`Coluna desconhecida em ${this.table}: ${col}`, "invalid");
    return t === "bool" ? ("bool" as const) : t;
  }

  private where(): { sql: string; params: SqlParams } {
    const spec = this.spec();
    const parts = ["deleted_at IS NULL"];
    const params: SqlParams = [];
    if (!spec.global) { parts.push("user_id = ?"); params.push(this.ctx.userId()); }
    const sqlOp = { eq: "=", neq: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=" } as const;
    for (const f of this.filters) {
      const type = this.colType(f.col);
      if (f.op === "is") parts.push(`${f.col} IS ${f.val === null ? "NULL" : f.val ? "NOT NULL" : "NULL"}`);
      else if (f.op === "in") {
        const list = (f.val as unknown[]).map((v) => toDb(type, v));
        if (!list.length) parts.push("0");
        else { parts.push(`${f.col} IN (${list.map(() => "?").join(",")})`); params.push(...list); }
      } else if (f.op === "ilike") { parts.push(`${f.col} LIKE ? ESCAPE '\\'`); params.push(String(f.val)); }
      else if (f.val === null) parts.push(f.op === "eq" ? `${f.col} IS NULL` : f.op === "neq" ? `${f.col} IS NOT NULL` : "0");
      else { parts.push(`${f.col} ${sqlOp[f.op]} ?`); params.push(toDb(type, f.val)); }
    }
    return { sql: parts.join(" AND "), params };
  }

  private project(rows: Rec[]): Row[] {
    if (this.cols.trim() === "*" || !this.cols.trim()) return rows;
    const names = this.cols.split(",").map((c) => c.trim()).filter(Boolean);
    for (const n of names) this.colType(n);
    return rows.map((r) => Object.fromEntries(names.map((n) => [n, (r as Row)[n] ?? null])));
  }

  private async selectRows(): Promise<Rec[]> {
    const w = this.where();
    const order = this.orders.length
      ? " ORDER BY " + this.orders.map((o) => {
          this.colType(o.col);
          const nulls = o.nullsFirst === undefined ? "" : `(${o.col} IS NULL) ${o.nullsFirst ? "DESC" : "ASC"}, `;
          return `${nulls}${o.col} ${o.asc ? "ASC" : "DESC"}`;
        }).join(", ")
      : " ORDER BY created_at ASC";
    const lim = this.lim !== undefined ? ` LIMIT ${Math.max(0, Math.trunc(this.lim))}` : "";
    const raw = await this.db.all<Row>(`SELECT * FROM ${this.table} WHERE ${w.sql}${order}${lim}`, w.params);
    const spec = this.spec();
    return raw.map((r) => rowFromDb(spec, r));
  }

  private shape(rows: Row[]): DataResult {
    if (this.single_ === "none") return { data: rows, error: null };
    if (rows.length === 1) return { data: rows[0], error: null };
    if (rows.length === 0 && this.single_ === "maybe") return { data: null, error: null };
    return { data: null, error: { message: rows.length === 0 ? "Nenhuma linha encontrada." : "Mais de uma linha encontrada.", code: "PGRST116" } };
  }

  private repo() {
    return new Repo(this.db, this.table, this.ctx);
  }
  private checkOwner(row: Record<string, unknown>) {
    if (row.user_id !== undefined && !this.spec().global && row.user_id !== this.ctx.userId()) throw new RepoError("Acesso negado a dados de outro usuário.", "forbidden");
  }

  private async run(): Promise<DataResult> {
    try {
      this.spec();
      if (this.mode === "select") {
        if (this.head && this.countMode) {
          const w = this.where();
          const r = await this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${this.table} WHERE ${w.sql}`, w.params);
          return { data: null, error: null, count: r?.n ?? 0 };
        }
        const rows = this.project(await this.selectRows());
        return { ...this.shape(rows), count: this.countMode ? rows.length : undefined };
      }
      if (this.mode === "insert") {
        const list: Record<string, unknown>[] = Array.isArray(this.payload) ? this.payload : [this.payload];
        const made: Rec[] = [];
        await this.db.transaction(async () => {
          for (const item of list) {
            this.checkOwner(item);
            const { id, user_id: _u, ...rest } = item as Record<string, unknown>;
            void _u;
            made.push(await this.repo().asNested().insert(rest, { id: id as string | undefined }));
          }
        });
        return this.returning ? this.shape(this.project(made)) : { data: null, error: null };
      }
      if (this.mode === "update") {
        this.checkOwner(this.payload ?? {});
        const targets = await this.selectRows();
        const out: Rec[] = [];
        await this.db.transaction(async () => {
          for (const t of targets) {
            const { user_id: _u, id: _i, ...patch } = this.payload as Record<string, unknown>;
            void _u; void _i;
            out.push(await this.repo().asNested().update(t.id, patch));
          }
        });
        return this.returning ? this.shape(this.project(out)) : { data: null, error: null };
      }
      if (this.mode === "delete") {
        const targets = await this.selectRows();
        await this.db.transaction(async () => {
          for (const t of targets) await this.repo().asNested().softDelete(t.id);
        });
        return this.returning ? this.shape(this.project(targets)) : { data: null, error: null };
      }
      // upsert
      const item = this.payload as Record<string, unknown>;
      this.checkOwner(item);
      const keys = (this.onConflict ?? "id").split(",").map((s) => s.trim()).filter((k) => k !== "user_id");
      const match: Record<string, SqlValue | boolean> = {};
      for (const k of keys) {
        if (item[k] === undefined) throw new RepoError(`Upsert sem a coluna ${k}.`, "invalid");
        match[k] = item[k] as SqlValue;
      }
      const { user_id: _u, id, ...rest } = item;
      void _u;
      let row: Rec;
      if (keys.length === 1 && keys[0] === "id") {
        const cur = await this.repo().get(String(id));
        row = cur ? await this.repo().update(cur.id, rest) : await this.repo().insert(rest, { id: String(id) });
      } else {
        const data = { ...rest };
        for (const k of keys) delete data[k];
        row = await this.db.transaction(async () => {
          const found = (await this.repo().list({ where: match, limit: 1 }))[0];
          return found ? this.repo().asNested().update(found.id, data) : this.repo().asNested().insert({ ...match, ...data }, { id: id as string | undefined });
        });
      }
      return this.returning ? this.shape(this.project([row])) : { data: null, error: null };
    } catch (e) {
      return { data: null, error: toError(e) };
    }
  }
}
