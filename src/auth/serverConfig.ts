const KEY = "jarvis.server_url";

/** URL do servidor JARVIS: definida no app (Configurações/entrada) ou no build por NEXT_PUBLIC_JARVIS_SERVER_URL. */
export function getServerUrl(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) {
      // O próprio site do app nunca é um servidor JARVIS: um endereço igual à origem é resíduo de teste e causaria "Erro 404".
      if (saved.replace(/\/$/, "") === window.location.origin) {
        localStorage.removeItem(KEY);
      } else {
        return saved;
      }
    }
  } catch { /* sem storage */ }
  return (process.env.NEXT_PUBLIC_JARVIS_SERVER_URL ?? "").replace(/\/$/, "");
}

export type ServerCheck = "ok" | "not_jarvis" | "unreachable";

/** Confirma que o endereço é mesmo um servidor JARVIS (GET /health). Evita usar um endereço errado e falhar com "Erro 404". */
export async function checkServer(url: string): Promise<ServerCheck> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const res = await fetch(url.trim().replace(/\/$/, "") + "/health", { signal: ctl.signal });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; service?: string } | null;
    return res.ok && json?.ok === true && json.service === "jarvis-server" ? "ok" : "not_jarvis";
  } catch {
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

export function setServerUrl(url: string): void {
  const clean = url.trim().replace(/\/$/, "");
  try {
    if (clean) localStorage.setItem(KEY, clean);
    else localStorage.removeItem(KEY);
  } catch { /* sem storage */ }
}

export function isValidServerUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || /^192\.168\./.test(u.hostname) || /^10\./.test(u.hostname)));
  } catch {
    return false;
  }
}
