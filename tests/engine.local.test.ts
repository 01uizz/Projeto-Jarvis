// Action Engine REAL rodando sobre o banco local (SQLite) via DataClient. Sem servidor externo, sem banco falso.
import { Agent } from "@/features/agent/agent";
import { CONFIRMATION_TTL_MS } from "@/core/engine/confirmationManager";
import { capabilityRegistry } from "@/core/engine";
import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "OK   " : "FALHA ") + m); if (!c) fails++; };

(async () => {
  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  let g = 0;
  const client = new DataClient(db, { userId: () => "u1", deviceId: () => "d1", uuid: () => `id-${++g}-${Math.random().toString(36).slice(2, 8)}` });
  const a = new Agent(client as any, "u1");
  const count = async (t: string, extra = "") => (await db.get<{ n: number }>(`SELECT COUNT(*) n FROM ${t} WHERE deleted_at IS NULL ${extra}`))!.n;
  const t = (n: string) => capabilityRegistry.get(n)!;

  let res = await a.handle("Crie uma tarefa para estudar matemática amanhã às 18h");
  ok(res.actions[0]?.status === "success" && (await count("tasks")) === 1 && res.changed?.includes("tasks") === true, "criar tarefa grava no SQLite local");
  ok((await count("audit_logs")) >= 1, "histórico de ações gravado");
  ok((await db.get<{ n: number }>("SELECT COUNT(*) n FROM sync_outbox"))!.n >= 2, "escritas entraram na fila de sincronização");

  res = await a.handle("Exclua a tarefa estudar matemática");
  ok(!!res.confirmation && (await count("tasks")) === 1, "exclusão pede confirmação e não apaga ainda");
  const cid = res.confirmation!.id;
  const done = await a.resolve(cid, true, "voice");
  ok(done.actions[0]?.status === "success" && (await count("tasks")) === 0, "confirmou por voz → apagou (exclusão lógica)");
  ok((await db.get<{ n: number }>("SELECT COUNT(*) n FROM tasks WHERE deleted_at IS NOT NULL"))!.n === 1, "linha apagada continua para sincronizar");
  const again = await a.resolve(cid, true);
  ok(again.text.includes("não está mais disponível") && again.actions.length === 0, "confirmação é de uso único");

  await a.handle("Crie uma tarefa chamada teste");
  res = await a.handle("Exclua a tarefa teste");
  await db.run("UPDATE action_confirmations SET created_at = ?, expires_at = ? WHERE id = ?", [new Date(Date.now() - CONFIRMATION_TTL_MS - 5000).toISOString(), new Date(Date.now() - 5000).toISOString(), res.confirmation!.id]);
  const exp = await a.resolve(res.confirmation!.id, true);
  ok(exp.text.includes("expirou") && (await count("tasks")) === 1, "confirmação expirada não executa");

  res = await a.handle("Exclua a tarefa teste");
  await client.from("user_permissions").upsert({ user_id: "u1", permission: "tasks", granted: false }, { onConflict: "user_id,permission" });
  const rev = await a.resolve(res.confirmation!.id, true);
  ok(rev.actions[0]?.status === "denied" && (await count("tasks")) === 1, "permissão revogada antes do 'sim' → negado");
  await client.from("user_permissions").upsert({ user_id: "u1", permission: "tasks", granted: true }, { onConflict: "user_id,permission" });

  const finTool = { ...t("create_task"), name: "pix_test", implemented: true, financial: true, requiresConfirmation: true, risk: "high" as const, permission: "payments", describe: () => "Pix de teste", execute: async () => ({ ok: true, message: "executado" }) };
  capabilityRegistry.register(finTool as any);
  await client.from("user_permissions").upsert({ user_id: "u1", permission: "payments", granted: true }, { onConflict: "user_id,permission" });
  const conf = await (a as any).confirmations.create("pix_test", {}, "Pix de teste");
  const v = await a.resolve(conf.id, true, "voice");
  ok(v.keepPending === true && v.text.includes("botão"), "financeiro por voz recusado e continua pendente");
  const b = await a.resolve(conf.id, true, "button");
  ok(b.actions[0]?.status === "success", "financeiro pelo botão executa");

  res = await a.handle("Crie um lembrete para ligar para o João amanhã às 9h");
  ok(res.actions[0]?.status === "success" && (await count("reminders")) === 1, "criar lembrete");
  res = await a.handle("Quais são minhas tarefas?");
  ok(res.actions.length >= 0 && typeof res.text === "string" && res.text.length > 0, "listar tarefas responde");

  res = await a.handle("Gastei R$ 50,00 no mercado");
  ok(res.actions[0]?.status === "success" && (await count("finance_transactions")) === 1, "despesa por texto grava em finance_transactions");
  const tx = await db.get<{ amount_cents: number; category: string }>("SELECT amount_cents, category FROM finance_transactions");
  ok(tx?.amount_cents === 5000 && tx?.category === "mercado", "valor em centavos e categoria corretos");
  await a.handle("Recebi 1.200,50 de salário");
  res = await a.handle("Quanto gastei este mês?");
  ok(res.text.includes("R$") && res.text.includes("mercado"), "resumo financeiro responde com dados reais: " + res.text.slice(0, 80));
  res = await a.handle("Faça um Pix de 50 reais para a Ana");
  ok(!(await db.get("SELECT 1 FROM finance_transactions WHERE description LIKE '%pix%'")), "Pix pelo chat não grava nem finge enviar");

  console.log(fails ? `\n${fails} FALHA(S)` : "\nTodos passaram");
  process.exit(fails ? 1 : 0);
})();
