import type { DataClient } from "@/data/client";
import { writeAudit } from "@/services/audit";
import type { AuditOrigin } from "@/services/audit";
import type { ActionStatus } from "@/types";

export interface HistoryEntry {
  action: string;
  tool?: string;
  status: ActionStatus | string;
  origin?: AuditOrigin;
  result?: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

export interface HistoryRow {
  id: string;
  action: string;
  tool: string | null;
  status: string;
  origin: string | null;
  result: string | null;
  error: string | null;
  created_at: string;
}

/** Action History: tudo que o JARVIS tentou (ou recusou) fica em audit_logs, com origem, resultado e erro. */
export class ActionHistory {
  constructor(
    private db: DataClient,
    private userId: string,
  ) {}

  record(entry: HistoryEntry): Promise<void> {
    return writeAudit(this.db, { userId: this.userId, ...entry });
  }

  async list(opts: { tool?: string; status?: string; limit?: number } = {}): Promise<HistoryRow[]> {
    let q = this.db
      .from("audit_logs")
      .select("id, action, tool, status, origin, result, error, created_at")
      .eq("user_id", this.userId)
      .order("created_at", { ascending: false })
      .limit(opts.limit ?? 50);
    if (opts.tool) q = q.eq("tool", opts.tool);
    if (opts.status) q = q.eq("status", opts.status);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as HistoryRow[];
  }
}
