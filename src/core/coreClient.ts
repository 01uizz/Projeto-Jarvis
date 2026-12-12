import type { DataClient } from "@/data/client";
import { Agent } from "@/features/agent/agent";
import type { AgentResponse } from "@/features/agent/agent";
import { createHybridRouter } from "@/ai/router";
import { OllamaClient } from "@/ai/ollama";
import { ProxyClient } from "@/ai/proxy";
import { DirectAnthropicClient } from "@/ai/direct";
import { FirstAvailableClient } from "@/ai/chain";
import type { ChatTurn } from "@/features/agent/types";

const isNative = () => Boolean((globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
const localOnly = () => {
  try {
    return localStorage.getItem("jarvis.ai.local_only") === "1";
  } catch {
    return false;
  }
};

/** Android: regras locais + IA online (proxy). Computador/navegador: também tenta o Ollama local (só responde se estiver instalado e rodando). */
function makeAgent(db: DataClient): Agent {
  const router = createHybridRouter({
    ollama: isNative() ? undefined : new OllamaClient(),
    online: new FirstAvailableClient([new ProxyClient(), new DirectAnthropicClient()]),
    prefs: () => ({ localOnly: localOnly(), online: typeof navigator === "undefined" ? true : navigator.onLine }),
  });
  return new Agent(db, db.userId, router);
}

/**
 * JARVIS Core NO APARELHO. O Action Engine roda localmente sobre o banco local; não há mais rotas de servidor
 * para executar ações. (A IA online, quando existir, passa por um proxy; o planejador por regras é local.)
 */
export class CoreUnavailableError extends Error {}

export const coreClient = {
  async message(db: DataClient, message: string, history?: ChatTurn[]): Promise<AgentResponse> {
    try {
      return await makeAgent(db).handle(message, history);
    } catch (e) {
      console.error("[JARVIS Core]", e);
      throw new CoreUnavailableError("O Core encontrou um erro inesperado. Tente novamente.");
    }
  },
  async resolve(db: DataClient, confirmationId: string, approve: boolean, channel: "button" | "text" | "voice" = "button"): Promise<AgentResponse> {
    try {
      return await makeAgent(db).resolve(confirmationId, approve, channel);
    } catch (e) {
      console.error("[JARVIS Core]", e);
      throw new CoreUnavailableError("O Core encontrou um erro inesperado. Tente novamente.");
    }
  },
  /** Executa uma ação de automação pelo mesmo Action Engine (permissões, confirmação e histórico valem igual). */
  async runAutomationAction(db: DataClient, tool: string, params: Record<string, unknown>, label: string) {
    return makeAgent(db).executeTool(tool, params, label, "automation");
  },
  async ping(_db: DataClient): Promise<{ ok: boolean; time: string }> {
    return { ok: true, time: new Date().toISOString() };
  },
};
