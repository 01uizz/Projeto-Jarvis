// Testes do Action Engine contra um banco FAKE em memória (só lógica; não prova nada sobre o Supabase real).
// Rodar: npm run test:engine
import { Agent } from "@/features/agent/agent";
import { parseConfirmationReply, isExpired, CONFIRMATION_TTL_MS } from "@/core/engine/confirmationManager";
import { evaluatePolicy } from "@/core/engine/permissionManager";
import { AIRouter, classifyComplexity } from "@/core/engine/aiRouter";
import { capabilityRegistry } from "@/core/engine";
import { fakeSupabase } from "./fakeSupabase";
let fails = 0; const ok = (c: boolean, m: string) => { console.log((c ? "OK   " : "FALHA ") + m); if (!c) fails++; };
(async () => {
  // parser de resposta
  const P = parseConfirmationReply;
  ok(P("sim", "text") === "yes" && P("Sim, confirmar", "voice") === "yes", "sim / sim confirmar => yes");
  ok(P("não", "voice") === "no" && P("cancelar essa operação", "voice") === "no", "não / cancelar => no");
  ok(P("talvez sim", "voice") === "ambiguous" && P("acho que sim", "text") === "ambiguous", "hesitação => ambíguo");
  ok(P("ok", "voice") === "ambiguous", "voz: 'ok' solto é ambíguo; texto aceita");
  ok(P("ok", "text") === "yes", "texto: ok => yes");
  ok(P("sim e depois me lembre de ligar para o João amanhã", "text") === "ambiguous", "frase longa não é confirmação");
  ok(isExpired(new Date(Date.now() - CONFIRMATION_TTL_MS - 1000).toISOString()) && !isExpired(new Date().toISOString()), "expiração 10 min");
  // política
  const t = (n: string) => capabilityRegistry.get(n)!;
  ok(evaluatePolicy({ tool: t("create_task"), autonomy: 0, permissionGranted: true }).kind === "deny", "autonomia 0 nega");
  ok(evaluatePolicy({ tool: t("create_task"), autonomy: 1, permissionGranted: true }).kind === "allow", "tarefa simples autorizada executa");
  ok(evaluatePolicy({ tool: t("create_task"), autonomy: 2, permissionGranted: false }).kind === "deny", "sem permissão nega");
  ok(evaluatePolicy({ tool: t("delete_task"), autonomy: 3, permissionGranted: true }).kind === "confirm", "exclusão sempre confirma");
  ok(evaluatePolicy({ tool: t("payment_execute"), autonomy: 3, permissionGranted: true }).kind === "unavailable", "pagamento sem integração = indisponível");
  const fin = { ...t("create_task"), implemented: true, financial: true, risk: "high" as const };
  ok((evaluatePolicy({ tool: fin, autonomy: 3, permissionGranted: true }) as any).reason === "financial", "financeiro sempre confirma, mesmo no nível 3");
  // registry
  ok(capabilityRegistry.list().length >= 22 && capabilityRegistry.check("nope").ok === false && capabilityRegistry.check("web_search").ok === false, "registry: lista, desconhecida e não implementada");
  ok(capabilityRegistry.info(t("device_open_app")).platform === "android", "registry: device_* é android");
  // router
  ok(classifyComplexity("crie uma tarefa") === "simple" && classifyComplexity("pesquise sobre buracos negros") === "complex", "complexidade");
  const calls: string[] = [];
  const mk = (id: string, kind: "local" | "online", av: boolean, fail = false) => ({ kind, handles: "complex" as const, cost: kind === "local" ? 0 : 1, available: async () => av, provider: { id, plan: async () => { calls.push(id); if (fail) throw new Error("x"); return { kind: "reply" as const, text: id }; } } });
  let r = new AIRouter([mk("loc", "local", true), mk("on", "online", true)]);
  await r.plan("crie uma tarefa", { now: new Date() }); await r.plan("pesquise e compare notebooks", { now: new Date() });
  ok(calls.join() === "loc,on", "simples→local, complexo→online");
  calls.length = 0; r = new AIRouter([mk("loc", "local", true), mk("on", "online", true)], () => ({ localOnly: true }));
  await r.plan("pesquise e compare notebooks", { now: new Date() }); ok(calls.join() === "loc", "localOnly nunca usa online");
  calls.length = 0; r = new AIRouter([mk("loc", "local", true), mk("on", "online", true, true)]);
  await r.plan("pesquise e compare notebooks", { now: new Date() }); ok(calls.join() === "on,loc", "online falha → cai no local");
  r = new AIRouter([mk("on", "online", false)]); let threw = false; try { await r.plan("oi", { now: new Date() }); } catch { threw = true; } ok(threw, "sem provedor disponível → erro claro");
  // agente ponta a ponta
  const f = fakeSupabase("u1"); const a = new Agent(f.client, "u1");
  let res = await a.handle("Crie uma tarefa para estudar matemática amanhã às 18h");
  ok(res.actions[0]?.status === "success" && f.db.tasks.length === 1 && res.changed?.includes("tasks") === true, "criar tarefa grava e informa módulo");
  res = await a.handle("Exclua a tarefa estudar matemática");
  ok(!!res.confirmation && f.db.tasks.length === 1, "exclusão pede confirmação e não apaga ainda");
  const cid = res.confirmation!.id;
  const bad = await a.resolve(cid, true, "voice"); // delete_task não é financeiro: voz vale
  ok(bad.actions[0]?.status === "success" && f.db.tasks.length === 0, "confirmou por voz → apagou");
  const again = await a.resolve(cid, true); ok(again.text.includes("não está mais disponível") && again.actions.length === 0, "confirmação é de uso único");
  res = await a.handle("Exclua o lembrete de estudar");
  // expiração
  f.db.tasks.push({ id: "t9", user_id: "u1", title: "Teste", status: "pending" });
  res = await a.handle("Exclua a tarefa teste"); f.db.action_confirmations.at(-1).created_at = new Date(Date.now() - CONFIRMATION_TTL_MS - 5000).toISOString();
  const exp = await a.resolve(res.confirmation!.id, true); ok(exp.text.includes("expirou") && f.db.tasks.length === 1, "confirmação expirada não executa");
  // permissão revogada entre pergunta e 'sim'
  res = await a.handle("Exclua a tarefa teste"); f.db.user_permissions = [{ user_id: "u1", permission: "tasks", granted: false }];
  const rev = await a.resolve(res.confirmation!.id, true); ok(rev.actions[0]?.status === "denied" && f.db.tasks.length === 1, "permissão revogada antes do 'sim' → negado");
  // financeiro: só botão (ferramenta financeira temporária registrada só neste teste)
  const finTool = { ...t("create_task"), name: "pix_test", implemented: true, financial: true, requiresConfirmation: true, risk: "high" as const, permission: "payments", describe: () => "Pix de teste", execute: async () => ({ ok: true, message: "executado" }) };
  capabilityRegistry.register(finTool as any);
  f.db.user_permissions = [{ user_id: "u1", permission: "payments", granted: true }];
  const conf = await (a as any).confirmations.create("pix_test", {}, "Pix de teste");
  const v = await a.resolve(conf.id, true, "voice"); ok(v.keepPending === true && v.text.includes("botão"), "financeiro por voz recusado e continua pendente");
  const tx = await a.resolve(conf.id, true, "text"); ok(tx.keepPending === true, "financeiro por texto recusado");
  const b = await a.resolve(conf.id, true, "button"); ok(b.actions[0]?.status === "success", "financeiro pelo botão executa");
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTodos passaram");
  process.exit(fails ? 1 : 0);
})();
