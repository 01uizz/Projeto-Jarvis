const KEY = "jarvis.server_url";

/** URL do servidor JARVIS: definida no app (Configurações/entrada) ou no build por NEXT_PUBLIC_JARVIS_SERVER_URL. */
export function getServerUrl(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved;
  } catch { /* sem storage */ }
  return (process.env.NEXT_PUBLIC_JARVIS_SERVER_URL ?? "").replace(/\/$/, "");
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
