import type { Database, Migration } from "./types";

export interface MigrateResult {
  applied: number[];
  currentVersion: number;
}

/** Hash simples e determinístico (FNV-1a 32 bits, em hexa). Serve para detectar alteração de migração, não é criptografia. */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export class MigrationError extends Error {
  constructor(message: string, readonly code: "checksum" | "downgrade" | "integrity" | "failed") {
    super(message);
  }
}

export interface MigrateOptions {
  /** Chamado antes de aplicar migrações pendentes (use para copiar o arquivo do banco). Se falhar, nada é migrado. */
  beforeMigrate?: (info: { from: number; to: number }) => Promise<void>;
  now?: () => string;
}

export async function migrate(db: Database, migrations: Migration[], opts: MigrateOptions = {}): Promise<MigrateResult> {
  const now = opts.now ?? (() => new Date().toISOString());
  await db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)");
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const done = await db.all<{ version: number; checksum: string }>("SELECT version, checksum FROM schema_migrations ORDER BY version");
  const known = new Map(sorted.map((m) => [m.version, m]));

  for (const d of done) {
    const m = known.get(d.version);
    if (!m) throw new MigrationError(`O banco está na versão ${d.version}, mais nova que este aplicativo. Atualize o JARVIS antes de abrir estes dados.`, "downgrade");
    if (checksum(m.sql) !== d.checksum) throw new MigrationError(`A migração ${d.version} foi alterada depois de aplicada. Por segurança, os dados não serão modificados.`, "checksum");
  }

  const doneSet = new Set(done.map((d) => d.version));
  const pending = sorted.filter((m) => !doneSet.has(m.version));
  const from = done.length ? Math.max(...done.map((d) => d.version)) : 0;
  const applied: number[] = [];
  if (pending.length) {
    await opts.beforeMigrate?.({ from, to: pending[pending.length - 1].version });
    for (const m of pending) {
      try {
        await db.transaction(async () => {
          await db.exec(m.sql);
          await db.run("INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)", [m.version, m.name, checksum(m.sql), now()]);
        });
        applied.push(m.version);
      } catch (e) {
        throw new MigrationError(`Falha ao aplicar a migração ${m.version} (${m.name}): ${e instanceof Error ? e.message : String(e)}`, "failed");
      }
    }
    await assertIntegrity(db);
  }
  return { applied, currentVersion: Math.max(from, ...applied) };
}

export async function assertIntegrity(db: Database): Promise<void> {
  const ic = await db.all<{ integrity_check: string }>("PRAGMA integrity_check");
  if (ic.length !== 1 || ic[0].integrity_check !== "ok") throw new MigrationError(`O banco falhou na verificação de integridade: ${JSON.stringify(ic).slice(0, 200)}`, "integrity");
}
