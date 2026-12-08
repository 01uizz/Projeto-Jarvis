import { migrate } from "./migrate";
import { MIGRATIONS } from "./migrations";
import { DataClient } from "./client";
import { SyncEngine } from "../sync/engine";
import { HttpTransport } from "../sync/transport";
import { getServerUrl } from "../auth/serverConfig";
import { loadSession, saveSession } from "../auth/authClient";
import type { Database } from "./types";

export interface AppData { db: Database; client: DataClient; sync: SyncEngine; userId: string; deviceId: string }

let current: { userId: string; promise: Promise<AppData> } | null = null;

async function openPlatformDatabase(userId: string): Promise<Database> {
  const name = `jarvis_${userId.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return (await import("./adapters/capacitorSqlite")).openCapacitorDatabase(name);
  return (await import("./adapters/webSqlite")).openWebDatabase(name);
}

/** Abre (uma vez por usuário) o banco local, aplica migrações e monta cliente de dados + sincronização. */
export function openAppData(userId: string, deviceId: string): Promise<AppData> {
  if (current?.userId === userId) return current.promise;
  const promise = (async () => {
    const db = await openPlatformDatabase(userId);
    await migrate(db, MIGRATIONS);
    const ctx = { userId: () => userId, deviceId: () => deviceId };
    const client = new DataClient(db, ctx);
    const transport = new HttpTransport(getServerUrl(), {
      get: () => {
        const s = loadSession();
        return s ? { access: s.access, refresh: s.refresh } : null;
      },
      set: (t) => {
        const s = loadSession();
        if (!s) return;
        saveSession(t ? { ...s, access: t.access, refresh: t.refresh } : null);
      },
    });
    return { db, client, sync: new SyncEngine(db, transport), userId, deviceId };
  })();
  current = { userId, promise };
  promise.catch(() => { if (current?.promise === promise) current = null; });
  return promise;
}

export async function closeAppData(): Promise<void> {
  const c = current;
  current = null;
  if (c) await (await c.promise.catch(() => null))?.db.close();
}
