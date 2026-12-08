import { getServerUrl } from "./serverConfig";

export interface AppUser { id: string; username: string; email: string | null; display_name: string | null }
export interface StoredSession { user: AppUser; access: string; refresh: string; sessionId: string; deviceId: string }

export class AuthError extends Error {
  constructor(message: string, readonly code: string, readonly offline = false) {
    super(message);
  }
}

const SESSION_KEY = "jarvis.session";
const DEVICE_KEY = "jarvis.device_id";

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "volatile-" + Math.random().toString(36).slice(2);
  }
}

export function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}
export function saveSession(s: StoredSession | null): void {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* sem storage */ }
}

function platformName(): string {
  const cap = (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return cap?.getPlatform?.() ?? "web";
}

async function post<T>(path: string, body: unknown, token?: string): Promise<T> {
  const base = getServerUrl();
  if (!base) throw new AuthError("Servidor JARVIS não configurado. Informe o endereço do servidor.", "no_server");
  let res: Response;
  try {
    res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  } catch {
    throw new AuthError("Não consegui falar com o servidor JARVIS. Verifique a internet e o endereço do servidor.", "offline", true);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) throw new AuthError(json.error ?? `Erro ${res.status}`, json.code ?? "error");
  return json;
}

interface AuthResponse { user: AppUser; access_token: string; refresh_token: string; session_id: string }
const toSession = (r: AuthResponse): StoredSession => ({ user: r.user, access: r.access_token, refresh: r.refresh_token, sessionId: r.session_id, deviceId: getDeviceId() });
const device = () => ({ id: getDeviceId(), name: `JARVIS ${platformName()}`, platform: platformName() });

export async function register(input: { username: string; email?: string; password: string; display_name?: string }): Promise<StoredSession> {
  return toSession(await post<AuthResponse>("/auth/register", { ...input, device: device() }));
}
export async function login(identifier: string, password: string): Promise<StoredSession> {
  return toSession(await post<AuthResponse>("/auth/login", { identifier, password, device: device() }));
}
export async function logout(s: StoredSession): Promise<void> {
  try { await post("/auth/logout", {}, s.access); } catch { /* sem rede: a sessão local é apagada mesmo assim */ }
}
export async function changePassword(s: StoredSession, current: string, next: string): Promise<void> {
  await post("/auth/password", { current_password: current, new_password: next }, s.access);
}
export async function usernameAvailable(u: string): Promise<boolean | null> {
  const base = getServerUrl();
  if (!base) return null;
  try {
    const r = await fetch(`${base}/auth/username-available?u=${encodeURIComponent(u)}`);
    return ((await r.json()) as { available: boolean }).available;
  } catch {
    return null;
  }
}
export async function pingServer(): Promise<{ ok: boolean; ms: number }> {
  const base = getServerUrl();
  if (!base) return { ok: false, ms: 0 };
  const t = Date.now();
  try {
    const r = await fetch(base + "/health");
    return { ok: r.ok, ms: Date.now() - t };
  } catch {
    return { ok: false, ms: Date.now() - t };
  }
}
