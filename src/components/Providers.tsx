"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DEFAULT_ACCENT, DEFAULT_MODE } from "@/config/theme";
import { friendlyError } from "@/lib/errors";
import type { DataClient } from "@/data/client";
import { openAppData, closeAppData } from "@/data/runtime";
import type { AppData } from "@/data/runtime";
import { AuthError, changePassword as apiChangePassword, getDeviceId, loadSession, login, logout, register, saveSession } from "@/auth/authClient";
import type { AppUser, StoredSession } from "@/auth/authClient";
import type { AccentColor, ThemeMode } from "@/types";
import { ToastProvider } from "@/components/ui";

/* ---------------- Auth ---------------- */
export interface SyncStatus {
  state: "idle" | "syncing" | "offline" | "error";
  pending: number;
  lastSyncAt: string | null;
  error?: string;
}
interface AuthState {
  /** Cliente de dados LOCAL (SQLite). Nulo enquanto o banco abre ou sem login. */
  db: DataClient | null;
  user: AppUser | null;
  loading: boolean;
  /** Erro ao abrir o banco local (mostrado na tela inicial). */
  dbError: string | null;
  syncStatus: SyncStatus;
  signIn: (identifier: string, password: string) => Promise<void>;
  signUp: (input: { username?: string; email?: string; password: string; display_name?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  syncNow: () => Promise<void>;
  /** Mantidos por compatibilidade com as telas; a recuperação por link de e-mail não existe mais. */
  recovery: boolean;
  clearRecovery: () => void;
}
const IDLE_SYNC: SyncStatus = { state: "idle", pending: 0, lastSyncAt: null };
const AuthContext = createContext<AuthState>({
  db: null,
  user: null,
  loading: true,
  dbError: null,
  syncStatus: IDLE_SYNC,
  signIn: async () => {},
  signUp: async () => {},
  signOut: async () => {},
  changePassword: async () => {},
  syncNow: async () => {},
  recovery: false,
  clearRecovery: () => {},
});
export const useAuth = () => useContext(AuthContext);

/* ---------------- Tema ---------------- */
interface ThemeState {
  accent: AccentColor;
  mode: ThemeMode;
  setAccent: (c: AccentColor) => Promise<void>;
  setMode: (m: ThemeMode) => Promise<void>;
}
const ThemeContext = createContext<ThemeState>({ accent: DEFAULT_ACCENT, mode: DEFAULT_MODE, setAccent: async () => {}, setMode: async () => {} });
export const useTheme = () => useContext(ThemeContext);

const ACCENTS: AccentColor[] = ["cyan", "red", "blue", "pink", "orange", "yellow"];
const MODES: ThemeMode[] = ["dark", "light", "system"];
const CACHE_KEY = "jarvis-theme";

function applyTheme(accent: AccentColor, mode: ThemeMode) {
  const resolved = mode === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : mode;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.accent = accent;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "light" ? "#f2f7fb" : "#080D16");
}

/** Garante o perfil local (id = id da conta). Em outro aparelho o perfil chega pela sincronização. */
async function ensureProfile(db: DataClient, user: AppUser): Promise<void> {
  const { data, error } = await db.from("profiles").select("id").eq("id", user.id).maybeSingle();
  if (error) {
    console.error("[JARVIS] profiles (select)", error);
    return;
  }
  if (data) return;
  const { error: e2 } = await db.from("profiles").insert({ id: user.id, user_id: user.id, username: user.username, display_name: user.display_name, onboarding_completed: false });
  if (e2) console.error("[JARVIS] profiles (insert)", e2);
}

export function Providers({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [data, setData] = useState<AppData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(IDLE_SYNC);
  const db = data?.client ?? null;
  const user = session?.user ?? null;
  const [accent, setAccentState] = useState<AccentColor>(DEFAULT_ACCENT);
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_MODE);

  // Tema salvo localmente: evita "piscar" antes de carregar do banco local (cache visual, não é o banco principal).
  useEffect(() => {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as { accent?: AccentColor; mode?: ThemeMode } | null;
      const a = cached?.accent && ACCENTS.includes(cached.accent) ? cached.accent : DEFAULT_ACCENT;
      const m = cached?.mode && MODES.includes(cached.mode) ? cached.mode : DEFAULT_MODE;
      setAccentState(a);
      setModeState(m);
      applyTheme(a, m);
    } catch {
      applyTheme(DEFAULT_ACCENT, DEFAULT_MODE);
    }
  }, []);

