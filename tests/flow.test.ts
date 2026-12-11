// Fluxo completo SEM servidor: criar conta local -> sair -> entrar -> criar tarefa pelo chat (Agent real) -> reler.
import { Agent } from "@/features/agent/agent";
import { register, login, logout } from "../src/auth/authClient";
import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "OK   " : "FALHA ") + m); if (!c) fails++; };

(async () => {
  ok(!(process.env.NEXT_PUBLIC_JARVIS_SERVER_URL), "sem servidor configurado");
  const s = await register({ username: "luiz", password: "Senha#Forte123", display_name: "Luiz" });
  ok(s.local === true && !!s.user.id && s.access === "", "criar conta funciona sem servidor (conta local)");
  await logout(s);
  const s2 = await login("luiz", "Senha#Forte123");
  ok(s2.user.id === s.user.id, "entrar devolve a mesma conta");
  let bad = false;
  try { await login("luiz", "errada"); } catch { bad = true; }
  ok(bad, "senha errada não entra");

  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  const client = new DataClient(db, { userId: () => s2.user.id, deviceId: () => "d1" });
  const agent = new Agent(client as any, s2.user.id);
  const res = await agent.handle("Crie uma tarefa para comprar pão amanhã às 8h");
  ok(res.actions[0]?.status === "success", "criar tarefa pelo chat dá sucesso");
  const rows = await client.from("tasks").select("title").eq("user_id", s2.user.id);
  ok(rows.data.length === 1 && /pão/i.test(rows.data[0].title), "a tarefa aparece na lista do usuário");
  const other = new DataClient(db, { userId: () => "outro", deviceId: () => "d2" });
  ok(((await other.from("tasks").select("id")).data ?? []).length === 0, "outro usuário não vê a tarefa");
  process.exit(fails ? 1 : 0);
})();
