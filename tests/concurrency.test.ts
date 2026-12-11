// Regressão do erro "no such savepoint": várias escritas ao mesmo tempo no banco local (como o app faz no navegador).
import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "ok  " : "FALHA ") + m); if (!c) fails++; };

(async () => {
  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  const c = new DataClient(db, { userId: () => "u1", deviceId: () => "d1" });
  const jobs: Promise<unknown>[] = [];
  for (let i = 0; i < 40; i++) {
    jobs.push(c.from("tasks").insert({ user_id: "u1", title: `t${i}`, status: "pending" }));
    jobs.push(c.from("profiles").upsert({ user_id: "u1", display_name: `n${i}` }, { onConflict: "user_id" }));
    jobs.push(c.from("user_settings").upsert({ user_id: "u1", autonomy_level: i % 4 }, { onConflict: "user_id" }));
  }
  const res = (await Promise.all(jobs)) as Array<{ error: unknown }>;
  ok(res.every((r) => !r.error), `120 escritas simultâneas sem erro (${res.filter((r) => r.error).length} falhas)`);
  const n = await c.from("tasks").select("id", { count: "exact", head: true });
  ok(n.count === 40, "todas as 40 tarefas gravadas");
  const p = await c.from("profiles").select("id");
  ok(p.data.length === 1, "upserts concorrentes não duplicam o perfil");
  // Uma transação que falha desfaz tudo e não trava as próximas.
  let boom = false;
  try { await db.transaction(async () => { await db.run("DELETE FROM tasks"); throw new Error("x"); }); } catch { boom = true; }
  ok(boom && (await db.get<{ n: number }>("SELECT COUNT(*) n FROM tasks"))!.n === 40, "rollback restaura os dados");
  ok((await c.from("tasks").insert({ user_id: "u1", title: "depois", status: "pending" })).error === null, "banco continua utilizável depois do rollback");
  process.exit(fails ? 1 : 0);
})();
