import { AIRouter } from "@/core/engine";
import { rulesProvider } from "@/features/agent/rulesProvider";
import type { RoutedProvider } from "@/core/engine";
import { listTools } from "@/features/agent/tools";
import { LlmPlanner } from "./plan";
import type { LlmClient } from "./plan";

export interface HybridOptions {
  ollama?: LlmClient & { available(): Promise<boolean> };
  online?: LlmClient & { available(): Promise<boolean> };
  prefs?: () => { localOnly?: boolean; online?: boolean };
}

/**
 * Roteador híbrido: regras locais (sempre disponíveis, offline), Ollama (computador, local) e IA online (proxy no servidor).
 * Pedidos simples preferem o local; complexos preferem o online; se um falhar o próximo é tentado.
 */
export function createHybridRouter(o: HybridOptions): AIRouter {
  const providers: RoutedProvider[] = [{ provider: rulesProvider, kind: "local", handles: "simple", cost: 0, available: async () => true }];
  if (o.ollama) providers.push({ provider: new LlmPlanner(o.ollama, listTools), kind: "local", handles: "complex", cost: 2, available: () => o.ollama!.available() });
  if (o.online) providers.push({ provider: new LlmPlanner(o.online, listTools), kind: "online", handles: "complex", cost: 5, available: () => o.online!.available() });
  return new AIRouter(providers, o.prefs);
}
