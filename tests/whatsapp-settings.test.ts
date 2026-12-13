// WhatsApp: configuração pelo app, diagnóstico das credenciais, registro de respostas e restrição ao dono do servidor (Meta simulada).
import { createHmac } from "node:crypto";
import { createJarvisServer } from "../server/app";
import { checkCredentials, validateSettings } from "../server/connectors/whatsapp";

let fails = 0, n = 0;
const ok = (c: unknown, m: string) => { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); };
const APP_SECRET = "segredo-do-app-meta";
const sign = (raw: string) => "sha256=" + createHmac("sha256", APP_SECRET).update(raw).digest("hex");
const inbound = (id: string, from: string, text: string) => ({ entry: [{ changes: [{ value: { contacts: [{ wa_id: from }], messages: [{ id, from, type: "text", text: { body: text } }] } }] }] });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

(async () => {
  // validação
  let m1 = ""; try { validateSettings({ enabled: true, allowed: [], ownerName: "Luiz", maxPerHour: 6 }); } catch (e: any) { m1 = e.message; }
  let m2 = ""; try { validateSettings({ enabled: false, allowed: ["123"], ownerName: "Luiz", maxPerHour: 6 }); } catch (e: any) { m2 = e.message; }
  let m3 = ""; try { validateSettings({ enabled: false, allowed: [], ownerName: "", maxPerHour: 6 }); } catch (e: any) { m3 = e.message; }
  let m4 = ""; try { validateSettings({ enabled: false, allowed: [], ownerName: "L", maxPerHour: 99 }); } catch (e: any) { m4 = e.message; }
  ok(/ao menos um número/.test(m1) && /Número inválido/.test(m2) && /seu nome/.test(m3) && /entre 1 e 30/.test(m4), "validação recusa: ligar sem números, número inválido, sem nome, limite fora da faixa");
  const v = validateSettings({ enabled: true, allowed: ["(11) 98888-7777", "5511988887777", "+55 21 97777-6666"], ownerName: " Luiz ", maxPerHour: 4 });
  ok(v.allowed.length === 2 && v.allowed[0] === "5511988887777" && v.ownerName === "Luiz", "normaliza e remove números repetidos");

  // diagnóstico das credenciais (Meta simulada)
  const meta = (status: number, body: unknown) => (async () => json(body, status)) as typeof fetch;
  const cfg = { token: "T", phoneNumberId: "P", verifyToken: "v", appSecret: "s" };
  const good = await checkCredentials(cfg, meta(200, { display_phone_number: "+55 11 98888-7777", verified_name: "Loja do Luiz", quality_rating: "GREEN" }));
  ok(good.ok && good.displayPhone === "+55 11 98888-7777" && good.verifiedName === "Loja do Luiz", "teste de credenciais: token e ID certos mostram o número conectado");
  const badTok = await checkCredentials(cfg, meta(401, { error: { code: 190, message: "expired" } }));
  const badId = await checkCredentials(cfg, meta(400, { error: { code: 100, message: "Unsupported get request" } }));
  ok(!badTok.ok && /token/.test((badTok as any).message) && !badId.ok && /Phone number ID/.test((badId as any).message), "teste de credenciais: explica token expirado e ID errado");
  const net = await checkCredentials(cfg, (async () => { throw new Error("x"); }) as any);
  ok(!net.ok && /internet/.test((net as any).message), "teste de credenciais: falha de rede explicada");

  // servidor
  const sent: any[] = []; let metaMode: "ok" | "badtoken" = "ok";
  const fetchFn = (async (url: any, init: any) => {
    if (init?.method === "POST") { sent.push(JSON.parse(init.body)); return json({ messages: [{ id: "w" + sent.length }] }); }
    return metaMode === "ok" ? json({ display_phone_number: "+55 11 98888-7777", verified_name: "Luiz" }) : json({ error: { code: 190 } }, 401);
  }) as typeof fetch;
  const srv = createJarvisServer({ secret: "segredo-de-teste-123456", fetchFn, aiComplete: async () => "Oi! O Luiz já vê isso.", whatsapp: { token: "T", phoneNumberId: "P", verifyToken: "vt", appSecret: APP_SECRET, autoReply: { enabled: false, allowed: [], ownerName: "Luiz" } } });
  const base = `http://127.0.0.1:${await srv.listen(0)}`;
  const reg = async (username: string) => ((await (await fetch(base + "/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password: "senha-forte-1", device: { id: "d-" + username } }) })).json()) as any);
  const owner = (await reg("luiz")).access_token ?? "";
  const other = (await reg("intruso")).access_token ?? "";
  const call = (path: string, t: string, method = "GET", body?: unknown) => fetch(base + path, { method, headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  const pre = await fetch(base + "/connectors/whatsapp/settings", { method: "OPTIONS", headers: { origin: "https://app.test", "access-control-request-method": "PUT", "access-control-request-headers": "authorization, content-type" } });
  ok(/PUT/.test(pre.headers.get("access-control-allow-methods") ?? "") && /authorization/.test(pre.headers.get("access-control-allow-headers") ?? ""), "CORS: o navegador pode fazer PUT nas configurações (preflight)");
  const so = await (await call("/connectors/status", owner)).json() as any, si = await (await call("/connectors/status", other)).json() as any;
  ok(so.whatsapp.configured === true && so.whatsapp.owner === true && si.whatsapp.configured === false && si.whatsapp.owner === false, "status: só o dono (primeiro usuário) enxerga o WhatsApp como disponível");
  const statuses = await Promise.all([call("/connectors/whatsapp/send", other, "POST", { to: "11988887777", text: "oi" }), call("/connectors/whatsapp/settings", other), call("/connectors/whatsapp/test", other, "POST"), call("/connectors/whatsapp/log", other), call("/connectors/whatsapp/settings", other, "PUT", { enabled: false, allowed: [], ownerName: "X", maxPerHour: 3 })]);
  ok(statuses.every((r) => r.status === 403) && sent.length === 0, "outro usuário cadastrado NÃO envia, lê nem altera o WhatsApp do dono (403)");

  const g0 = await (await call("/connectors/whatsapp/settings", owner)).json() as any;
  ok(g0.settings.enabled === false && g0.aiAvailable === true && g0.webhookPath === "/webhooks/whatsapp" && !JSON.stringify(g0).includes('"T"'), "dono lê as configurações (sem expor token)");
  const bad = await call("/connectors/whatsapp/settings", owner, "PUT", { enabled: true, allowed: [], ownerName: "Luiz", maxPerHour: 6 });
  ok(bad.status === 400, "ligar sem número autorizado é recusado (400)");
  const put = await call("/connectors/whatsapp/settings", owner, "PUT", { enabled: true, allowed: ["11 98888-7777"], ownerName: "Luiz", maxPerHour: 3 });
  ok(put.status === 200 && ((await put.json()) as any).settings.allowed[0] === "5511988887777", "dono salva e liga a resposta automática pelo app");
  const st2 = await (await call("/connectors/status", owner)).json() as any;
  ok(st2.whatsapp.autoReply === true, "status reflete a configuração salva (vale mais que a variável de ambiente)");

  const hook = async (obj: unknown) => { const raw = JSON.stringify(obj); const r = await fetch(base + "/webhooks/whatsapp", { method: "POST", headers: { "x-hub-signature-256": sign(raw) }, body: raw }); return (await r.json()) as any; };
  const r1 = await hook(inbound("m1", "5511988887777", "SEGREDO-DA-MENSAGEM-RECEBIDA"));
  const r2 = await hook(inbound("m2", "5521977776666", "oi"));
  ok(r1.results[0].replied === true && sent.length === 1 && r2.results[0].reason === "not_allowed", "webhook usa a lista salva: autorizado responde, desconhecido não");
  const lg = await (await call("/connectors/whatsapp/log", owner)).json() as any;
  ok(lg.log.length === 2 && lg.log.some((e: any) => e.replied === 1 && /Assistente JARVIS/.test(e.reply_text ?? "") === false && /Oi! O Luiz/.test(e.reply_text)) && lg.log.some((e: any) => e.reason === "not_allowed"), "registro mostra o que foi respondido e quem foi barrado");
  ok(!JSON.stringify(lg).includes("SEGREDO-DA-MENSAGEM-RECEBIDA"), "o registro não guarda o texto que a pessoa escreveu");
  await hook(inbound("m3", "5511988887777", "de novo")); await hook(inbound("m4", "5511988887777", "e de novo"));
  const r5 = await hook(inbound("m5", "5511988887777", "mais uma"));
  ok(r5.results[0].reason === "rate_limited", "limite por hora salvo pelo app (3) é aplicado");

  const t1 = await (await call("/connectors/whatsapp/test", owner, "POST")).json() as any;
  ok(t1.ok === true && t1.displayPhone === "+55 11 98888-7777", "botão de teste confirma o número conectado");
  metaMode = "badtoken";
  const t2 = await (await call("/connectors/whatsapp/test", owner, "POST")).json() as any;
  ok(t2.ok === false && /token/.test(t2.message), "teste com token expirado explica o problema");
  const off = await call("/connectors/whatsapp/settings", owner, "PUT", { enabled: false, allowed: ["11 98888-7777"], ownerName: "Luiz", maxPerHour: 3 });
  const r6 = await hook(inbound("m6", "5511988887777", "oi")); 
  ok(off.status === 200 && r6.results[0].reason === "auto_reply_off", "desligar pelo app para as respostas na hora");
  await srv.close();

  // IA ausente: não deixa ligar
  const noAi = createJarvisServer({ secret: "segredo-de-teste-123456", whatsapp: { token: "T", phoneNumberId: "P", verifyToken: "vt", appSecret: APP_SECRET } });
  const b2 = `http://127.0.0.1:${await noAi.listen(0)}`;
  const t = ((await (await fetch(b2 + "/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "dono", password: "senha-forte-1", device: { id: "d" } }) })).json()) as any).access_token;
  const r = await fetch(b2 + "/connectors/whatsapp/settings", { method: "PUT", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ enabled: true, allowed: ["11988887777"], ownerName: "Luiz", maxPerHour: 3 }) });
  ok(r.status === 409, "sem IA no servidor não dá para ligar a resposta automática (409, explica)");
  await noAi.close();

  // dono definido por variável
  const named = createJarvisServer({ secret: "segredo-de-teste-123456", ownerUsername: "Chefe", whatsapp: { token: "T", phoneNumberId: "P", verifyToken: "vt", appSecret: APP_SECRET } });
  const b3 = `http://127.0.0.1:${await named.listen(0)}`;
  const rg = async (u: string) => ((await (await fetch(b3 + "/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: "senha-forte-1", device: { id: u } }) })).json()) as any).access_token;
  const a1 = await rg("primeiro"), a2 = await rg("chefe");
  const s1 = await (await fetch(b3 + "/connectors/status", { headers: { authorization: `Bearer ${a1}` } })).json() as any, s2 = await (await fetch(b3 + "/connectors/status", { headers: { authorization: `Bearer ${a2}` } })).json() as any;
  ok(s1.whatsapp.owner === false && s2.whatsapp.owner === true, "JARVIS_OWNER define quem é o dono (case-insensitive), mesmo que não seja o primeiro");
  await named.close();

  console.log(`\n${n - fails}/${n} verificações passaram`);
  process.exit(fails ? 1 : 0);
})();
