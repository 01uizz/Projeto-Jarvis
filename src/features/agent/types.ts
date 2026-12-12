import type { DataClient } from "@/data/client";
import type { ActionStatus } from "@/types";

export interface ToolContext {
  db: DataClient;
  userId: string;
  now: Date;
}

export interface ToolResult {
  ok: boolean;
  /** Texto curto para mostrar ao usuário. */
  message: string;
  data?: unknown;
  /** Texto gravado no histórico de ações quando a mensagem ao usuário tem dado sensível (ex.: localização). */
  auditMessage?: string;
  status?: ActionStatus;
}

export type RiskLevel = "low" | "medium" | "high";

export type ToolParams = Record<string, unknown>;

export interface ToolDefinition {
  name: string;
  description: string;
  /** Descrição dos parâmetros aceitos (para documentação e provedores de IA). */
  parameters: Record<string, string>;
  /** Permissão exigida (chave em user_permissions). */
  permission: string;
  risk: RiskLevel;
  /** Se true, sempre pede confirmação, independentemente da autonomia. */
  requiresConfirmation: boolean;
  /** Onde a ferramenta funciona. "android" = exige o aplicativo Android com aparelho online. Padrão: "any". */
  platform?: "any" | "android";
  /** Operação financeira/compra: exige confirmação individual por botão (nunca só por voz) e não é liberada por autonomia. */
  financial?: boolean;
  /** Módulo de dados alterado (para a interface atualizar). */
  module?: string;
  /** False quando a integração real ainda não existe. A ferramenta nunca finge executar. */
  implemented: boolean;
  /** Texto exibido quando implemented = false. */
  unavailableReason?: string;
  /** Resume a ação em linguagem natural, usado na confirmação e no histórico. */
  describe(params: ToolParams): string;
  execute(params: ToolParams, ctx: ToolContext): Promise<ToolResult>;
}

export type AgentPlan =
  | { kind: "reply"; text: string; /** O provedor de regras não reconheceu o pedido: o roteador tenta uma IA, se houver. */ unmatched?: boolean }
  | {
      kind: "tool";
      tool: string;
      params: ToolParams;
      /** Força uma confirmação antes de executar (ex.: o usuário só disse que "tem que" fazer algo). */
      confirm?: boolean;
      /** Pergunta mostrada ao usuário quando há confirmação. */
      question?: string;
    };

export interface AIProvider {
  id: string;
  /** Interpreta a mensagem e decide entre responder ou usar uma ferramenta. */
  plan(message: string, ctx: { now: Date; history?: ChatTurn[] }): Promise<AgentPlan>;
}

/** Uma fala recente da conversa, dada à IA como contexto. */
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}
