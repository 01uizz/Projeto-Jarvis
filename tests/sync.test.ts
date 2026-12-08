import { createJarvisServer } from "../server/app";
import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { Repo } from "../src/data/repo";
import { SyncEngine } from "../src/sync/engine";
import { HttpTransport } from "../src/sync/transport";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }

let clock = 1_700_000_000_000;
const tick = (ms = 1000) => (clock += ms);

async function main() {
  const srv = createJarvisServer({ secret: "segredo-de-teste-123456", now: () => clock, maxLoginFailures: 3, accessTtlSec: 60 });
  const port = await srv.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  const get = async (path: string, token?: string) => {
    const r = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.status, json: await r.json() as any };
  };

  // saúde e auth
  ok((await get("/health")).json.ok === true, "health responde");
  const reg = await post("/auth/register", { username: "Luiz", email: "l@x.com", password: "senha-forte-1", device: { id: "devA", name: "Celular", platform: "android" } });
  ok(reg.status === 201 && reg.json.access_token, "cadastro cria conta e sessão");
  ok((await post("/auth/register", { username: "luiz", password: "outra-senha-1" })).status === 409, "usuário duplicado (sem diferenciar maiúsculas)");
  ok((await post("/auth/register", { username: "ab", password: "senha-forte-1" })).status === 400, "usuário curto recusado");
  ok((await post("/auth/register", { username: "novo", password: "123" })).status === 400, "senha curta recusada");
  ok((await get("/auth/username-available?u=LUIZ")).json.available === false, "username_available detecta ocupado");
  ok((await get("/auth/username-available?u=livre")).json.available === true, "username_available detecta livre");
  const hash = (srv.db.prepare("SELECT pw_hash FROM users").get() as any).pw_hash;
  ok(!hash.includes("senha-forte-1") && hash.length === 128, "senha guardada só como hash scrypt");

  const bad = await post("/auth/login", { identifier: "luiz", password: "errada" });
  ok(bad.status === 401, "senha errada = 401");
  await post("/auth/login", { identifier: "luiz", password: "errada" });
  await post("/auth/login", { identifier: "luiz", password: "errada" });
  ok((await post("/auth/login", { identifier: "luiz", password: "senha-forte-1" })).status === 429, "limite de tentativas bloqueia");
  tick(16 * 60_000);
  const login = await post("/auth/login", { identifier: "l@x.com", password: "senha-forte-1", device: { id: "devB", name: "Notebook", platform: "desktop" } });
  ok(login.status === 200, "login por e-mail após a janela");
  ok((await get("/auth/me")).status === 401, "rota protegida sem token = 401");

  // dois aparelhos com bancos locais
  const mkDev = async (tok: any, did: string) => {
    const db = openNodeDatabase();
    await migrate(db, MIGRATIONS);
    let tokens = { access: tok.access_token, refresh: tok.refresh_token };
    let g = 0;
    const ctx = { userId: () => reg.json.user.id, deviceId: () => did, uuid: () => `${did}-${++g}-${Math.random().toString(36).slice(2)}`, now: () => new Date(clock).toISOString() };
    const eng = new SyncEngine(db, new HttpTransport(base, { get: () => tokens, set: (t) => { if (t) tokens = t; } }), { now: () => clock });
    return { db, ctx, eng, tokens: () => tokens, repo: (t: string) => new Repo(db, t, ctx) };
  };
  const A = await mkDev(reg.json, "devA");
  const B = await mkDev(login.json, "devB");

  // offline: servidor indisponível não perde nada
  const dead = new SyncEngine(A.db, new HttpTransport("http://127.0.0.1:1", { get: () => A.tokens(), set: () => {} }), { now: () => clock });
  const t1 = await A.repo("tasks").insert({ title: "Tarefa offline" });
  const off = await dead.sync();
  ok(off.offline === true && (await A.eng.pending()) === 1, "sem rede: relatório offline e fila preservada");

  // volta a rede
  tick();
  const r1 = await A.eng.sync();
  ok(r1.pushed === 1 && (await A.eng.pending()) === 0, "com rede: fila enviada e esvaziada");
  const rb = await B.eng.sync();
  ok(rb.pulled >= 1 && (await B.repo("tasks").get(t1.id))?.title === "Tarefa offline", "aparelho B recebe a tarefa");

  // idempotência: reenviar o mesmo op_id não duplica
  const row = srv.db.prepare("SELECT COUNT(*) n FROM server_rows").get() as any;
  const ops = [{ op_id: "fixo-1", table: "tasks", row_id: "tk-x", op: "upsert", data: { id: "tk-x", title: "idem", created_at: new Date(clock).toISOString(), updated_at: new Date(clock).toISOString(), _changed: ["title"] }, base_rev: 0 }];
  const p1 = await post("/sync/push", { ops }, A.tokens().access);
  const p2 = await post("/sync/push", { ops }, A.tokens().access);
  const after = srv.db.prepare("SELECT COUNT(*) n FROM server_rows").get() as any;
  ok(p2.json.results[0].duplicate === true && after.n === row.n + 1 && p1.status === 200, "reenvio com mesmo op_id não duplica");

  // conflito por campo: A muda título, B muda prioridade, ambos offline
  tick();
  await A.eng.sync(); await B.eng.sync();
  tick();
  await A.repo("tasks").update(t1.id, { title: "Título do A" });
  tick();
  await B.repo("tasks").update(t1.id, { priority: "alta" });
  await B.eng.sync(); tick(); await A.eng.sync(); await B.eng.sync();
  const fa = await A.repo("tasks").get(t1.id), fb = await B.repo("tasks").get(t1.id);
  ok(fa?.title === "Título do A" && fa?.priority === "alta", "campos diferentes: as duas alterações sobrevivem (A)");
  ok(fb?.title === "Título do A" && fb?.priority === "alta", "campos diferentes: as duas alterações sobrevivem (B)");

  // mesmo campo: vence a mais recente, perdedora fica registrada
  tick();
  await A.repo("tasks").update(t1.id, { title: "A mais antigo" });
  tick(5000);
  await B.repo("tasks").update(t1.id, { title: "B mais novo" });
  await B.eng.sync();
  tick();
  const rA = await A.eng.sync();
  ok(rA.conflicts === 1, "mesmo campo: conflito registrado no aparelho que perdeu");
  await B.eng.sync();
  ok((await A.repo("tasks").get(t1.id))?.title === "B mais novo", "mais recente prevalece");
  const conf = (await get("/sync/conflicts", A.tokens().access)).json.conflicts;
  ok(conf.length >= 1 && conf[0].field === "title", "servidor guarda a versão perdida");
  const localConf = await A.db.all("SELECT * FROM sync_conflicts");
  ok(localConf.length === 1, "conflito visível localmente (sync_conflicts)");

  // exclusão propaga
  tick();
  await A.repo("tasks").softDelete(t1.id);
  await A.eng.sync(); tick(); await B.eng.sync();
  ok((await B.repo("tasks").get(t1.id)) === null, "exclusão em A some em B");

  // JSON e booleano atravessam o sync
  tick();
  const perm = await A.repo("user_permissions").insert({ permission: "tasks", granted: true });
  await A.eng.sync(); await B.eng.sync();
  const pb = await B.repo("user_permissions").get(perm.id);
  ok(pb?.granted === true, "booleano sincroniza");

  // isolamento entre contas
  const reg2 = await post("/auth/register", { username: "outra", password: "senha-forte-2", device: { id: "devC" } });
  const pull2 = await get("/sync/pull?since=0", reg2.json.access_token);
  ok(pull2.json.changes.length === 0, "outra conta não vê dados alheios");
  const hack = await post("/sync/push", { ops: [{ op_id: "h1", table: "tasks", row_id: t1.id, op: "upsert", data: { id: t1.id, title: "invasor", updated_at: new Date(clock + 99999).toISOString(), _changed: ["title"] }, base_rev: 0 }] }, reg2.json.access_token);
  const still = srv.db.prepare("SELECT data FROM server_rows WHERE user_id = ? AND row_id = ?").get(reg.json.user.id, t1.id) as any;
  ok(!still.data.includes("invasor"), "outra conta não altera linha alheia mesmo com o mesmo id");
  ok(hack.status === 200, "push de outra conta fica no espaço dela");
  const bt = await post("/sync/push", { ops: [{ op_id: "h2", table: "app_releases", row_id: "x", op: "upsert", data: { id: "x" }, base_rev: 0 }] }, reg2.json.access_token);
  ok(bt.json.results[0].status === "rejected", "tabela global/desconhecida rejeitada");

  // token adulterado
  ok((await get("/sync/pull", A.tokens().access.slice(0, -3) + "abc")).status === 401, "token adulterado recusado");

  // expiração + refresh automático
  tick(120_000);
  ok((await get("/sync/pull?since=0", A.tokens().access)).status === 401, "token de acesso expira");
  const before = A.tokens().access;
  tick();
  const rr = await A.eng.sync();
  ok(!rr.error && A.tokens().access !== before, "motor renova o token sozinho");

  // revogação imediata
  const devs = (await get("/devices", A.tokens().access)).json.devices;
  const devB = devs.find((d: any) => d.device_id === "devB");
  ok(devs.length >= 2 && devB, "lista de aparelhos");
  const rv = await fetch(`${base}/devices/${devB.id}`, { method: "DELETE", headers: { authorization: `Bearer ${A.tokens().access}` } });
  ok(rv.status === 200, "revogar aparelho");
  await B.repo("tasks").insert({ title: "depois de revogado" });
  tick();
  const rrv = await B.eng.sync();
  ok(!!rrv.error && (await B.eng.pending()) === 1, "aparelho revogado não sincroniza e mantém dados locais");
  const rf = await post("/auth/refresh", { refresh_token: login.json.refresh_token });
  ok(rf.status === 401, "refresh do aparelho revogado falha");

  // troca de senha derruba as outras sessões
  const l3 = await post("/auth/login", { identifier: "luiz", password: "senha-forte-1", device: { id: "devD" } });
  const cp = await post("/auth/password", { current_password: "senha-forte-1", new_password: "nova-senha-99" }, A.tokens().access);
  ok(cp.status === 200, "troca de senha");
  ok((await get("/auth/me", l3.json.access_token)).status === 401, "troca de senha desconecta outras sessões");
  ok((await post("/auth/login", { identifier: "luiz", password: "nova-senha-99" })).status === 200, "login com a senha nova");

  // SSE avisa
  const ctl = new AbortController();
  const sse = await fetch(base + "/sync/events", { headers: { authorization: `Bearer ${A.tokens().access}` }, signal: ctl.signal });
  const reader = sse.body!.getReader();
  await reader.read();
  tick();
  await A.repo("tasks").insert({ title: "dispara evento" });
  await A.eng.sync();
  const chunk = new TextDecoder().decode((await reader.read()).value);
  ok(chunk.includes("event: change"), "SSE avisa que há mudança");
  ctl.abort();

  // backup do servidor
  const bk = (await get("/backup", A.tokens().access)).json;
  ok(bk.rows.length > 0 && bk.rows.every((r: any) => r.row.user_id === reg.json.user.id), "backup do servidor traz só os dados da conta");

  await srv.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
