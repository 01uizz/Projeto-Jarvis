import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";
import { AutomationEngine, LIMITS, evaluateConditions, lastSlot, validateAutomation } from "../src/automations/engine";
import type { RunOutcome } from "../src/automations/engine";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }
const throws = async (f: () => unknown) => { try { await f(); return false; } catch { return true; } };
const known = (t: string) => ["create_task", "create_reminder"].includes(t);

async function main() {
  ok(await throws(() => validateAutomation({ name: "", trigger: { kind: "schedule", time: "07:30" }, actions: [{ tool: "create_task", params: {} }] }, known)), "nome obrigatório");
  ok(await throws(() => validateAutomation({ name: "x", trigger: { kind: "schedule", time: "25:00" }, actions: [{ tool: "create_task", params: {} }] }, known)), "horário inválido");
  ok(await throws(() => validateAutomation({ name: "x", trigger: { kind: "schedule", time: "07:30" }, actions: [{ tool: "hackear", params: {} }] }, known)), "ação inexistente");
  ok(await throws(() => validateAutomation({ name: "x", trigger: { kind: "schedule", time: "07:30" }, actions: Array(6).fill({ tool: "create_task", params: {} }) }, known)), "limite de ações");
  ok(evaluateConditions([{ field: "priority", op: "eq", value: "high" }], { priority: "high" }) && !evaluateConditions([{ field: "priority", op: "eq", value: "high" }], { priority: "low" }), "condição eq");
  ok(!evaluateConditions([{ field: "x", op: "eq", value: 1 }], {}), "campo ausente = falso");
  ok(evaluateConditions([{ field: "title", op: "contains", value: "MÃE" }], { title: "ligar para a mãe" }), "contains ignora maiúsculas");

  const mon = new Date(2026, 11, 7, 8, 0); // segunda 07/12/2026 08:00 local
  ok(lastSlot({ kind: "schedule", time: "07:30" }, mon)?.getHours() === 7, "slot de hoje já passou");
  ok(lastSlot({ kind: "schedule", time: "09:00" }, mon) === null, "slot futuro = nulo");
  ok(lastSlot({ kind: "schedule", time: "07:30", days: [2, 3] }, mon) === null, "fora dos dias");
  ok(lastSlot({ kind: "schedule", time: "07:30", days: [1] }, mon) !== null, "dia certo (segunda=1)");

  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  let g = 0;
  const client = new DataClient(db, { userId: () => "u1", deviceId: () => "d", uuid: () => `a-${++g}` });
  let clock = new Date(2026, 11, 7, 8, 0);
  const calls: string[] = [];
  let behavior: (tool: string) => RunOutcome = () => ({ status: "success", message: "ok" });
  const eng = new AutomationEngine(client, async (tool, _p, label) => { calls.push(`${tool}|${label}`); return behavior(tool); }, () => clock);

  const id = await eng.create({ name: "Bom dia", trigger: { kind: "schedule", time: "07:30" }, actions: [{ tool: "create_task", params: { title: "Revisar o dia" } }] }, known);
  ok((await eng.tick()) === 1 && calls.length === 1 && calls[0].includes("Bom dia"), "roda no horário (recuperando o atraso de 30 min)");
  ok((await eng.tick()) === 0 && calls.length === 1, "não roda duas vezes o mesmo horário");
  clock = new Date(2026, 11, 8, 7, 31);
  ok((await eng.tick()) === 1, "roda de novo no dia seguinte");
  clock = new Date(2026, 11, 9, 14, 0);
  ok((await eng.tick()) === 0, "atraso maior que 6 h é pulado, não executado fora de hora");
  const hist = await eng.history(id);
  ok(hist.length === 2 && hist.every((h) => h.status === "success"), "histórico de execuções gravado");

  await eng.setEnabled(id, false);
  clock = new Date(2026, 11, 10, 7, 40);
  ok((await eng.tick()) === 0, "automação desativada não roda");
  await eng.setEnabled(id, true);

  // eventos, condições e laços
  const ev = await eng.create({ name: "Prioridade alta", trigger: { kind: "event", event: "task.created" }, conditions: [{ field: "priority", op: "eq", value: "high" }], actions: [{ tool: "create_reminder", params: { title: "Cuide disso" } }] }, known);
  const before = calls.length;
  ok((await eng.handleEvent("task.created", { priority: "low" })) === 0 && calls.length === before, "condição falsa não dispara");
  ok((await eng.handleEvent("task.created", { priority: "high" })) === 1 && calls.length === before + 1, "condição verdadeira dispara");
  ok((await eng.handleEvent("task.created", { priority: "high" }, "automation")) === 0, "evento gerado por automação NÃO dispara outra (sem laço)");
  ok((await eng.handleEvent("outro.evento", { priority: "high" })) === 0, "evento diferente não dispara");

  // limite por hora
  for (let i = 0; i < 10; i++) await eng.handleEvent("task.created", { priority: "high" });
  const lastHour = (await eng.history(ev)).length;
  ok(lastHour === LIMITS.maxRunsPerHour, `limite de ${LIMITS.maxRunsPerHour} execuções por hora (${lastHour})`);

  // falha para as ações seguintes; confirmação pendente não executa sozinha
  behavior = (t) => (t === "create_task" ? { status: "error", message: "falhou" } : { status: "success", message: "ok" });
  const id3 = await eng.create({ name: "Falha", trigger: { kind: "event", event: "reminder.due" }, actions: [{ tool: "create_task", params: {} }, { tool: "create_reminder", params: {} }] }, known);
  const c0 = calls.length;
  await eng.handleEvent("reminder.due", {});
  ok(calls.length === c0 + 1, "depois de uma falha, as próximas ações não rodam");
  ok((await eng.history(id3))[0].status === "error", "execução com falha registrada como erro");
  behavior = () => ({ status: "pending_confirmation", message: "aguardando" });
  const id4 = await eng.create({ name: "Confirma", trigger: { kind: "event", event: "calendar.created" }, actions: [{ tool: "create_task", params: {} }] }, known);
  await eng.handleEvent("calendar.created", {});
  ok((await eng.history(id4))[0].status === "partial", "ação que exige confirmação fica pendente (parcial)");

  // exceção do runner
  behavior = () => { throw new Error("boom"); };
  const id5 = await eng.create({ name: "Explode", trigger: { kind: "event", event: "x.y" }, actions: [{ tool: "create_task", params: {} }] }, known);
  await eng.handleEvent("x.y", {});
  ok((await eng.history(id5))[0].status === "error", "exceção do runner é registrada, não derruba o motor");

  // isolamento
  const other = new AutomationEngine(new DataClient(db, { userId: () => "u2", deviceId: () => "d", uuid: () => `o-${++g}` }), async () => ({ status: "success", message: "" }), () => clock);
  ok((await other.list()).length === 0, "automações isoladas por usuário");

  await db.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
