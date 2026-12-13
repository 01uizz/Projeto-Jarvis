// Integrações do app: Pix (BR Code), mensagens (WhatsApp via servidor ou link), OAuth PKCE + Spotify, tudo com serviços simulados.
import { rulesProvider } from "@/features/agent/rulesProvider";
import { Agent } from "@/features/agent/agent";
import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";
import { buildPixCode, crc16, extractPixKey, isPixKey } from "../src/features/finance/brcode";
import { pixCharge } from "../src/features/agent/tools/pix";
import { messageSend, normalizeBR, resolveRecipient } from "../src/features/agent/tools/messaging";
import { challengeFor, buildAuthUrl, exchangeCode, refreshTokens } from "../src/integrations/oauth";
import { saveSession } from "../src/auth/authClient";
import { setServerUrl } from "../src/auth/serverConfig";
import { spotifyAuthUrl, spotifyFinish, spotifyPlay, spotifyPause, setSpotifyClientId, spotifyConnected, spotifyNowPlaying } from "../src/integrations/spotify";

const mkStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), _m: m }; };
const ls = mkStore(), ss = mkStore();
(globalThis as any).localStorage = ls; (globalThis as any).sessionStorage = ss;
(globalThis as any).window = { location: { origin: "https://jarvis.test" } };

