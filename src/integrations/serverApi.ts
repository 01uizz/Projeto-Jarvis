import { loadSession, saveSession } from "@/auth/authClient";
import { getServerUrl } from "@/auth/serverConfig";

export interface ServerReply<T = any> {
  ok: boolean;
  status: number;
  json: T;
}

/** Chamada autenticada ao servidor próprio do JARVIS. Renova a sessão sozinho quando o token de acesso expira (15 min). */
export async function serverCall<T = any>(method: string, path: string, body?: unknown, fetchFn: typeof fetch = (i, n) => fetch(i, n)): Promise<ServerReply<T> | null> {
  const base = getServerUrl();
  let s = loadSession();
  if (!base || !s || s.local || !s.access) return null; // sem servidor ou conta só deste aparelho
  const once = async (access: string) => {
    const r = await fetchFn(`${base.replace(/\/$/, "")}${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${access}` }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { r, json: await r.json().catch(() => ({})) };
  };
  try {
    let { r, json } = await once(s.access);
    if (r.status === 401 && s.refresh) {
      const rr = await fetchFn(`${base.replace(/\/$/, "")}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh }), signal: AbortSignal.timeout(10000) });
      if (rr.ok) {
        const t = (await rr.json()) as { access_token: string; refresh_token: string };
        s = { ...s, access: t.access_token, refresh: t.refresh_token };
        saveSession(s);
        ({ r, json } = await once(s.access));
      }
    }
    return { ok: r.ok, status: r.status, json: json as T };
  } catch {
    return null; // servidor inalcançável
  }
}
