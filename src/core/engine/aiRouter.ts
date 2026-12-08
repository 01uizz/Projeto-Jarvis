import type { AgentPlan, AIProvider } from "@/features/agent/types";

export type Complexity = "simple" | "complex";
export type ProviderKind = "local" | "online";

export interface RoutedProvider {
  provider: AIProvider;
  kind: ProviderKind;
  /** Maior complexidade que o provedor aceita. */
  handles: Complexity;
  /** Custo relativo (menor = preferido). */
  cost: number;
  /** Está utilizável agora? (chave configurada, internet, modelo local instalado…) */
  available: () => Promise<boolean>;
}

export interface RouterPreferences {
  /** Privacidade máxima: nunca usa provedor online. */
  localOnly?: boolean;
  /** Sem internet: só locais. */
  online?: boolean;
}

/** Heurística explícita e testável: pedidos longos, com várias ações ou que pedem raciocínio/pesquisa são "complexos". */
export function classifyComplexity(message: string): Complexity {
  const t = message.toLowerCase();
  const words = t.trim().split(/\s+/).length;
  const steps = (t.match(/\b(e depois|depois|e também|também|em seguida|e me|, e )\b/g) ?? []).length;
  if (words > 25 || steps >= 2) return "complex";
  if (/\b(pesquise|pesquisar|compare|compar[ae]r|planeje|planejar|resuma|resumir|explique|por que|porque|qual o melhor|organize)\b/.test(t)) return "complex";
  return "simple";
}

export interface RouteDecision {
  provider: RoutedProvider | null;
  reason: string;
}

/**
 * AI Action Router: escolhe o provedor por disponibilidade, complexidade, privacidade, custo e preferência.
 * Sem provedor online configurado, tudo cai no provedor local de regras (capacidade reduzida, mas funcional offline).
 * Se o melhor provedor falhar, tenta o próximo; se todos falharem, devolve erro claro (nunca inventa uma ação).
 */
export class AIRouter implements AIProvider {
  id = "router";

  constructor(
    private providers: RoutedProvider[],
    private prefs: () => RouterPreferences = () => ({}),
  ) {}

  async choose(message: string): Promise<RouteDecision[]> {
    const prefs = this.prefs();
    const complexity = classifyComplexity(message);
    const out: RouteDecision[] = [];
    for (const p of this.providers) {
      if (p.kind === "online" && (prefs.localOnly || prefs.online === false)) continue;
      if (!(await p.available().catch(() => false))) continue;
      out.push({ provider: p, reason: `${p.kind}, ${complexity}` });
    }
    // Complexo: prefere online (mais capaz); simples: prefere local (privacidade/custo). Depois, menor custo.
    return out.sort((a, b) => {
      const pa = a.provider!;
      const pb = b.provider!;
      const wantOnline = complexity === "complex";
      const rank = (p: RoutedProvider) => (p.kind === (wantOnline ? "online" : "local") ? 0 : 1);
      const capable = (p: RoutedProvider) => (complexity === "complex" && p.handles !== "complex" ? 1 : 0);
      return capable(pa) - capable(pb) || rank(pa) - rank(pb) || pa.cost - pb.cost;
    });
  }

  async plan(message: string, ctx: { now: Date }): Promise<AgentPlan> {
    const candidates = await this.choose(message);
    if (candidates.length === 0) throw new Error("Nenhum provedor de IA disponível no momento.");
    let lastError: unknown;
    for (const c of candidates) {
      try {
        return await c.provider!.provider.plan(message, ctx);
      } catch (e) {
        lastError = e;
        console.error(`[JARVIS] provedor ${c.provider!.provider.id} falhou`, e);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Todos os provedores de IA falharam.");
  }
}
