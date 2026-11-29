// Banco falso em memória, SÓ para testes locais da lógica (nunca usado no projeto).
let seq = 0;
export function fakeSupabase(userId: string) {
  const db: Record<string, any[]> = {};
  class Q {
    f: Array<(r: any) => boolean> = []; op = "select"; patch: any = null; rows: any[] | null = null; lim = 1e9; ord: [string, boolean] | null = null; sel = false;
    constructor(public t: string) { db[t] ??= []; }
    select() { this.sel = true; return this; }
    insert(v: any) { this.op = "insert"; this.rows = (Array.isArray(v) ? v : [v]).map((x) => ({ id: "id" + ++seq, created_at: new Date().toISOString(), ...x })); return this; }
    update(p: any) { this.op = "update"; this.patch = p; return this; }
    upsert(v: any, o?: any) { this.op = "upsert"; this.rows = [v]; this.patch = o; return this; }
    delete() { this.op = "delete"; return this; }
    eq(c: string, v: any) { this.f.push((r) => r[c] === v); return this; }
    ilike(c: string, v: string) { const n = v.replace(/%/g, '').toLowerCase(); this.f.push((r) => String(r[c] ?? '').toLowerCase().includes(n)); return this; }
    in(c: string, v: any[]) { this.f.push((r) => v.includes(r[c])); return this; }
    gt(c: string, v: any) { this.f.push((r) => r[c] > v); return this; }
    lte(c: string, v: any) { this.f.push((r) => r[c] <= v); return this; }
    order(c: string, o: any) { this.ord = [c, o?.ascending !== false]; return this; }
    limit(n: number) { this.lim = n; return this; }
    run() {
      const m = () => db[this.t].filter((r) => this.f.every((f) => f(r)));
      if (this.op === "insert") { db[this.t].push(...this.rows!); return this.rows!; }
      if (this.op === "upsert") { const key = String(this.patch?.onConflict ?? "").split(","); const [row] = this.rows!; const ex = db[this.t].find((r) => key.every((k) => r[k] === row[k])); if (ex) Object.assign(ex, row); else db[this.t].push({ id: "id" + ++seq, ...row }); return [row]; }
      if (this.op === "update") { const hit = m(); hit.forEach((r) => Object.assign(r, this.patch)); return hit; }
      if (this.op === "delete") { const hit = m(); db[this.t] = db[this.t].filter((r) => !hit.includes(r)); return hit; }
      let out = m(); if (this.ord) { const [c, a] = this.ord; out = [...out].sort((x, y) => (x[c] > y[c] ? 1 : -1) * (a ? 1 : -1)); } return out.slice(0, this.lim);
    }
    single() { const r = this.run(); return Promise.resolve(r.length ? { data: r[0], error: null } : { data: null, error: { message: "no rows" } }); }
    maybeSingle() { const r = this.run(); return Promise.resolve({ data: r[0] ?? null, error: null }); }
    then(res: any, rej: any) { try { return Promise.resolve({ data: this.run(), error: null }).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } }
  }
  return { db, client: { from: (t: string) => new Q(t), auth: {} } as any };
}
