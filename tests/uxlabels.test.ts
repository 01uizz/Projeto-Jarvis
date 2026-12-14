// Linguagem de usuário (sem jargão), catálogo de integrações com estado real e tempo do núcleo no chat.
import { describeAction, describeActionShort, humanizeKey, humanizeStatus, toolIcon, toolName } from "../src/lib/actionLabels";
import { buildCatalog } from "../src/integrations/catalog";
import { dwellPlan, EXECUTE_MS, MIN_THINK_MS } from "../src/features/chat/orbTiming";
import { listTools } from "../src/features/agent/tools";

let fails = 0, n = 0;
const ok = (c: unknown, m: string) => { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); };
const SNAKE = /[a-z]+_[a-z_]+/;

// 1) toda ferramenta real tem texto em português e ícone próprio; nada de snake_case na tela
const tools = listTools().map((t) => t.name);
ok(tools.length >= 20, `ferramentas encontradas (${tools.length})`);
for (const t of tools) {
  const d = describeAction(t, "success"), e = describeAction(t, "error"), u = describeAction(t, "unavailable");
  ok(!SNAKE.test(d.text) && !SNAKE.test(e.text) && !SNAKE.test(u.text) && !SNAKE.test(toolName(t)), `sem jargão: ${t}`);
  ok(toolName(t) !== "Ação do JARVIS" && d.text !== "Ação concluída", `tem texto próprio: ${t}`);
  ok(toolIcon(t) !== "bolt", `tem ícone próprio: ${t}`);
}
ok(describeAction("pix_charge", "error").text === "Não consegui gerar a cobrança Pix" && describeAction("pix_charge", "error").tone === "danger", "pix_charge + erro vira frase clara");
ok(describeAction("memory_save", "success").text === "Guardado na memória", "memory_save vira 'Guardado na memória'");
ok(toolName("list_tasks") === "Ver tarefas" && toolIcon("list_tasks") === "list", "list_tasks ganha nome e ícone de lista (não um pulso solto)");
ok(toolIcon("create_task") === "check" && toolIcon("pix_charge") === "qr", "ícones combinam com o conteúdo");
ok(!SNAKE.test(describeAction("ferramenta_nova_qualquer", "success").text) && !SNAKE.test(toolName("ferramenta_nova_qualquer")), "ferramenta desconhecida nunca vaza nome técnico");
ok(describeAction("web_search", "pending_confirmation").text.includes("aguardando a sua confirmação"), "aguardando confirmação em português");
ok(humanizeKey("sync_pull") === "Sync pull" && !SNAKE.test(humanizeKey("device_event_registered")), "códigos internos viram texto legível");
ok(humanizeStatus("failed") === "Falhou" && humanizeStatus("done") === "Concluído", "status de comandos em português");

ok(describeActionShort("message_send", "pending_confirmation").text === "Aguardando a sua confirmação" && !/Enviar mensagem/.test(describeActionShort("message_send", "pending_confirmation").text), "versão curta não repete o nome da ação");
ok(describeActionShort("pix_charge", "success").text === "Cobrança Pix criada", "versão curta mantém o resultado");

// 2) catálogo: nada aparece conectado sem estar; sempre diz o que falta
const base = { aiKey: false, wa: "noserver" as const, waAutoReply: false, spotifyConnected: false };
const cat = buildCatalog(base);
ok(cat.map((c) => c.id).join() === "whatsapp,pix,spotify,agenda,gmail,notion,github,anthropic", "8 serviços, na ordem pedida");
ok(cat.every((c) => c.name && c.icon && c.can.length >= 2 && c.how), "todo cartão tem ícone, nome, o que o JARVIS pode fazer e como conecta");
ok(cat.every((c) => c.status !== "connected"), "sem servidor, sem chave e sem Spotify: nenhum aparece conectado");
ok(cat.filter((c) => !c.built).map((c) => c.id).join() === "agenda,gmail,notion,github", "Agenda, Gmail, Notion e GitHub estão marcados como NÃO construídos");
ok(cat.filter((c) => !c.built).every((c) => c.status === "disconnected" && c.action === "Ver o que falta" && /Ainda não foi construído/.test(c.missing ?? "")), "serviços não construídos dizem isso e não têm botão 'Conectar' falso");
ok(/servidor/i.test(cat[0].missing ?? "") && /Meta/.test(cat[0].missing ?? ""), "WhatsApp sem servidor explica: servidor + conta Meta");
ok(/Client ID/.test(cat[2].missing ?? "") && /Premium/.test(cat[2].missing ?? ""), "Spotify explica: Client ID + Premium");
ok(/sk-ant-/.test(cat[7].missing ?? ""), "Anthropic explica: chave sk-ant-");
ok(cat[1].status === "partial" && /pagar/i.test(cat[1].missing ?? ""), "Pix: criar cobrança funciona; pagar depende de provedor (parcial)");
const allText = JSON.stringify(cat);
ok(!/senha.{0,30}(informe|digite|cole)/i.test(allText) && /nunca|Sem senha|nunca passa/i.test(allText), "nenhum cartão pede senha");
const on = buildCatalog({ aiKey: true, wa: "ready", waAutoReply: true, spotifyConnected: true });
ok(on[0].status === "connected" && on[0].statusText.includes("resposta automática") && on[0].missing === null && on[0].action === "Gerenciar", "WhatsApp conectado com servidor: mostra resposta automática e 'Gerenciar'");
ok(on[2].status === "connected" && on[7].status === "connected" && on[2].missing === null, "Spotify e Anthropic conectados refletem o estado real");
ok(buildCatalog({ ...base, wa: "unconfigured" })[0].status === "partial" && /Meta/.test(buildCatalog({ ...base, wa: "unconfigured" })[0].missing ?? ""), "servidor no ar sem Meta: parcial");
ok(/dono/.test(buildCatalog({ ...base, wa: "notowner" })[0].missing ?? ""), "não-dono é avisado");

// 3) tempo do núcleo no chat
ok(dwellPlan(5, false, false).thinkMs === MIN_THINK_MS - 5, "resposta instantânea espera o mínimo de 'pensando'");
ok(dwellPlan(5000, false, false).thinkMs === 0 && dwellPlan(5000, true, false).executeMs === EXECUTE_MS, "resposta lenta não espera mais; ação mostra 'executando'");
ok(dwellPlan(0, true, true).thinkMs === 0 && dwellPlan(0, true, true).executeMs === 0, "redução de movimento: sem espera artificial");

console.log(`\n${n - fails}/${n} verificações ok`);
if (fails) { console.error(`${fails} FALHA(S)`); process.exit(1); }
