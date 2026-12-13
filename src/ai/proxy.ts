import type { LlmClient } from "./plan";
import { getServerUrl } from "@/auth/serverConfig";
import { loadSession } from "@/auth/authClient";

/** IA online via servidor JARVIS (a chave do provedor fica no servidor, nunca no app). */
export class ProxyClient implements LlmClient {
  id = "online-proxy";
  constructor(private fetchFn: typeof fetch = (i, n) => fetch(i, n)) {}

  async available(): Promise<boolean> {
    const base = getServerUrl();
    if (!base || !loadSession()?.access) return false;
    try {
      const r = await this.fetchFn(`${base}/ai/status`, { headers: { authorization: `Bearer ${loadSession()!.access}` }, signal: AbortSignal.timeout(3000) });
      return r.ok && ((await r.json()) as { configured?: boolean }).configured === true;
    } catch {
      return false;
    }
  }

  async complete(system: string, user: string): Promise<string> {
    const base = getServerUrl();
    const s = loadSession();
    if (!base || !s) throw new Error("Sem servidor ou sessão para usar a IA online.");
    const r = await this.fetchFn(`${base}/ai/complete`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${s.access}` }, body: JSON.stringify({ system, user }) });
    const j = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!r.ok || !j.text) throw new Error(j.error ?? `IA online indisponível (${r.status}).`);
    return j.text;
  }
}
