import type { DataClient } from "@/data/client";
import { MIGRATIONS } from "@/data/migrations";
import { SYNC_TABLES } from "@/data/schema";
import { getServerUrl } from "@/auth/serverConfig";
import { loadSession, pingServer } from "@/auth/authClient";
import type { AppUser } from "@/auth/authClient";

export type DiagStatus = "ok" | "fail" | "warn";

export interface DiagResult {
  id: string;
  group: string;
  name: string;
  status: DiagStatus;
  /** O que foi verificado e o resultado, em linguagem simples. */
  detail: string;
}
type Emit = (r: DiagResult) => void;

const msg = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));

/** Diagnóstico REAL do banco local, da sincronização e do servidor. Registros de teste são removidos no fim. */
export async function runDiagnostics(db: DataClient, user: AppUser, emit: Emit): Promise<void> {
  const raw = db.database;
  const ok = (id: string, group: string, name: string, detail: string) => emit({ id, group, name, status: "ok", detail });
  const fail = (id: string, group: string, name: string, detail: string) => emit({ id, group, name, status: "fail", detail });
  const warn = (id: string, group: string, name: string, detail: string) => emit({ id, group, name, status: "warn", detail });

  // ---- Banco local ----
  const G1 = "Banco local";
  try {
    const v = await raw.get<{ v: number }>("SELECT MAX(version) AS v FROM schema_migrations");
    const expected = Math.max(...MIGRATIONS.map((m) => m.version));
    if (v?.v === expected) ok("mig", G1, "Migrações", `Banco na versão ${v.v} (esperada ${expected}).`);
    else fail("mig", G1, "Migrações", `Banco na versão ${v?.v ?? "nenhuma"}, esperada ${expected}.`);
  } catch (e) {
    fail("mig", G1, "Migrações", msg(e));
  }
  try {
    const r = await raw.all<{ integrity_check: string }>("PRAGMA integrity_check");
    if (r.length === 1 && r[0].integrity_check === "ok") ok("integrity", G1, "Integridade do arquivo", "PRAGMA integrity_check: ok.");
    else fail("integrity", G1, "Integridade do arquivo", r.map((x) => x.integrity_check).join("; "));
  } catch (e) {
    fail("integrity", G1, "Integridade do arquivo", msg(e));
  }
  try {
    const tables = await raw.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    const have = new Set(tables.map((t) => t.name));
    const missing = Object.keys(SYNC_TABLES).filter((t) => !have.has(t));
    if (missing.length) fail("tables", G1, "Tabelas", `Faltam: ${missing.join(", ")}.`);
    else ok("tables", G1, "Tabelas", `${Object.keys(SYNC_TABLES).length} tabelas presentes.`);
  } catch (e) {
    fail("tables", G1, "Tabelas", msg(e));
  }

  // ---- Gravação (criar, ler, editar, excluir) ----
  const G2 = "Gravação local";
  const tag = `[diag ${Date.now()}]`;
  const created: Array<{ table: string; id: string }> = [];
  const crud = async (table: string, row: Record<string, unknown>, patch: Record<string, unknown>) => {
    const ins = await db.from(table).insert({ user_id: user.id, ...row }).select("id").single();
    if (ins.error) return fail(`crud-${table}`, G2, table, `Criar falhou: ${ins.error.message}`);
    const id = (ins.data as { id: string }).id;
    created.push({ table, id });
    const sel = await db.from(table).select("id").eq("id", id);
    if (sel.error || (sel.data ?? []).length !== 1) return fail(`crud-${table}`, G2, table, "Ler depois de criar falhou.");
    const upd = await db.from(table).update(patch).eq("id", id).select("id");
    if (upd.error || (upd.data ?? []).length !== 1) return fail(`crud-${table}`, G2, table, `Editar falhou: ${upd.error?.message ?? "nenhuma linha alterada"}`);
    const del = await db.from(table).delete().eq("id", id).select("id");
    if (del.error || (del.data ?? []).length !== 1) return fail(`crud-${table}`, G2, table, `Excluir falhou: ${del.error?.message ?? "nenhuma linha excluída"}`);
    ok(`crud-${table}`, G2, table, "Criar, ler, editar e excluir funcionaram.");
  };
  try {
    await crud("tasks", { title: `${tag} tarefa`, status: "pending" }, { status: "done" });
    await crud("reminders", { title: `${tag} lembrete`, remind_at: new Date(Date.now() + 3600_000).toISOString(), status: "pending" }, { status: "done" });
    await crud("memories", { content: `${tag} memória`, category: "geral" }, { content: `${tag} editada` });
    await crud("calendar_events", { title: `${tag} evento`, starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 3600_000).toISOString() }, { title: `${tag} editado` });
  } catch (e) {
    fail("crud", G2, "Gravação", msg(e));
  }

  // ---- Isolamento entre usuários ----
  const G3 = "Isolamento";
  try {
    const intrusion = await db.from("tasks").insert({ user_id: "00000000-0000-0000-0000-000000000000", title: `${tag} intrusão` }).select("id");
    if (intrusion.error) ok("iso-insert", G3, "Gravar para outro usuário", "Negado, como esperado.");
    else fail("iso-insert", G3, "Gravar para outro usuário", "Foi PERMITIDO gravar para outro usuário.");
    const foreign = await raw.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE user_id <> ?", [user.id]);
    const visible = await db.from("tasks").select("user_id").limit(500);
    const leaks = ((visible.data ?? []) as Array<{ user_id: string }>).filter((r) => r.user_id !== user.id).length;
    if (leaks === 0) ok("iso-read", G3, "Ler dados de outro usuário", `Nenhuma linha alheia visível (existem ${foreign?.n ?? 0} no arquivo).`);
    else fail("iso-read", G3, "Ler dados de outro usuário", `${leaks} linha(s) de outro usuário apareceram.`);
  } catch (e) {
    fail("iso", G3, "Isolamento", msg(e));
  }

  // ---- Limpeza dos registros de teste (inclui a fila de sincronização) ----
  try {
    for (const c of created) {
      await raw.run(`DELETE FROM ${c.table} WHERE id = ?`, [c.id]);
      await raw.run("DELETE FROM sync_outbox WHERE row_id = ?", [c.id]);
    }
  } catch (e) {
    warn("cleanup", G2, "Limpeza", `Não consegui apagar os registros de teste: ${msg(e)}`);
  }

  // ---- Sincronização e servidor ----
  const G4 = "Servidor e sincronização";
  const url = getServerUrl();
  if (!url) {
    warn("server-url", G4, "Endereço do servidor", "Sem servidor: o app usa conta local, só neste aparelho, sem sincronização. Configure um servidor em Mais → Segurança → Avançado.");
    return;
  }
  ok("server-url", G4, "Endereço do servidor", url);
  const ping = await pingServer();
  if (ping.ok) ok("server-health", G4, "Servidor responde", `/health em ${ping.ms} ms.`);
  else {
    warn("server-health", G4, "Servidor responde", "Sem resposta. O app continua funcionando offline; as alterações ficam na fila.");
  }
  try {
    const pend = await raw.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'pending'");
    const failed = await raw.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status IN ('failed','rejected')");
    const conflicts = await raw.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_conflicts");
    ok("outbox", G4, "Fila de sincronização", `${pend?.n ?? 0} pendente(s).`);
    if ((failed?.n ?? 0) > 0) warn("outbox-failed", G4, "Operações com falha", `${failed?.n} operação(ões) rejeitada(s) ou esgotaram as tentativas.`);
    if ((conflicts?.n ?? 0) > 0) warn("conflicts", G4, "Conflitos resolvidos", `${conflicts?.n} conflito(s) registrado(s); prevaleceu a alteração mais recente.`);
  } catch (e) {
    fail("outbox", G4, "Fila de sincronização", msg(e));
  }
  if (ping.ok) {
    const s = loadSession();
    try {
      const res = await fetch(`${url}/auth/me`, { headers: { authorization: `Bearer ${s?.access ?? ""}` } });
      if (res.ok) ok("session", G4, "Sessão", "Sessão válida no servidor.");
      else if (res.status === 401) warn("session", G4, "Sessão", "Token expirado ou aparelho desconectado. Ele é renovado na próxima sincronização; se persistir, entre de novo.");
      else fail("session", G4, "Sessão", `O servidor respondeu ${res.status}.`);
    } catch (e) {
      fail("session", G4, "Sessão", msg(e));
    }
  }
}

export function formatReport(results: DiagResult[]): string {
  const lines = [`Diagnóstico JARVIS — ${new Date().toISOString()}`];
  for (const r of results) lines.push(`[${r.status.toUpperCase()}] ${r.group} · ${r.name}: ${r.detail}`);
  return lines.join("\n");
}
