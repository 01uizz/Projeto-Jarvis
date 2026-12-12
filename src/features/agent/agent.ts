import type { DataClient } from "@/data/client";
import { ActionError, ActionHistory, ConfirmationManager, PermissionManager, capabilityRegistry, createDefaultRouter, toActionError } from "@/core/engine";
import type { ConfirmationChannel } from "@/core/engine";
import type { AuditOrigin } from "@/services/audit";
import type { ActionSummary, PendingConfirmation } from "@/types";
import type { AIProvider, ChatTurn, ToolDefinition, ToolParams } from "./types";

export interface AgentResponse {
  text: string;
  actions: ActionSummary[];
  confirmation: PendingConfirmation | null;
  /** Módulos de dados alterados, para a interface atualizar o estado. */
  changed?: string[];
  /** A confirmação continua pendente (ex.: financeiro tentado por voz/texto: só o botão vale). */
  keepPending?: boolean;
}

/**
 * Action Engine. Fluxo (o mesmo para texto e voz):
 * pedido → AI Router (interpreta) → Capability Registry (existe? integração real?) → Permission Manager (autonomia, permissão, risco)
 * → Confirmation Manager (se necessário) → execução real → Action History → resposta.
 * Nada é dado como concluído sem o resultado real da ferramenta.
 */
export class Agent {
  private permissions: PermissionManager;
  private confirmations: ConfirmationManager;
  private history: ActionHistory;

  constructor(
    private db: DataClient,
    private userId: string,
    private provider: AIProvider = createDefaultRouter(),
  ) {
    this.permissions = new PermissionManager(db, userId);
    this.confirmations = new ConfirmationManager(db, userId);
    this.history = new ActionHistory(db, userId);
  }

