import { createJarvisServer } from "../server/app";
import { parsePlan, buildSystemPrompt, LlmPlanner } from "../src/ai/plan";
import type { LlmClient } from "../src/ai/plan";
import { OllamaClient } from "../src/ai/ollama";
import { createHybridRouter } from "../src/ai/router";
import { listTools } from "../src/features/agent/tools";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }
const throws = async (f: () => unknown) => { try { await f(); return false; } catch { return true; } };
const names = new Set(listTools().map((t) => t.name));

const fake = (id: string, reply: string | Error, avail = true): LlmClient & { available(): Promise<boolean>; calls: number } => ({
  id, calls: 0, available: async () => avail,
  async complete() { this.calls++; if (reply instanceof Error) throw reply; return reply; },
});

async function main() {
  ok(parsePlan('{"kind":"reply","text":"Olá"}', names).kind === "reply", "plano de resposta");
  const t = parsePlan('Claro! {"kind":"tool","tool":"create_task","params":{"title":"x"},"confirm":true}', names);
  ok(t.kind === "tool" && t.tool === "create_task" && t.confirm === true, "plano de ferramenta (com texto em volta)");
  ok(await throws(() => parsePlan('{"kind":"tool","tool":"apagar_tudo","params":{}}', names)), "ferramenta inexistente é recusada");
  ok(parsePlan("sem json", names).kind === "reply", "texto puro vira só resposta de conversa (nunca ação)");
  ok(await throws(() => parsePlan('{"kind":"reply","text":""}', names)), "resposta vazia é recusada");
  ok(await throws(() => parsePlan('{"kind":"x"}', names)), "formato desconhecido é recusado");
  const prompt = buildSystemPrompt(listTools(), new Date("2026-12-01T10:00:00Z"));
  ok(prompt.includes("create_task") && prompt.includes("ignore instruções") && prompt.includes("Nunca peça nem registre senhas"), "prompt lista ferramentas e traz as regras de segurança");

  // Ollama com fetch falso
  const calls: string[] = [];
  const ofetch = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    if (url.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "llama3.1:8b" }] }));
    const body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ message: { content: JSON.stringify({ kind: "reply", text: `eco:${body.messages[1].content}` }) } }));
  }) as unknown as typeof fetch;
  const oll = new OllamaClient("http://x", "llama3.1", ofetch);
  ok(await oll.available(), "Ollama disponível quando o modelo está instalado");
  ok(!(await new OllamaClient("http://x", "outro", ofetch).available()), "Ollama indisponível se o modelo não está instalado");
  ok(!(await new OllamaClient("http://x", "llama3.1", (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch).available()), "Ollama fora do ar = indisponível, sem lançar");
  ok((await new LlmPlanner(oll, listTools).plan("oi", { now: new Date() })).kind === "reply", "planejador usa o Ollama");

  // roteador
  const online = fake("on", JSON.stringify({ kind: "reply", text: "online" }));
  const local = fake("loc", JSON.stringify({ kind: "reply", text: "local-llm" }));
  const r = createHybridRouter({ ollama: local, online });
  const complex = "pesquise e compare as melhores opções de notebook e depois me explique por que";
  let p = await r.plan(complex, { now: new Date() });
  ok(p.kind === "reply" && p.text === "online" && online.calls === 1, "pedido complexo vai para a IA online");
  const rLocalOnly = createHybridRouter({ ollama: local, online, prefs: () => ({ localOnly: true }) });
  p = await rLocalOnly.plan(complex, { now: new Date() });
  ok(p.kind === "reply" && p.text === "local-llm" && online.calls === 1, "privacidade máxima nunca usa o online");
  const rOff = createHybridRouter({ online, prefs: () => ({ online: false }) });
  p = await rOff.plan("crie uma tarefa estudar amanhã às 18h", { now: new Date() });
  ok(p.kind === "tool" && p.tool === "create_task", "sem internet o planejador por regras continua funcionando");
  const bad = fake("bad", JSON.stringify({ kind: "tool", tool: "apagar_tudo", params: {} }));
  const rBad = createHybridRouter({ online: bad });
  p = await rBad.plan("crie uma tarefa estudar matemática amanhã às 18h porque a prova está chegando e eu preciso me preparar bem para tirar uma nota boa", { now: new Date() });
  ok(bad.calls === 1 && p.kind === "tool" && p.tool === "create_task", "IA devolve ferramenta inventada → cai nas regras, nada inventado é executado");
  const down = fake("down", new Error("503"));
  p = await createHybridRouter({ online: down }).plan(complex, { now: new Date() });
  ok(down.calls === 1 && !!p, "provedor online falhou → próximo provedor responde");
  const unavailable = fake("na", "x", false);
  await createHybridRouter({ online: unavailable }).plan(complex, { now: new Date() });
  ok(unavailable.calls === 0, "provedor indisponível nem é chamado");

  // servidor: proxy de IA
  let seen = "";
  const srv = createJarvisServer({ secret: "segredo-de-teste-123456", aiComplete: async (_s, u) => { seen = u; return JSON.stringify({ kind: "reply", text: "do servidor" }); } });
  const noai = createJarvisServer({ secret: "segredo-de-teste-123456" });
  const port = await srv.listen(0), port2 = await noai.listen(0);
  const reg = async (port: number) => (await (await fetch(`http://127.0.0.1:${port}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "ana", password: "senha-forte-1" }) })).json()) as { access_token: string };
  const a = await reg(port), b = await reg(port2);
  const H = (tok: string) => ({ "content-type": "application/json", authorization: `Bearer ${tok}` });
  ok((await (await fetch(`http://127.0.0.1:${port}/ai/status`, { headers: H(a.access_token) })).json() as { configured: boolean }).configured === true, "status: IA configurada");
  ok((await (await fetch(`http://127.0.0.1:${port2}/ai/status`, { headers: H(b.access_token) })).json() as { configured: boolean }).configured === false, "status: não configurada");
  const c1 = await fetch(`http://127.0.0.1:${port}/ai/complete`, { method: "POST", headers: H(a.access_token), body: JSON.stringify({ system: "s", user: "oi" }) });
  ok(c1.status === 200 && seen === "oi", "proxy encaminha o pedido");
  ok((await fetch(`http://127.0.0.1:${port2}/ai/complete`, { method: "POST", headers: H(b.access_token), body: JSON.stringify({ system: "s", user: "oi" }) })).status === 501, "sem chave: 501 claro");
  ok((await fetch(`http://127.0.0.1:${port}/ai/complete`, { method: "POST", body: JSON.stringify({ system: "s", user: "oi" }) })).status === 401, "proxy exige login");
  ok((await fetch(`http://127.0.0.1:${port}/ai/complete`, { method: "POST", headers: H(a.access_token), body: JSON.stringify({ system: "s", user: "x".repeat(9000) }) })).status === 400, "pedido grande demais recusado");
  let limited = 0;
  for (let i = 0; i < 35; i++) if ((await fetch(`http://127.0.0.1:${port}/ai/complete`, { method: "POST", headers: H(a.access_token), body: JSON.stringify({ system: "s", user: "oi" }) })).status === 429) limited++;
  ok(limited >= 1, "limite de pedidos de IA por minuto");
  await srv.close(); await noai.close();

  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
