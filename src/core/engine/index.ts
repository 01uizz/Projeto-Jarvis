import { rulesProvider } from "@/features/agent/rulesProvider";
import { listTools } from "@/features/agent/tools";
import { AIRouter } from "./aiRouter";
import { CapabilityRegistry } from "./capabilityRegistry";

export * from "./actionHistory";
export * from "./aiRouter";
export * from "./capabilityRegistry";
export * from "./confirmationManager";
export * from "./errors";
export * from "./permissionManager";

/** Registro oficial de capacidades (todas as ferramentas do agente). */
export const capabilityRegistry = new CapabilityRegistry(listTools());

/**
 * Roteador padrão. Hoje só existe o provedor LOCAL de regras (funciona offline, capacidade reduzida).
 * Provedores online/modelos locais (Etapa 7) entram aqui como novos RoutedProvider, sem mudar o Agent.
 */
export function createDefaultRouter(prefs?: () => { localOnly?: boolean; online?: boolean }): AIRouter {
  return new AIRouter([{ provider: rulesProvider, kind: "local", handles: "simple", cost: 0, available: async () => true }], prefs);
}
