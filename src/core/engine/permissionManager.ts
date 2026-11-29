import type { SupabaseClient } from "@supabase/supabase-js";
import type { AutonomyLevel } from "@/types";
import type { ToolDefinition } from "@/features/agent/types";
import { getAutonomy, getPermissions } from "@/services/permissions";

export type PolicyDecision =
  | { kind: "allow" }
  | { kind: "confirm"; reason: "plan" | "tool" | "risk" | "financial" }
  | { kind: "deny"; code: "denied_autonomy" | "denied_permission"; message: string }
  | { kind: "unavailable"; message: string };

export interface PolicyInput {
  tool: ToolDefinition;
  autonomy: AutonomyLevel;
  permissionGranted: boolean;
  /** O provedor de IA pediu confirmação explícita (ex.: "tenho que…"). */
  planConfirm?: boolean;
}

/**
 * Política pura (sem rede), fácil de testar. Ordem: autonomia → integração real → permissão → confirmação.
 * Autonomia CONTROLADA: simples e autorizado executa; risco médio com autonomia < 2 confirma;
 * alto risco, exclusões e tudo que é financeiro SEMPRE confirmam, independente da autonomia.
 */
export function evaluatePolicy({ tool, autonomy, permissionGranted, planConfirm }: PolicyInput): PolicyDecision {
  if (autonomy === 0) {
    return { kind: "deny", code: "denied_autonomy", message: "Estou no Nível 0 (somente conversa), então não executei nada. Você pode aumentar a autonomia em Mais → IA e autonomia." };
  }
  if (!tool.implemented) {
    return { kind: "unavailable", message: tool.unavailableReason ?? "Essa integração ainda não está conectada. Nada foi executado." };
  }
  if (!permissionGranted) {
    return { kind: "deny", code: "denied_permission", message: "Essa permissão está desativada. Você pode ativá-la em Mais → Permissões." };
  }
  if (tool.financial) return { kind: "confirm", reason: "financial" };
  if (tool.requiresConfirmation) return { kind: "confirm", reason: "tool" };
  if (tool.risk === "high") return { kind: "confirm", reason: "risk" };
  if (tool.risk === "medium" && autonomy < 2) return { kind: "confirm", reason: "risk" };
  if (planConfirm) return { kind: "confirm", reason: "plan" };
  return { kind: "allow" };
}

/**
 * Permission Manager: lê autonomia e permissões reais do usuário (Supabase, com RLS) e aplica a política.
 * Só LÊ. Nenhuma ferramenta recebe setPermission/setAutonomy: o JARVIS não concede permissão a si mesmo.
 */
export class PermissionManager {
  constructor(
    private supabase: SupabaseClient,
    private userId: string,
  ) {}

  async decide(tool: ToolDefinition, planConfirm?: boolean): Promise<PolicyDecision> {
    const [autonomy, perms] = await Promise.all([getAutonomy(this.supabase, this.userId), getPermissions(this.supabase, this.userId)]);
    return evaluatePolicy({ tool, autonomy, permissionGranted: perms[tool.permission] ?? false, planConfirm });
  }

  /** Reavalia no momento da execução (permissão pode ter sido revogada entre a pergunta e o "sim"). Confirmação já existe, então só nega ou libera. */
  async recheck(tool: ToolDefinition): Promise<PolicyDecision> {
    const d = await this.decide(tool);
    return d.kind === "confirm" ? { kind: "allow" } : d;
  }
}
