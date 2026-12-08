import { SYNC_TABLES } from "../data/schema";
import type { Database, SqlValue } from "../data/types";
import { TransportError, type OutOp, type PushResult, type SyncTransport } from "./transport";

export interface SyncReport {
  pushed: number;
  pulled: number;
  conflicts: number;
  rejected: number;
  offline: boolean;
  error?: string;
}

export interface SyncOptions {
  now?: () => number;
  batch?: number;
  maxAttempts?: number;
  uuid?: () => string;
}

interface OutboxRow { seq: number; op_id: string; table_name: string; row_id: string; op: "upsert" | "delete"; data: string; base_rev: number; attempts: number }

const backoffMs = (attempts: number) => Math.min(5 * 60_000, 1000 * 2 ** Math.min(attempts, 9));

/** Motor de sincronização do aparelho: envia a fila, depois busca o que mudou. Nunca lança por falta de rede. */
export class SyncEngine {
  private running = false;
  constructor(private db: Database, private transport: SyncTransport, private opts: SyncOptions = {}) {}

  private now() { return (this.opts.now ?? Date.now)(); }
  private iso() { return new Date(this.now()).toISOString(); }

  async pending(): Promise<number> {
    return (await this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'pending'"))!.n;
  }
  async cursor(): Promise<number> {
    const r = await this.db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = 'pull_cursor'");
    return r ? Number(r.value) : 0;
  }
  private async setCursor(n: number) {
    await this.db.run("INSERT INTO sync_state (key, value, updated_at) VALUES ('pull_cursor', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [String(n), this.iso()]);
  }

  async sync(): Promise<SyncReport> {
    const rep: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, rejected: 0, offline: false };
    if (this.running) return rep;
    this.running = true;
    try {
      await this.push(rep);
      await this.pull(rep);
    } catch (e) {
      if (e instanceof TransportError) {
        rep.offline = e.kind === "offline";
        rep.error = e.message;
        if (e.kind === "revoked" || e.kind === "auth") rep.error = e.message;
      } else throw e;
    } finally {
      this.running = false;
    }
    return rep;
  }

  private async push(rep: SyncReport) {
    const batch = this.opts.batch ?? 100;
    for (;;) {
      const due = await this.db.all<OutboxRow>("SELECT * FROM sync_outbox WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY seq LIMIT ?", [this.iso(), batch]);
      if (!due.length) return;
      const ops: OutOp[] = due.map((r) => ({ op_id: r.op_id, table: r.table_name, row_id: r.row_id, op: r.op, data: JSON.parse(r.data), base_rev: r.base_rev }));
      let results: PushResult[];
      try {
        results = await this.transport.push(ops);
      } catch (e) {
        if (e instanceof TransportError && e.kind === "offline") throw e;
        await this.markFailed(due, e instanceof Error ? e.message : String(e));
        throw e;
      }
      const byId = new Map(results.map((r) => [r.op_id, r]));
      for (const o of due) {
        const r = byId.get(o.op_id);
        if (!r) { await this.markFailed([o], "Sem resposta do servidor para esta operação."); continue; }
        if (r.status === "rejected") {
          rep.rejected++;
          await this.db.run("UPDATE sync_outbox SET status = 'rejected', last_error = ? WHERE seq = ?", [r.error ?? r.code ?? "rejeitada", o.seq]);
          continue;
        }
        await this.db.transaction(async () => {
          if (r.status === "merged_with_conflicts") {
            rep.conflicts++;
            await this.db.run("INSERT INTO sync_conflicts (id, table_name, row_id, local_data, remote_data, resolution, created_at) VALUES (?,?,?,?,?,?,?)", [(this.opts.uuid ?? (() => crypto.randomUUID()))(), o.table_name, o.row_id, o.data, JSON.stringify(r.row ?? null), `Prevaleceu a alteração mais recente nos campos: ${(r.lost_fields ?? []).join(", ")}`, this.iso()]);
          }
          await this.db.run("DELETE FROM sync_outbox WHERE seq = ?", [o.seq]);
          rep.pushed++;
        });
      }
      if (due.length < batch) return;
    }
  }

  private async markFailed(rows: OutboxRow[], error: string) {
    const max = this.opts.maxAttempts ?? 8;
    for (const o of rows) {
      const attempts = o.attempts + 1;
      await this.db.run("UPDATE sync_outbox SET attempts = ?, last_error = ?, next_attempt_at = ?, status = ? WHERE seq = ?", [attempts, error, new Date(this.now() + backoffMs(attempts)).toISOString(), attempts >= max ? "failed" : "pending", o.seq]);
    }
  }

  private async pull(rep: SyncReport) {
    for (;;) {
      const since = await this.cursor();
      const res = await this.transport.pull(since);
      await this.db.transaction(async () => {
        for (const ch of res.changes) {
          if (await this.applyRemote(ch.table, ch.row)) rep.pulled++;
        }
        await this.setCursor(res.next);
      });
      if (!res.has_more) return;
    }
  }

  /** Aplica linha vinda do servidor, exceto se houver alteração local ainda na fila para ela (será mesclada no envio). */
  private async applyRemote(table: string, row: Record<string, unknown>): Promise<boolean> {
    const spec = SYNC_TABLES[table];
    if (!spec) return false;
    const pending = await this.db.get("SELECT 1 FROM sync_outbox WHERE table_name = ? AND row_id = ? AND status = 'pending'", [table, String(row.id)]);
    if (pending) return false;
    const cols = ["id", "user_id", "created_at", "updated_at", "deleted_at", "rev", "origin_device_id", ...Object.keys(spec.columns)];
    const vals: SqlValue[] = cols.map((c) => {
      const v = row[c];
      if (v === undefined || v === null) return null;
      const t = spec.columns[c];
      if (t === "bool") return v ? 1 : 0;
      if (t === "json") return typeof v === "string" ? v : JSON.stringify(v);
      return v as SqlValue;
    });
    await this.db.run(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) ON CONFLICT (id) DO UPDATE SET ${cols.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ")}`, vals);
    return true;
  }
}