  async handle(message: string, history?: ChatTurn[]): Promise<AgentResponse> {
    const now = new Date();
    let plan;
    try {
      plan = await this.provider.plan(message, { now, history });
    } catch (e) {
      return this.fail(e, "Não consegui interpretar esse pedido agora. Tente novamente.");
    }
    if (plan.kind === "reply") return { text: plan.text, actions: [], confirmation: null };

    const tool = capabilityRegistry.get(plan.tool);
    if (!tool) return { text: "Essa ação não existe no meu conjunto de ferramentas.", actions: [], confirmation: null };

    try {
      const decision = await this.permissions.decide(tool, plan.confirm);
      if (decision.kind === "deny") return this.deny(tool, plan.params, message, "chat", "denied", decision.message);
      if (decision.kind === "unavailable") return this.deny(tool, plan.params, message, "chat", "unavailable", decision.message);
      if (decision.kind === "allow") return await this.run(tool, plan.params, message, "chat");

      const summary = plan.question ?? tool.describe(plan.params);
      const stored = await this.confirmations.create(tool.name, plan.params, summary);
      await this.history.record({ action: message, tool: tool.name, status: "pending_confirmation", origin: "chat", result: summary });
      const how = tool.financial ? "Por segurança, confirme usando o botão na tela." : 'Responda "sim" ou use os botões abaixo.';
      return {
        text: plan.question ? `${plan.question}\n${how}` : `Posso executar esta ação?\n${summary}\n${how}`,
        actions: [{ tool: tool.name, status: "pending_confirmation", summary }],
        confirmation: { id: stored.id, tool: tool.name, summary, status: "pending", financial: Boolean(tool.financial) },
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * Resolve uma confirmação pendente. `channel` diz como o usuário respondeu: "button" (tela), "text" ou "voice".
   * Confirmações financeiras só valem pelo botão.
   */
  async resolve(confirmationId: string, approve: boolean, channel: ConfirmationChannel = "button"): Promise<AgentResponse> {
    try {
      const pending = await this.confirmations.get(confirmationId);
      const tool = pending ? capabilityRegistry.get(pending.tool) : undefined;
      const stored = await this.confirmations.consume(confirmationId, approve && Boolean(tool), { financial: Boolean(tool?.financial), channel });

      if (!approve || !tool) {
        await this.history.record({ action: "confirmação cancelada", tool: stored.tool, status: "cancelled", origin: "confirmation", result: stored.summary });
        return { text: "Tudo bem, cancelei essa ação. Nada foi alterado.", actions: [{ tool: stored.tool, status: "cancelled", summary: stored.summary }], confirmation: null };
      }
      // A permissão pode ter mudado entre a pergunta e o "sim": confere de novo. Os parâmetros são os GUARDADOS na confirmação.
      const decision = await this.permissions.recheck(tool);
      if (decision.kind === "deny") return this.deny(tool, stored.params, "confirmação", "confirmation", "denied", decision.message);
      if (decision.kind === "unavailable") return this.deny(tool, stored.params, "confirmação", "confirmation", "unavailable", decision.message);
      return await this.run(tool, stored.params, "confirmação", "confirmation");
    } catch (e) {
      const res = this.fail(e);
      if (e instanceof ActionError && e.code === "confirmation_channel") res.keepPending = true;
      return res;
    }
  }

  private async deny(tool: ToolDefinition, params: ToolParams, action: string, origin: AuditOrigin, status: "denied" | "unavailable", text: string): Promise<AgentResponse> {
    await this.history.record({ action, tool: tool.name, status, origin, result: text });
    return { text, actions: [{ tool: tool.name, status, summary: tool.describe(params) }], confirmation: null };
  }

  private fail(e: unknown, fallback?: string): AgentResponse {
    const err = e instanceof ActionError ? e : toActionError(e);
    return { text: fallback && err.code === "execution_failed" ? fallback : err.userMessage, actions: [], confirmation: null };
  }

  /**
   * Executa UMA ferramenta pelo mesmo pipeline do chat (existe? permissão? risco?), para automações.
   * Automação não pode perguntar nada ao usuário: se a ação exige confirmação, ela só fica pendente (nunca executa sozinha).
   */
  async executeTool(toolName: string, params: ToolParams, label: string, origin: AuditOrigin = "automation"): Promise<{ status: "success" | "error" | "denied" | "unavailable" | "pending_confirmation"; message: string }> {
    const tool = capabilityRegistry.get(toolName);
    if (!tool) return { status: "unavailable", message: "Essa ação não existe no meu conjunto de ferramentas." };
    const decision = await this.permissions.decide(tool, undefined);
    if (decision.kind === "deny") { await this.history.record({ action: label, tool: tool.name, status: "denied", origin, result: decision.message }); return { status: "denied", message: decision.message }; }
    if (decision.kind === "unavailable") { await this.history.record({ action: label, tool: tool.name, status: "unavailable", origin, result: decision.message }); return { status: "unavailable", message: decision.message }; }
    if (decision.kind === "confirm") {
      const summary = tool.describe(params);
      await this.confirmations.create(tool.name, params, summary);
      await this.history.record({ action: label, tool: tool.name, status: "pending_confirmation", origin, result: summary });
      return { status: "pending_confirmation", message: `Aguardando a sua confirmação: ${summary}` };
    }
    const r = await this.run(tool, params, label, origin);
    return { status: (r.actions[0]?.status as "success" | "error") ?? "error", message: r.text };
  }

  private async run(tool: ToolDefinition, params: ToolParams, action: string, origin: AuditOrigin): Promise<AgentResponse> {
    try {
      const result = await tool.execute(params, { db: this.db, userId: this.userId, now: new Date() });
      const status = result.status ?? (result.ok ? "success" : "error");
      await this.history.record({
        action,
        tool: tool.name,
        status,
        origin,
        result: result.auditMessage ?? result.message,
        error: result.ok ? undefined : result.message,
        metadata: { params },
      });
      return {
        text: result.message,
        actions: [{ tool: tool.name, status, summary: tool.describe(params) }],
        confirmation: null,
        changed: result.ok && tool.module ? [tool.module] : [],
      };
    } catch (e) {
      const err = toActionError(e);
      await this.history.record({ action, tool: tool.name, status: "error", origin, result: err.userMessage, error: e instanceof Error ? e.message : String(e), metadata: { params } });
      return { text: err.userMessage, actions: [{ tool: tool.name, status: "error", summary: tool.describe(params) }], confirmation: null };
    }
  }
}
