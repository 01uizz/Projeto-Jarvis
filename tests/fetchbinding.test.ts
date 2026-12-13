// Regressão: no navegador, window.fetch só funciona sem "this" de outro objeto ("Illegal invocation").
// Este teste simula esse comportamento e garante que sync, IA do servidor e Ollama continuam funcionando.
import { HttpTransport } from "../src/sync/transport";
import { ProxyClient } from "../src/ai/proxy";
import { OllamaClient } from "../src/ai/ollama";

let fails = 0, n = 0;
const ok = (c: unknown, m: string) => { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); };
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

(globalThis as any).window = { location: { origin: "https://app.test" } };
let calls = 0;
// Igual ao navegador: se for chamado como método de outro objeto, quebra.
const browserLikeFetch = function (this: unknown, _url: unknown, _init?: unknown) {
  if (this !== undefined && this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
  calls++;
  return Promise.resolve(new Response(JSON.stringify({ results: [], configured: true, models: [] }), { status: 200 }));
};
(globalThis as any).fetch = browserLikeFetch;

(async () => {
  const t = new HttpTransport("https://srv.test", { get: () => ({ access: "a", refresh: "r" }), set: () => {} });
  let sync = "";
  try { await t.push([]); sync = "ok"; } catch (e: any) { sync = e.kind ?? e.message; }
  ok(sync === "ok" && calls === 1, "sincronização usa o fetch do navegador sem 'Illegal invocation' (antes virava 'offline')");

  (globalThis as any).localStorage.setItem("jarvis.server_url", "https://srv.test");
  (globalThis as any).localStorage.setItem("jarvis.session", JSON.stringify({ user: { id: "u" }, access: "a", refresh: "r", sessionId: "s", deviceId: "d" }));
  const before = calls;
  const avail = await new ProxyClient().available();
  ok(avail === true && calls === before + 1, "IA pelo servidor consegue consultar o status no navegador");

  const before2 = calls;
  await new OllamaClient().available().catch(() => false);
  ok(calls === before2 + 1, "Ollama local também chama o fetch corretamente");

  console.log(`\n${n - fails}/${n} verificações passaram`);
  process.exit(fails ? 1 : 0);
})();
