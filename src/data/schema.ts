import type { TableSpec } from "./types";

/**
 * Esquema local v1. Os nomes das tabelas e colunas acompanham os que o app já usa (herdados da versão anterior), para que a
 * migração de dados seja direta. Tipos: timestamps em texto ISO-8601 UTC, JSON em texto, booleanos em 0/1.
 * Toda tabela sincronizável também recebe: id, user_id, created_at, updated_at, deleted_at, rev, origin_device_id.
 * Sem chaves estrangeiras de propósito: a sincronização pode entregar linhas filhas antes das pais.
 */
export const SYNC_TABLES: Record<string, TableSpec> = {
  profiles: { columns: { username: "text", display_name: "text", avatar_url: "text", onboarding_completed: "bool" }, unique: [["username"]] },
  user_settings: { columns: { autonomy_level: "int" }, unique: [["user_id"]] },
  theme_preferences: { columns: { accent_color: "text", theme_mode: "text" }, unique: [["user_id"]] },
  conversations: { columns: { title: "text" } },
  messages: { columns: { conversation_id: "text", role: "text", content: "text", metadata: "json" }, indexes: [["conversation_id", "created_at"]], appendOnly: true },
  memories: { columns: { content: "text", category: "text", source: "text", confidence: "real", is_active: "bool" } },
  tasks: { columns: { title: "text", description: "text", due_at: "text", priority: "text", status: "text", completed_at: "text", category: "text", source: "text", source_message_id: "text" }, indexes: [["user_id", "status", "due_at"]] },
  reminders: { columns: { message: "text", remind_at: "text", status: "text", source: "text" }, indexes: [["user_id", "status", "remind_at"]] },
  calendar_events: { columns: { title: "text", starts_at: "text", ends_at: "text", description: "text", location: "text", source: "text" }, indexes: [["user_id", "starts_at"]] },
  notifications: { columns: { title: "text", body: "text", kind: "text", read_at: "text" } },
  user_permissions: { columns: { permission: "text", granted: "bool" }, unique: [["user_id", "permission"]] },
  integrations: { columns: { provider: "text", status: "text" } },
  action_confirmations: { columns: { tool: "text", params: "json", summary: "text", status: "text", channel: "text", financial: "bool", expires_at: "text", resolved_at: "text" } },
  audit_logs: { columns: { action: "text", tool: "text", status: "text", result: "text", metadata: "json", origin: "text", error: "text" }, appendOnly: true },
  devices: { columns: { device_name: "text", manufacturer: "text", model: "text", platform: "text", android_version: "text", app_version: "text", device_identifier: "text", status: "text", last_seen_at: "text", core_connected: "bool", onboarding_completed: "bool", revoked_at: "text" }, unique: [["device_identifier"]] },
  device_capabilities: { columns: { device_id: "text", capability: "text", available: "bool", permission_granted: "bool", metadata: "json" }, unique: [["device_id", "capability"]] },
  device_commands: { columns: { device_id: "text", command_type: "text", payload: "json", status: "text", requires_confirmation: "bool", expires_at: "text" }, indexes: [["device_id", "status"]] },
  device_command_results: { columns: { command_id: "text", device_id: "text", success: "bool", result: "json", error_code: "text", error_message: "text", execution_time_ms: "int" }, appendOnly: true },
  device_events: { columns: { device_id: "text", event_type: "text", metadata: "json" }, appendOnly: true },
  device_installations: { columns: { device_id: "text", app_release_id: "text", version_name: "text", version_code: "int", installation_status: "text", installation_source: "text", installed_at: "text", first_launch_at: "text", last_launch_at: "text" } },
  device_onboarding: { columns: { device_id: "text", step: "text", completed: "bool", completed_at: "text" } },
  automations: { columns: { name: "text", trigger: "json", conditions: "json", actions: "json", enabled: "bool", last_run_at: "text" } },
  automation_runs: { columns: { automation_id: "text", status: "text", result: "json", started_at: "text", finished_at: "text" }, appendOnly: true },
  web_searches: { columns: { query: "text", summary: "text", sources: "json" }, appendOnly: true },
  places: { columns: { name: "text", address: "text", latitude: "real", longitude: "real", category: "text", favorite: "bool" } },
  location_samples: { columns: { device_id: "text", latitude: "real", longitude: "real", accuracy: "real", recorded_at: "text" }, indexes: [["user_id", "recorded_at"]], appendOnly: true },
  motion_activities: { columns: { kind: "text", name: "text", status: "text", started_at: "text", ended_at: "text", distance_m: "real", duration_s: "int", moving_s: "int", avg_speed_ms: "real", max_speed_ms: "real", elevation_gain_m: "real", calories: "real", device_id: "text", metadata: "json" }, indexes: [["user_id", "started_at"]] },
  motion_points: { columns: { activity_id: "text", seq: "int", segment: "int", latitude: "real", longitude: "real", altitude: "real", accuracy: "real", speed_ms: "real", recorded_at: "text" }, indexes: [["activity_id", "seq"]], appendOnly: true },
  finance_transactions: { columns: { kind: "text", amount_cents: "int", currency: "text", category: "text", description: "text", occurred_at: "text", account: "text" }, indexes: [["user_id", "occurred_at"]] },
  finance_budgets: { columns: { category: "text", month: "text", limit_cents: "int" }, unique: [["category", "month"]] },
  shopping_carts: { columns: { provider: "text", status: "text", items: "json", total_cents: "int", currency: "text" } },
  app_releases: { columns: { version_name: "text", version_code: "int", release_notes: "text", min_android_version: "text", download_url: "text", is_required: "bool", published_at: "text" }, global: true },
};

