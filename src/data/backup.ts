import { checksum } from "./migrate";
import { SYNC_TABLES } from "./schema";
import type { Database, Row } from "./types";

export const BACKUP_FORMAT = 1;

export interface BackupFile {
  format: number;
  app: "jarvis";
  schema_version: number;
  created_at: string;
  user_id: string;
  tables: Record<string, Row[]>;
  hash: string;
}

const body = (b: Omit<BackupFile, "hash">) => JSON.stringify([b.format, b.schema_version, b.user_id, b.tables]);

export async function exportBackup(db: Database, userId: string, now = new Date().toISOString()): Promise<BackupFile> {
  const v = await db.get<{ v: number | null }>("SELECT MAX(version) AS v FROM schema_migrations");
  const tables: Record<string, Row[]> = {};
  for (const [name, spec] of Object.entries(SYNC_TABLES)) {
    if (spec.global) continue;
    tables[name] = await db.all(`SELECT * FROM ${name} WHERE user_id = ? ORDER BY id`, [userId]);
  }
  const partial = { format: BACKUP_FORMAT, app: "jarvis" as const, schema_version: v?.v ?? 0, created_at: now, user_id: userId, tables };
  return { ...partial, hash: checksum(body(partial)) };
}

export class BackupError extends Error {}

export function validateBackup(b: unknown): BackupFile {
  const f = b as BackupFile;
  if (!f || f.app !== "jarvis" || f.format !== BACKUP_FORMAT || typeof f.tables !== "object") throw new BackupError("Arquivo de backup inválido.");
  if (checksum(body(f)) !== f.hash) throw new BackupError("Backup corrompido ou alterado (hash não confere).");
  return f;
}

/** Restaura em transação única: tudo ou nada. Substitui os dados do usuário. */
export async function importBackup(db: Database, file: unknown, userId: string): Promise<{ rows: number }> {
  const f = validateBackup(file);
  if (f.user_id !== userId) throw new BackupError("Este backup pertence a outra conta.");
  const cur = await db.get<{ v: number | null }>("SELECT MAX(version) AS v FROM schema_migrations");
  if (f.schema_version > (cur?.v ?? 0)) throw new BackupError("Backup de uma versão mais nova do app.");
  let rows = 0;
  await db.transaction(async () => {
    for (const [name, list] of Object.entries(f.tables)) {
      const spec = SYNC_TABLES[name];
      if (!spec || spec.global) continue;
      await db.run(`DELETE FROM ${name} WHERE user_id = ?`, [userId]);
      for (const r of list) {
        const cols = Object.keys(r);
        if (cols.some((c) => !/^[a-z_][a-z0-9_]*$/.test(c))) throw new BackupError("Coluna inválida no backup.");
        await db.run(`INSERT INTO ${name} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => r[c] as string | number | null));
        rows++;
      }
    }
  });
  return { rows };
}
