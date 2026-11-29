import type { RiskLevel, ToolDefinition } from "@/features/agent/types";

export interface CapabilityInfo {
  id: string;
  description: string;
  module: string | null;
  permission: string;
  risk: RiskLevel;
  requiresConfirmation: boolean;
  financial: boolean;
  platform: "any" | "android";
  /** Integração real existe? Se false, a capacidade nunca executa nada. */
  implemented: boolean;
  unavailableReason: string | null;
}

export type CapabilityCheck = { ok: true } | { ok: false; code: "unknown" | "unavailable"; reason: string };

/**
 * Capability Registry: a lista oficial do que o JARVIS sabe (ou ainda não sabe) fazer.
 * Todas as ferramentas passam por aqui; o Action Engine pergunta ao registro antes de executar.
 */
export class CapabilityRegistry {
  private tools = new Map<string, ToolDefinition>();

  constructor(tools: ToolDefinition[] = []) {
    tools.forEach((t) => this.register(t));
  }

  register(tool: ToolDefinition): void {
    if (this.tools.has(tool.name)) throw new Error(`Capacidade duplicada: ${tool.name}`);
    this.tools.set(tool.name, tool);
  }

  get(id: string): ToolDefinition | undefined {
    return this.tools.get(id);
  }

  list(): CapabilityInfo[] {
    return [...this.tools.values()].map((t) => this.info(t));
  }

  info(t: ToolDefinition): CapabilityInfo {
    return {
      id: t.name,
      description: t.description,
      module: t.module ?? null,
      permission: t.permission,
      risk: t.risk,
      requiresConfirmation: t.requiresConfirmation || Boolean(t.financial),
      financial: Boolean(t.financial),
      platform: t.platform ?? "any",
      implemented: t.implemented,
      unavailableReason: t.implemented ? null : (t.unavailableReason ?? "Essa integração ainda não está conectada."),
    };
  }

  /** Esta capacidade existe e tem integração real? (A disponibilidade do aparelho Android é checada pela própria ferramenta.) */
  check(id: string): CapabilityCheck {
    const t = this.tools.get(id);
    if (!t) return { ok: false, code: "unknown", reason: "Essa ação não existe no meu conjunto de ferramentas." };
    if (!t.implemented) return { ok: false, code: "unavailable", reason: t.unavailableReason ?? "Essa integração ainda não está conectada. Nada foi executado." };
    return { ok: true };
  }
}