/** Tabelas de controle: existem só no aparelho e nunca sincronizam. */
export const LOCAL_ONLY_TABLES = ["schema_migrations", "sync_outbox", "sync_state", "sync_conflicts", "device_identity", "error_log"] as const;

export const COMMON_COLUMNS = ["id", "user_id", "created_at", "updated_at", "deleted_at", "rev", "origin_device_id"] as const;

const SQL_TYPE = { text: "TEXT", int: "INTEGER", real: "REAL", bool: "INTEGER", json: "TEXT" } as const;

export function createTableSql(name: string, spec: TableSpec): string {
  const cols = [
    "id TEXT PRIMARY KEY",
    spec.global ? "user_id TEXT" : "user_id TEXT NOT NULL",
    "created_at TEXT NOT NULL",
    "updated_at TEXT NOT NULL",
    "deleted_at TEXT",
    "rev INTEGER NOT NULL DEFAULT 0",
    "origin_device_id TEXT",
    ...Object.entries(spec.columns).map(([c, t]) => `${c} ${SQL_TYPE[t]}`),
  ];
  const out = [`CREATE TABLE ${name} (\n  ${cols.join(",\n  ")}\n);`];
  out.push(`CREATE INDEX ${name}_user_upd_idx ON ${name} (user_id, updated_at);`);
  (spec.unique ?? []).forEach((u, i) => {
    const withUser = u.includes("user_id") || spec.global ? u : ["user_id", ...u];
    out.push(`CREATE UNIQUE INDEX ${name}_uq${i}_idx ON ${name} (${withUser.join(", ")}) WHERE deleted_at IS NULL;`);
  });
  (spec.indexes ?? []).forEach((ix, i) => out.push(`CREATE INDEX ${name}_ix${i}_idx ON ${name} (${ix.join(", ")});`));
  return out.join("\n");
}

export const LOCAL_ONLY_SQL = `
CREATE TABLE sync_outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL UNIQUE,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL,
  data TEXT NOT NULL,
  base_rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX sync_outbox_status_idx ON sync_outbox (status, seq);
CREATE TABLE sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  local_data TEXT NOT NULL,
  remote_data TEXT NOT NULL,
  resolution TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE TABLE device_identity (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  device_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE error_log (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
`;

export function buildV1Sql(): string {
  return [...Object.entries(SYNC_TABLES).map(([n, s]) => createTableSql(n, s)), LOCAL_ONLY_SQL].join("\n");
}