  useEffect(() => {
    applyTheme(accent, mode);
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const handler = () => applyTheme(accent, mode);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [accent, mode]);

  // Service worker (PWA): só em produção e em contexto seguro
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    if ((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return; // no APK o service worker não é usado
    navigator.serviceWorker.register("/sw.js").catch((e) => console.error("[JARVIS] service worker", e));
  }, []);

  // Sessão guardada neste aparelho: abre o banco local do usuário (funciona offline).
  useEffect(() => {
    const saved = loadSession();
    if (!saved) {
      setLoading(false);
      return;
    }
    setSession(saved);
  }, []);

  useEffect(() => {
    if (!session) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    openAppData(session.user.id, getDeviceId())
      .then((d) => {
        if (!active) return;
        setData(d);
        setDbError(null);
      })
      .catch((e) => {
        console.error("[JARVIS] banco local", e);
        if (active) setDbError(e instanceof Error ? e.message : "Não foi possível abrir o banco de dados local.");
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncNow = useCallback(async () => {
    if (!data) return;
    if (loadSession()?.local) {
      setSyncStatus({ state: "idle", pending: 0, lastSyncAt: null });
      return;
    }
    setSyncStatus((s) => ({ ...s, state: "syncing" }));
    const r = await data.sync.sync();
    const pending = await data.sync.pending();
    if (r.error && /desconectado|revog/i.test(r.error)) {
      saveSession(null);
      setSession(null);
      return;
    }
    setSyncStatus({ state: r.offline ? "offline" : r.error ? "error" : "idle", pending, lastSyncAt: r.error ? null : new Date().toISOString(), error: r.error });
  }, [data]);

  // Sincronização: ao abrir, a cada 30 s, ao voltar a internet e ao voltar para o app.
  useEffect(() => {
    if (!data) return;
    void syncNow();
    const t = setInterval(() => void syncNow(), 30_000);
    const on = () => void syncNow();
    window.addEventListener("online", on);
    document.addEventListener("visibilitychange", on);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", on);
      document.removeEventListener("visibilitychange", on);
    };
  }, [data, syncNow]);

  // Depois de uma alteração local, envia logo (em poucos segundos) em vez de esperar os 30 s. Offline: só tenta no ciclo normal.
  const lastState = useRef(syncStatus.state);
  lastState.current = syncStatus.state;
  useEffect(() => {
    if (!data) return;
    const t = setInterval(async () => {
      if (document.hidden || lastState.current === "offline" || lastState.current === "syncing" || loadSession()?.local) return;
      if ((await data.sync.pending()) > 0) void syncNow();
    }, 4000);
    return () => clearInterval(t);
  }, [data, syncNow]);

  const begin = useCallback(async (s: StoredSession) => {
    saveSession(s);
    setSession(s);
  }, []);
  const signIn = useCallback(async (identifier: string, password: string) => begin(await login(identifier, password)), [begin]);
  const signUp = useCallback(async (input: { username?: string; email?: string; password: string; display_name?: string }) => begin(await register(input)), [begin]);
  const signOut = useCallback(async () => {
    const s = loadSession();
    if (s) await logout(s);
    saveSession(null);
    await closeAppData();
    setData(null);
    setSession(null);
  }, []);
  const changePassword = useCallback(async (current: string, next: string) => {
    const s = loadSession();
    if (!s) throw new AuthError("Entre novamente.", "no_session");
    await apiChangePassword(s, current, next);
  }, []);

  // Preferências de tema e perfil vindos do banco local
  useEffect(() => {
    if (!db || !user) return;
    let active = true;
    (async () => {
      const { data: t, error } = await db.from("theme_preferences").select("accent_color, theme_mode").eq("user_id", user.id).maybeSingle();
      if (error) {
        console.error("[JARVIS] theme_preferences", error);
        return;
      }
      if (!active || !t) return;
      const a = ACCENTS.includes(t.accent_color as AccentColor) ? (t.accent_color as AccentColor) : DEFAULT_ACCENT;
      const m = MODES.includes(t.theme_mode as ThemeMode) ? (t.theme_mode as ThemeMode) : DEFAULT_MODE;
      setAccentState(a);
      setModeState(m);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ accent: a, mode: m }));
    })();
    void ensureProfile(db, user);
    return () => {
      active = false;
    };
  }, [db, user]);

  const persist = useCallback(
    async (a: AccentColor, m: ThemeMode) => {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ accent: a, mode: m }));
      if (!db || !user) return;
      const { error } = await db
        .from("theme_preferences")
        .upsert({ user_id: user.id, accent_color: a, theme_mode: m, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) friendlyError(error);
    },
    [db, user],
  );

  const setAccent = useCallback(
    async (a: AccentColor) => {
      setAccentState(a);
      await persist(a, mode);
    },
    [persist, mode],
  );
  const setMode = useCallback(
    async (m: ThemeMode) => {
      setModeState(m);
      await persist(accent, m);
    },
    [persist, accent],
  );

  const clearRecovery = useCallback(() => {}, []);

  const auth = useMemo(
    () => ({ db, user, loading, dbError, syncStatus, signIn, signUp, signOut, changePassword, syncNow, recovery: false, clearRecovery }),
    [db, user, loading, dbError, syncStatus, signIn, signUp, signOut, changePassword, syncNow, clearRecovery],
  );
  const theme = useMemo(() => ({ accent, mode, setAccent, setMode }), [accent, mode, setAccent, setMode]);

  return (
    <AuthContext.Provider value={auth}>
      <ThemeContext.Provider value={theme}>
        <ToastProvider>{children}</ToastProvider>
      </ThemeContext.Provider>
    </AuthContext.Provider>
  );
}
