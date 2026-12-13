export interface OutOp { op_id: string; table: string; row_id: string; op: "upsert" | "delete"; data: Record<string, unknown>; base_rev: number }
export interface PushResult { op_id: string; status: "applied" | "merged_with_conflicts" | "rejected"; lost_fields?: string[]; row?: Record<string, unknown>; error?: string; code?: string; duplicate?: boolean }
export interface Change { table: string; seq: number; row: Record<string, unknown> }
export interface PullResult { changes: Change[]; next: number; has_more: boolean; head: number }

export class TransportError extends Error {
  constructor(message: string, readonly kind: "offline" | "auth" | "revoked" | "server", readonly status = 0) {
    super(message);
  }
}

/** Contrato do cliente com o servidor. O servidor próprio implementa por HTTP (`HttpTransport`); outro backend entra implementando esta interface. */
export interface SyncTransport {
  push(ops: OutOp[]): Promise<PushResult[]>;
  pull(since: number, limit?: number): Promise<PullResult>;
}

export interface TokenStore {
  get(): { access: string; refresh: string } | null;
  set(t: { access: string; refresh: string } | null): void;
}

export class HttpTransport implements SyncTransport {
  constructor(private baseUrl: string, private tokens: TokenStore, private fetchFn: typeof fetch = (i, n) => fetch(i, n)) {}

  private async call(method: string, path: string, body?: unknown, retry = true): Promise<any> {
    const t = this.tokens.get();
    let res: Response;
    try {
      res = await this.fetchFn(this.baseUrl.replace(/\/$/, "") + path, { method, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t.access}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new TransportError("Sem conexão com o servidor JARVIS.", "offline");
    }
    if (res.status === 401) {
      const j = await res.json().catch(() => ({}));
      if (j.code === "revoked") { this.tokens.set(null); throw new TransportError(j.error ?? "Aparelho desconectado.", "revoked", 401); }
      if (retry && t && (await this.refresh())) return this.call(method, path, body, false);
      throw new TransportError(j.error ?? "Entre novamente.", "auth", 401);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new TransportError(json.error ?? `Erro ${res.status}`, "server", res.status);
    return json;
  }

  private async refresh(): Promise<boolean> {
    const t = this.tokens.get();
    if (!t) return false;
    try {
      const res = await this.fetchFn(this.baseUrl.replace(/\/$/, "") + "/auth/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: t.refresh }) });
      if (!res.ok) return false;
      const j = await res.json();
      this.tokens.set({ access: j.access_token, refresh: j.refresh_token });
      return true;
    } catch {
      return false;
    }
  }

  async push(ops: OutOp[]) {
    return (await this.call("POST", "/sync/push", { ops })).results as PushResult[];
  }
  pull(since: number, limit = 500) {
    return this.call("GET", `/sync/pull?since=${since}&limit=${limit}`) as Promise<PullResult>;
  }
}
