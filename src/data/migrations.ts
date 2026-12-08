import type { Migration } from "./types";
import { buildV1Sql } from "./schema";

/**
 * Lista versionada. NUNCA edite uma migração já publicada: o checksum de cada uma é conferido no aparelho e
 * uma divergência interrompe o app em vez de arriscar os dados. Mudanças futuras entram como versão nova.
 */
export const MIGRATIONS: Migration[] = [{ version: 1, name: "esquema_inicial", sql: buildV1Sql() }];
