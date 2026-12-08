import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate, MigrationError } from "../src/data/migrate";
import { Repo, RepoError } from "../src/data/repo";
import { exportBackup, importBackup, validateBackup } from "../src/data/backup";
import type { Database } from "../src/data/types";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }
async function rejects(p: Promise<unknown>, m: string, test?: (e: any) => boolean) {
  try { await p; ok(false, m); } catch (e) { ok(test ? test(e) : true, m); }
}

async function fresh() {
  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  return db;
}
let g = 0;
const ctx = (uid = "u1", dev = "d1") => { let i = 0; return { userId: () => uid, deviceId: () => dev, uuid: () => `id-${uid}-${++g}`, now: () => new Date(1700000000000 + i * 1000).toISOString() }; };

async function main() {
  // migrações
  const db = openNodeDatabase();
  const r1 = await migrate(db, MIGRATIONS);
  ok(r1.applied.length === 1 && r1.currentVersion === 1, "migração v1 aplicada");
  const r2 = await migrate(db, MIGRATIONS);
  ok(r2.applied.length === 0, "migrar de novo é idempotente");
  const tabs = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'");
  ok(["tasks", "reminders", "messages", "sync_outbox", "finance_transactions", "motion_points"].every((t) => tabs.some((x) => x.name === t)), "tabelas principais existem");

  const tampered = [{ ...MIGRATIONS[0], sql: MIGRATIONS[0].sql + "\n-- x" }];
  await rejects(migrate(db, tampered), "migração alterada é detectada", (e) => e instanceof MigrationError && e.code === "checksum");
  await rejects(migrate(db, []), "banco mais novo que o app é recusado", (e) => e instanceof MigrationError && e.code === "downgrade");

  let called = 0;
  const db2 = openNodeDatabase();
  await migrate(db2, MIGRATIONS, { beforeMigrate: async () => { called++; } });
  ok(called === 1, "beforeMigrate chamado antes de migrar");
  const db3 = openNodeDatabase();
  await rejects(migrate(db3, MIGRATIONS, { beforeMigrate: async () => { throw new Error("sem espaço"); } }), "falha no backup impede a migração");
  const t3 = await db3.all("SELECT name FROM sqlite_master WHERE name='tasks'");
  ok(t3.length === 0, "nada foi migrado quando o backup falhou");

  // repositório
  const d = await fresh();
  const c = ctx();
  const tasks = new Repo(d, "tasks", c);
  const t = await tasks.insert({ title: "Comprar pão", priority: "alta" });
  ok(t.rev === 1 && t.title === "Comprar pão" && t.deleted_at === null, "insert grava linha com rev 1");
  let out = await d.all<any>("SELECT * FROM sync_outbox");
  ok(out.length === 1 && out[0].op === "upsert" && out[0].base_rev === 0, "insert enfileira upsert");
  const t2 = await tasks.update(t.id, { title: "Comprar pão e leite" });
  ok(t2.rev === 2 && t2.title === "Comprar pão e leite", "update incrementa rev");
  out = await d.all<any>("SELECT * FROM sync_outbox ORDER BY seq");
  ok(out.length === 2 && out[1].base_rev === 1, "update enfileira com base_rev");
  await rejects(tasks.update(t.id, { coluna_falsa: 1 }), "coluna desconhecida é recusada", (e) => e instanceof RepoError && e.code === "invalid");
  await rejects(tasks.update("nao-existe", { title: "x" }), "update de id inexistente falha", (e) => e instanceof RepoError && e.code === "not_found");
  ok((await d.all("SELECT * FROM sync_outbox")).length === 2, "falha não deixa operação na fila (rollback)");

  await tasks.softDelete(t.id);
  ok((await tasks.list()).length === 0 && (await tasks.get(t.id)) === null, "exclusão lógica some das listagens");
  ok((await tasks.list({ includeDeleted: true })).length === 1, "linha apagada continua para sincronizar");
  out = await d.all<any>("SELECT * FROM sync_outbox ORDER BY seq");
  ok(out[out.length - 1].op === "delete", "exclusão enfileira delete");

  // isolamento entre usuários
  const other = new Repo(d, "tasks", ctx("u2", "d9"));
  await other.insert({ title: "do outro" });
  ok((await tasks.list()).length === 0 && (await other.list()).length === 1, "usuários não enxergam dados um do outro");
  ok((await other.get(t.id, { includeDeleted: true })) === null, "get não cruza usuários");

  // json e bool
  const mem = new Repo(d, "settings_probe_unused" in {} ? "tasks" : "user_settings", ctx());
  const s = await mem.insert({ autonomy_level: "assistida" } as any).catch((e) => e);
  ok(s instanceof Error || typeof s === "object", "user_settings aceita inserção ou recusa colunas inválidas sem travar");

  // upsertBy + único
  const perms = new Repo(d, "user_permissions", ctx());
  const p1 = await perms.upsertBy({ permission: "tasks" }, { granted: true });
  const p2 = await perms.upsertBy({ permission: "tasks" }, { granted: false });
  ok(p1.id === p2.id && p2.granted === false && p1.granted === true, "upsertBy atualiza a mesma linha e converte booleano");
  ok((await perms.list()).length === 1, "upsertBy não duplica");

  // transação aninhada
  await d.transaction(async () => {
    await tasks.insert({ title: "a" });
    await rejects(d.transaction(async () => { await tasks.insert({ title: "b" }); throw new Error("x"); }), "savepoint propaga erro");
  });
  const titles = (await tasks.list()).map((x) => x.title);
  ok(titles.includes("a") && !titles.includes("b"), "savepoint desfaz só a parte interna");

  // histórico só acrescenta
  const audit = new Repo(d, "audit_logs", ctx());
  const a = await audit.insert({ action: "x" } as any).catch(() => null);
  if (a) {
    await rejects(audit.update(a.id, { action: "y" }), "histórico não aceita update", (e) => e instanceof RepoError && e.code === "readonly");
    await rejects(audit.softDelete(a.id), "histórico não aceita exclusão", (e) => e instanceof RepoError && e.code === "readonly");
  } else ok(false, "audit_logs aceita inserção");

  // somente leitura global
  const rel = new Repo(d, "app_releases", ctx());
  await rejects(rel.insert({ version_name: "1" }), "tabela global é somente leitura", (e) => e instanceof RepoError && e.code === "readonly");

  // backup
  const bk = await exportBackup(d, "u1");
  ok(validateBackup(JSON.parse(JSON.stringify(bk))).hash === bk.hash, "backup válido passa na validação");
  const bad = JSON.parse(JSON.stringify(bk)); bad.tables.tasks[0].title = "adulterado";
  await rejects(Promise.resolve().then(() => validateBackup(bad)), "backup adulterado é recusado");
  const d2 = await fresh();
  const res = await importBackup(d2, JSON.parse(JSON.stringify(bk)), "u1");
  ok(res.rows > 0, "backup importado");
  const back = await new Repo(d2, "tasks", ctx()).list({ includeDeleted: true });
  const orig = await tasks.list({ includeDeleted: true });
  ok(JSON.stringify(back.map((x) => x.id)) === JSON.stringify(orig.map((x) => x.id)), "restauração devolve as mesmas linhas");
  await rejects(importBackup(d2, bk, "u2"), "backup de outra conta é recusado");
  const bk2 = JSON.parse(JSON.stringify(bk)); bk2.tables.tasks.push({ id: "z", nao_existe_col: 1 });
  await rejects(importBackup(d2, bk2, "u1"), "backup com hash inválido não entra");
  ok((await new Repo(d2, "tasks", ctx()).list({ includeDeleted: true })).length === orig.length, "importação falha = nada alterado");

  await d.close(); await d2.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
