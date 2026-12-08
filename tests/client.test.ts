import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }

async function main() {
  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  let g = 0;
  const mk = (uid: string) => new DataClient(db, { userId: () => uid, deviceId: () => "d", uuid: () => `id-${++g}` });
  const c = mk("u1"), other = mk("u2");

  const ins = await c.from("tasks").insert({ user_id: "u1", title: "A", status: "pending", due_at: "2026-12-01T10:00:00Z" }).select("id").single();
  ok(!ins.error && ins.data.id, "insert().select().single() devolve o id");
  await c.from("tasks").insert({ user_id: "u1", title: "B", status: "done" });
  await c.from("tasks").insert([{ user_id: "u1", title: "C", status: "pending", due_at: "2026-11-01T10:00:00Z" }]);

  const all = await c.from("tasks").select("*").eq("user_id", "u1").order("title", { ascending: false });
  ok(all.data.length === 3 && all.data[0].title === "C", "select/eq/order");
  const pend = await c.from("tasks").select("title").eq("status", "pending").gte("due_at", "2026-11-15").lte("due_at", "2026-12-31");
  ok(pend.data.length === 1 && pend.data[0].title === "A" && Object.keys(pend.data[0]).join() === "title", "gte/lte e projeção de colunas");
  const cnt = await c.from("tasks").select("id", { count: "exact", head: true }).eq("status", "pending");
  ok(cnt.count === 2 && cnt.data === null, "count exact + head");
  const inn = await c.from("tasks").select("title").in("title", ["A", "B"]).order("title");
  ok(inn.data.length === 2, "in");
  const lk = await c.from("tasks").select("title").ilike("title", "a%");
  ok(lk.data.length === 1, "ilike");
  const nul = await c.from("tasks").select("id").is("due_at", null);
  ok(nul.data.length === 1, "is null");
  const lim = await c.from("tasks").select("id").limit(2);
  ok(lim.data.length === 2, "limit");

  const upd = await c.from("tasks").update({ status: "done" }).eq("id", ins.data.id).select("id, status");
  ok(upd.data.length === 1 && upd.data[0].status === "done", "update().eq().select()");
  const outbox = await db.all("SELECT * FROM sync_outbox");
  ok(outbox.length === 4 + 0 || outbox.length >= 4, "escritas entram na fila de sincronização");

  const ms = await c.from("tasks").select("id").eq("title", "zzz").maybeSingle();
  ok(ms.data === null && !ms.error, "maybeSingle sem resultado = null");
  const sg = await c.from("tasks").select("id").eq("title", "zzz").single();
  ok(sg.error?.code === "PGRST116", "single sem resultado = erro");

  const del = await c.from("tasks").delete().eq("title", "B").select("id");
  ok(del.data.length === 1 && (await c.from("tasks").select("id")).data.length === 2, "delete lógico");

  // upsert por user_id,permission
  await c.from("user_permissions").upsert({ user_id: "u1", permission: "tasks", granted: true }, { onConflict: "user_id,permission" });
  await c.from("user_permissions").upsert({ user_id: "u1", permission: "tasks", granted: false }, { onConflict: "user_id,permission" });
  const perms = await c.from("user_permissions").select("permission, granted").eq("user_id", "u1");
  ok(perms.data.length === 1 && perms.data[0].granted === false, "upsert composto sem duplicar; boolean volta como boolean");
  await c.from("user_settings").upsert({ user_id: "u1", autonomy_level: 1 }, { onConflict: "user_id" });
  await c.from("user_settings").upsert({ user_id: "u1", autonomy_level: 2 }, { onConflict: "user_id" });
  const st = await c.from("user_settings").select("autonomy_level").eq("user_id", "u1").maybeSingle();
  ok(st.data?.autonomy_level === 2, "upsert por user_id");

  // isolamento ("RLS")
  ok((await other.from("tasks").select("id")).data.length === 0, "outro usuário não lê");
  const intr = await other.from("tasks").insert({ user_id: "u1", title: "intruso" }).select("id");
  ok(intr.error?.code === "42501", "inserir para outro usuário é negado");
  const upo = await other.from("tasks").update({ title: "hack" }).eq("id", ins.data.id).select("id");
  ok(upo.data.length === 0, "outro usuário não altera");

  // erros
  const badc = await c.from("tasks").select("nao_existe");
  ok(badc.error?.code === "42703" || badc.error?.code === "22023", "coluna inexistente = erro");
  const badt = await c.from("tabela_x").select("id");
  ok(!!badt.error, "tabela inexistente = erro");
  const inj = await c.from("tasks").select("id").eq("title; DROP TABLE tasks", "x");
  ok(!!inj.error && (await db.all("SELECT name FROM sqlite_master WHERE name='tasks'")).length === 1, "nome de coluna malicioso recusado");
  const val = await c.from("tasks").select("id").eq("title", "'; DROP TABLE tasks; --");
  ok(!val.error && (await db.all("SELECT name FROM sqlite_master WHERE name='tasks'")).length === 1, "valor malicioso é só dado");

  await db.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
