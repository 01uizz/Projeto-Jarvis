import type { DataClient } from "@/data/client";
import { DEFAULT_AUTONOMY } from "@/config/theme";
import type { AutonomyLevel } from "@/types";

/** Permissões que começam liberadas. As de alto risco começam bloqueadas até o usuário ativar. */
export const DEFAULT_PERMISSIONS: Record<string, boolean> = {
  memory: true,
  tasks: true,
  reminders: true,
  calendar: true,
  notifications: true,
  device_control: true,
  web_search: true,
  finance: true,
  location: false,
  email: false,
  messaging: false,
  spotify: true,
  payments: false,
  purchases: false,
};

export const PERMISSION_LABELS: Record<string, string> = {
  memory: "Memória",
  tasks: "Tarefas",
  reminders: "Lembretes",
  calendar: "Calendário",
  notifications: "Notificações",
  device_control: "Controlar o meu aparelho Android",
  web_search: "Pesquisa na web",
  finance: "Controle financeiro (só registro; não movimenta dinheiro)",
  location: "Localização e Motion (privados)",
  email: "E-mail",
  messaging: "Mensagens (WhatsApp etc.)",
  spotify: "Spotify (tocar, pausar, trocar de música)",
  payments: "Pagamentos",
  purchases: "Compras",
};

export async function getPermissions(db: DataClient, userId: string): Promise<Record<string, boolean>> {
  const result = { ...DEFAULT_PERMISSIONS };
  const { data, error } = await db.from("user_permissions").select("permission, granted").eq("user_id", userId);
  if (error) {
    console.error("[JARVIS] user_permissions", error);
    return result;
  }
  for (const row of data ?? []) {
    if (typeof row.permission === "string") result[row.permission] = Boolean(row.granted);
  }
  return result;
}

export async function setPermission(db: DataClient, userId: string, permission: string, granted: boolean): Promise<void> {
  const { error } = await db
    .from("user_permissions")
    .upsert({ user_id: userId, permission, granted }, { onConflict: "user_id,permission" });
  if (error) throw error;
}

export async function hasPermission(db: DataClient, userId: string, permission: string): Promise<boolean> {
  const all = await getPermissions(db, userId);
  return all[permission] ?? false;
}

export async function getAutonomy(db: DataClient, userId: string): Promise<AutonomyLevel> {
  const { data, error } = await db.from("user_settings").select("autonomy_level").eq("user_id", userId).maybeSingle();
  if (error) {
    console.error("[JARVIS] user_settings", error);
    return DEFAULT_AUTONOMY;
  }
  const v = Number(data?.autonomy_level);
  return v === 0 || v === 1 || v === 2 || v === 3 ? (v as AutonomyLevel) : DEFAULT_AUTONOMY;
}

export async function setAutonomy(db: DataClient, userId: string, level: AutonomyLevel): Promise<void> {
  const { error } = await db.from("user_settings").upsert({ user_id: userId, autonomy_level: level }, { onConflict: "user_id" });
  if (error) throw error;
}
