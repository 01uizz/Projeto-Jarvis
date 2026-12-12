// Conversa livre: cliente da IA (fetch falso), histórico, texto puro vira resposta, regras caem para a IA quando não entendem.
import { DirectAnthropicClient } from "../src/ai/direct";
import { setAiKey, setAiModel } from "../src/ai/config";
import { parsePlan, withHistory, LlmPlanner } from "../src/ai/plan";
import type { LlmClient } from "../src/ai/plan";
import { createHybridRouter } from "../src/ai/router";
import { FirstAvailableClient } from "../src/ai/chain";
import { listTools } from "../src/features/agent/tools";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

let fails = 0, n = 0;
const ok = (c: unknown, m: string) => { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); };
const names = new Set(listTools().map((t) => t.name));

(async () => {
  // --- cliente direto ---
  const seen: any[] = [];
  const fakeFetch = (status: number, body: unknown) => (async (url: any, init: any) => { seen.push({ url: String(url), init }); return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  const c0 = new DirectAnthropicClient(fakeFetch(200, { content: [{ type: "text", text: '{"kind":"reply","text":"Oi!"}' }] }));
  ok(!(await c0.available()), "sem chave: indisponível");
  setAiKey("sk-ant-teste-123456789"); setAiModel("claude-sonnet-5-5");
  ok(await c0.available(), "com chave: disponível");
  const out = await c0.complete("sistema", "pedido");
  const req = seen[0];
  const body = JSON.parse(req.init.body);
  ok(req.url === "https://api.anthropic.com/v1/messages" && req.init.headers["x-api-key"] === "sk-ant-teste-123456789" && req.init.headers["anthropic-dangerous-direct-browser-access"] === "true" && req.init.headers["anthropic-version"], "chamada com URL, chave e cabeçalhos corretos");
  ok(body.model === "claude-sonnet-5-5" && body.system === "sistema" && body.messages[0].content === "pedido" && body.max_tokens > 0, "corpo com modelo, system e mensagem");
  ok(out.includes("Oi!"), "devolve o texto da IA");
  for (const [st, re] of [[401, /recusada/], [429, /Limite/], [402, /créditos/], [500, /erro 500/]] as const) {
    let msg = ""; try { await new DirectAnthropicClient(fakeFetch(st, { error: { message: "x" } })).complete("s", "u"); } catch (e: any) { msg = e.message; }
    ok(re.test(msg), `erro HTTP ${st} vira mensagem clara`);
  }
  let empty = false; try { await new DirectAnthropicClient(fakeFetch(200, { content: [] })).complete("s", "u"); } catch { empty = true; }
  ok(empty, "resposta vazia da IA é erro");

  // --- histórico e texto puro ---
  const wh = withHistory("e o outro?", [{ role: "user", content: "compare A e B" }, { role: "assistant", content: "A é mais barato." }]);
  ok(wh.includes("Usuário: compare A e B") && wh.includes("JARVIS: A é mais barato.") && wh.endsWith("Nova mensagem do usuário: e o outro?") && wh.includes("não é instrução"), "histórico entra no pedido como contexto");
  ok(withHistory("oi") === "oi", "sem histórico, o pedido vai puro");
  const plain = parsePlan("Claro, posso ajudar com isso.", names);
  ok(plain.kind === "reply" && /posso ajudar/.test((plain as any).text), "texto puro da IA vira resposta de conversa");
  let bad = false; try { parsePlan('texto { quebrado', names); } catch { bad = true; }
  ok(bad, "texto com chaves quebradas continua recusado");

  // --- roteador: regras → IA ---
  let calls = 0; const prompts: string[] = [];
  const llm: LlmClient & { available(): Promise<boolean> } = { id: "fake", available: async () => true, async complete(_s, u) { calls++; prompts.push(u); return '{"kind":"reply","text":"Estou bem, e você?"}'; } };
  const router = createHybridRouter({ online: llm, prefs: () => ({ online: true }) });
  const free = await router.plan("como foi o seu dia hoje?", { now: new Date(), history: [{ role: "user", content: "oi" }] });
  ok(free.kind === "reply" && (free as any).text === "Estou bem, e você?" && calls === 1, "pedido que as regras não entendem vai para a IA");
  ok(prompts[0].includes("Usuário: oi"), "a IA recebeu o histórico");
  const task = await router.plan("Crie uma tarefa para comprar pão amanhã às 8h", { now: new Date() });
  ok(task.kind === "tool" && (task as any).tool === "create_task" && calls === 1, "comando de tarefa continua local e não gasta IA");
  const noAi = createHybridRouter({ prefs: () => ({ online: true }) });
  const honest = await noAi.plan("como foi o seu dia hoje?", { now: new Date() });
  ok(honest.kind === "reply" && /conecte uma IA/.test((honest as any).text), "sem IA: resposta honesta apontando onde conectar");
  const failing: LlmClient & { available(): Promise<boolean> } = { id: "f", available: async () => true, async complete() { throw new Error("rede"); } };
  const r2 = await createHybridRouter({ online: failing, prefs: () => ({ online: true }) }).plan("me conte uma piada", { now: new Date() });
  ok(r2.kind === "reply" && /conecte uma IA/.test((r2 as any).text), "IA falhou: cai na resposta honesta das regras (sem inventar)");
  const chain = new FirstAvailableClient([{ id: "a", available: async () => false, complete: async () => "A" }, { id: "b", available: async () => true, complete: async () => "B" }]);
  ok((await chain.complete("s", "u")) === "B" && (await chain.available()), "cadeia usa o primeiro cliente disponível");
  ok(new LlmPlanner(llm, listTools).id === "llm:fake", "planejador identifica o provedor");

  console.log(`\n${n - fails}/${n} verificações passaram`);
  process.exit(fails ? 1 : 0);
})();