let fails = 0, n = 0;
const ok = (c: unknown, m: string) => { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

(async () => {
  // ---- Pix BR Code
  ok(crc16("123456789") === "29B1", "CRC16-CCITT-FALSE confere com o vetor padrão (29B1)");
  const code = buildPixCode({ key: "luiz@email.com", name: "Luiz Silva", city: "São Paulo", amount: 12.5, description: "Almoço" });
  ok(code.startsWith("000201") && code.includes("br.gov.bcb.pix") && code.includes("luiz@email.com") && code.includes("540512.50") && code.includes("5802BR") && code.includes("5910LUIZ SILVA") && code.includes("6009SAO PAULO"), "BR Code traz chave, valor, país, nome e cidade (sem acento, maiúsculas)");
  ok(code.slice(-8, -4) === "6304" && code.slice(-4) === crc16(code.slice(0, -4)), "CRC no fim confere com o corpo");
  ok(buildPixCode({ key: "k", name: "A", city: "B" }).startsWith("000201"), "cobrança sem valor é aceita");
  let bad = false; try { buildPixCode({ key: "", name: "A", city: "B" }); } catch { bad = true; }
  let bad2 = false; try { buildPixCode({ key: "k", name: "A", city: "B", amount: -3 }); } catch { bad2 = true; }
  ok(bad && bad2, "rejeita chave vazia e valor inválido");

  ok(extractPixKey("Minha chave Pix é luiz@teste.com") === "luiz@teste.com" && extractPixKey("Chave Pix: 11999998888") === "11999998888" && extractPixKey("minha chave pix é 123.456.789-09") === "123.456.789-09" && extractPixKey("chave pix é abc") === null, "extrai a chave de frases naturais e recusa lixo");
  ok(isPixKey("a@b.com") && isPixKey("+5511999998888") && isPixKey("12345678909") && isPixKey("123e4567-e89b-12d3-a456-426614174000") && !isPixKey("é") && !isPixKey("abc"), "valida formatos de chave Pix");

  // ---- banco + agente
  const db = openNodeDatabase(); await migrate(db, MIGRATIONS);
  const client = new DataClient(db, { userId: () => "u1", deviceId: () => "d1" }) as any;
  await client.from("profiles").upsert?.({ id: "u1", display_name: "Luiz Teste" });
  const ctx = { db: client, userId: "u1", now: new Date("2026-12-12T12:00:00Z") } as any;

  let r = await pixCharge.execute({ amount: 30 }, ctx);
  ok(!r.ok && /chave Pix/i.test(r.message), "Pix sem chave pergunta a chave (não inventa)");
  await client.from("memories").insert({ user_id: "u1", content: "Chave Pix: 11999998888", category: "fact", source: "chat", confidence: 1, is_active: true });
  r = await pixCharge.execute({ amount: 30 }, ctx);
  ok(r.ok && /Nenhum dinheiro foi movimentado/.test(r.message) && (r.data as any).code.includes("11999998888") && (r.data as any).code.includes("5405" + "30.00"), "Pix usa a chave da memória e gera cobrança com valor, sem mover dinheiro");
  r = await pixCharge.execute({ amount: 5, key: "é" }, ctx);
  ok(!r.ok && /não parece uma chave Pix válida/.test(r.message), "chave inválida não gera código");
  r = await pixCharge.execute({ amount: "abc" }, ctx);
  ok(!r.ok, "valor ilegível não gera cobrança");

  // ---- mensagens
  ok(normalizeBR("(11) 98888-7777") === "5511988887777" && normalizeBR("+55 11 98888-7777") === "5511988887777" && normalizeBR("12") === null, "normaliza telefone BR");
  await client.from("memories").insert({ user_id: "u1", content: "Contato Maria: WhatsApp 11 97777-6666", category: "fact", source: "chat", confidence: 1, is_active: true });
  ok((await resolveRecipient("Maria", ctx))?.phone === "5511977776666" && (await resolveRecipient("Zé", ctx)) === null, "acha contato pelo nome na memória; desconhecido retorna nulo");
  r = await messageSend.execute({ to: "Maria", body: "Oi, tudo bem?" }, ctx);
  ok(r.ok && /NÃO enviei/.test(r.message) && r.message.includes("https://wa.me/5511977776666?text=Oi%2C%20tudo%20bem%3F"), "sem WhatsApp Business: diz que NÃO enviou e entrega o link com a mensagem pronta");
  r = await messageSend.execute({ to: "Fulano", body: "x" }, ctx);
  ok(!r.ok && /número/i.test(r.message), "destinatário desconhecido: pede o número");
  ok(messageSend.requiresConfirmation && messageSend.risk === "high" && messageSend.permission === "messaging", "envio exige confirmação, risco alto e permissão 'messaging'");
  const agent = new Agent(client, "u1");
  const res = await agent.handle("Mande uma mensagem no WhatsApp para a Maria dizendo oi");
  ok(res.actions.every((a) => a.status !== "success"), "pelo chat, sem permissão/confirmação, nada é enviado");

  // ---- envio real pelo servidor (renova a sessão sozinho; Meta/servidor simulados)
  setServerUrl("https://srv.test");
  saveSession({ user: { id: "u1", username: "luiz", email: null, display_name: "Luiz" }, access: "OLD", refresh: "R1", sessionId: "s", deviceId: "d" } as any);
  const srvCalls: string[] = []; let sentBody: any = null; let waConfigured = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url); const auth = init?.headers?.authorization ?? "";
    srvCalls.push(`${init?.method ?? "GET"} ${u.replace("https://srv.test", "")} ${auth}`);
    if (u.endsWith("/auth/refresh")) return json({ access_token: "NEW", refresh_token: "R2" });
    if (auth !== "Bearer NEW") return json({ error: "expired", code: "expired" }, 401);
    if (u.endsWith("/connectors/status")) return json({ whatsapp: { configured: waConfigured, owner: true } });
    if (u.endsWith("/connectors/whatsapp/send")) { sentBody = JSON.parse(init.body); return json({ id: "wamid.1" }); }
    return json({}, 404);
  }) as typeof fetch;
  r = await messageSend.execute({ to: "Maria", body: "Chego em 10 min" }, ctx);
  ok(r.ok && /Mensagem enviada pelo WhatsApp/.test(r.message) && sentBody?.to === "5511977776666" && sentBody?.text === "Chego em 10 min" && !/wa\.me/.test(r.message), "com o WhatsApp conectado no servidor: envia de verdade (não só o link)");
  ok(srvCalls.some((c) => c.startsWith("POST /auth/refresh")) && JSON.parse(ls.getItem("jarvis.session") ?? "{}").access !== "OLD", "token vencido: renova a sessão e tenta de novo, sem pedir login");
  waConfigured = false;
  r = await messageSend.execute({ to: "Maria", body: "Oi" }, ctx);
  ok(r.ok && /NÃO enviei/.test(r.message), "servidor sem credenciais da Meta: volta ao link e avisa que não enviou");
  globalThis.fetch = (async () => { throw new Error("offline"); }) as any;
  r = await messageSend.execute({ to: "Maria", body: "Oi" }, ctx);
  ok(r.ok && /NÃO enviei/.test(r.message), "servidor fora do ar: cai no link com aviso");
  globalThis.fetch = realFetch; saveSession(null); ls.removeItem("jarvis.server_url");

  // ---- OAuth PKCE
  ok(await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") === "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "PKCE: challenge S256 confere com o exemplo da RFC 7636");
  const u = new URL(buildAuthUrl({ authEndpoint: "https://x/auth", clientId: "cid", redirectUri: "https://r/app", scopes: ["a", "b"], state: "st", challenge: "ch" }));
  ok(u.searchParams.get("code_challenge_method") === "S256" && u.searchParams.get("scope") === "a b" && !u.search.includes("secret") && !u.search.includes("password"), "URL de autorização usa PKCE e não leva segredo/senha");
  const calls: any[] = [];
  const tokenFetch = (async (url: any, init: any) => { calls.push({ url: String(url), body: String(init.body) }); return json({ access_token: "AT" + calls.length, refresh_token: "RT", expires_in: 3600 }); }) as typeof fetch;
  const t1 = await exchangeCode({ tokenEndpoint: "https://t", clientId: "cid", redirectUri: "https://r/app", code: "c", verifier: "v" }, tokenFetch, 1000);
  ok(t1.access === "AT1" && t1.expires_at === 1000 + 3600_000 && calls[0].body.includes("code_verifier=v") && !calls[0].body.includes("client_secret"), "troca do código usa verifier e nenhum client_secret");
  const t2 = await refreshTokens({ tokenEndpoint: "https://t", clientId: "cid", tokens: t1 }, tokenFetch, 5000);
  ok(t2.refresh === "RT" && t2.access === "AT2", "renovação mantém o refresh token");
  let denied = false; try { await exchangeCode({ tokenEndpoint: "https://t", clientId: "c", redirectUri: "r", code: "c", verifier: "v" }, (async () => json({ error: "invalid_grant" }, 400)) as any); } catch { denied = true; }
  ok(denied, "autorização recusada vira erro claro");

  // ---- Spotify
  let e1 = ""; try { await spotifyAuthUrl(); } catch (e: any) { e1 = e.message; }
  ok(/Client ID/.test(e1), "sem Client ID: pede o Client ID (não finge)");
  setSpotifyClientId("CID123");
  const au = new URL(await spotifyAuthUrl());
  ok(au.hostname === "accounts.spotify.com" && au.searchParams.get("redirect_uri") === "https://jarvis.test/app" && au.searchParams.get("client_id") === "CID123", "abre o login no site do Spotify com o redirect certo");
  const pend = JSON.parse(ss.getItem("jarvis.spotify.pending")!);
  ok(await spotifyFinish("?code=abc&state=FORJADO") === false && !spotifyConnected(), "resposta com state forjado é ignorada (CSRF)");
  const spFetch = (async (url: any, init: any) => {
    const s = String(url);
    if (s.includes("/api/token")) return json({ access_token: "SPAT", refresh_token: "SPRT", expires_in: 3600 });
    if (s.includes("/search")) return json({ tracks: { items: [{ name: "Faroeste", uri: "spotify:track:1", artists: [{ name: "Legião Urbana" }] }] } });
    if (s.endsWith("/me/player/play") || s.endsWith("/me/player/pause")) return (globalThis as any).__spStatus ? new Response("", { status: (globalThis as any).__spStatus }) : new Response(null, { status: 204 });
    if (s.includes("currently-playing")) return json({ item: { name: "Faroeste", artists: [{ name: "Legião Urbana" }] } });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  ok(await spotifyFinish(`?code=abc&state=${pend.state}`, spFetch) === true && spotifyConnected(), "state correto conclui a conexão e guarda só o token");
  ok(!JSON.stringify([...ls._m.values()]).match(/senha|password/i), "nenhuma senha é guardada no aparelho");
  ok(await spotifyPlay("faroeste", spFetch) === "Faroeste — Legião Urbana", "toca a música encontrada");
  ok(await spotifyNowPlaying(spFetch) === "Faroeste — Legião Urbana", "diz o que está tocando");
  (globalThis as any).__spStatus = 403; let m403 = ""; try { await spotifyPause(spFetch); } catch (e: any) { m403 = e.message; }
  (globalThis as any).__spStatus = 404; let m404 = ""; try { await spotifyPause(spFetch); } catch (e: any) { m404 = e.message; }
  ok(/Premium/.test(m403) && /aparelho/.test(m404), "403 explica Premium; 404 explica aparelho sem Spotify aberto");
  // ---- regras locais (funcionam sem IA)
  const plan = async (t: string) => (await rulesProvider.plan(t, { now: new Date("2026-12-12T12:00:00Z") })) as any;
  let pl = await plan("Gere um Pix de R$ 30,50 para receber");
  ok(pl.tool === "pix_charge" && pl.params.amount === 30.5, "“gere um Pix de R$ 30,50” vira cobrança (não pagamento)");
  pl = await plan("Pague um pix de R$ 50 para o João");
  ok(pl.tool === "payment_execute", "“pague um Pix” continua indo para pagamento (bloqueado/não conectado)");
  pl = await plan("Mande uma mensagem no WhatsApp para a Maria dizendo que já estou chegando");
  ok(pl.tool === "message_send" && pl.params.to === "Maria" && pl.params.body === "Já estou chegando", "WhatsApp: separa destinatário e texto (não manda a frase inteira)");
  pl = await plan("Mande uma mensagem para 11 98888-7777 dizendo oi");
  ok(pl.tool === "message_send" && /98888-7777/.test(pl.params.to) && pl.params.body === "Oi", "WhatsApp por número");
  pl = await plan("Mande uma mensagem para a Maria");
  ok(pl.kind === "reply" && /O que devo dizer/.test(pl.text), "sem texto: pergunta o que dizer");
  pl = await plan("Toque Faroeste Caboclo no Spotify");
  ok(pl.tool === "spotify_play" && pl.params.query === "Faroeste Caboclo", "Spotify: tocar por nome");
  pl = await plan("Pausa a música"); ok(pl.tool === "spotify_pause", "Spotify: pausar");
  pl = await plan("Próxima música"); ok(pl.tool === "spotify_next", "Spotify: próxima");
  pl = await plan("O que está tocando?"); ok(pl.tool === "spotify_now_playing", "Spotify: o que está tocando");
  pl = await plan("Guarde que minha chave Pix é luiz@teste.com"); ok(pl.tool === "memory_save", "guardar a chave Pix vai para a memória");
  pl = await plan("Crie uma tarefa para comprar pão amanhã"); ok(pl.tool === "create_task", "tarefas continuam funcionando");

  process.exit(fails ? 1 : 0);
})();
