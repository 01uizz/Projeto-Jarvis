import type { LlmClient } from "./plan";
import { getAiKey, getAiModel } from "./config";

export class AiHttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "AiHttpError";
  }
}

/**
 * IA online chamando a API da Anthropic direto do aparelho, com a chave do próprio usuário (nunca guardada no repositório).
 * O cabeçalho anthropic-dangerous-direct-browser-access é o que a API exige para chamadas vindas de navegador/WebView.
 */
export class DirectAnthropicClient implements LlmClient {
  id = "anthropic-direct";
  constructor(
    private fetchFn: typeof fetch = (i, n) => fetch(i, n),
    private baseUrl = "https://api.anthropic.com",
    private timeoutMs = 60_000,
  ) {}

  async available(): Promise<boolean> {
    return getAiKey().length > 0;
  }

  async complete(system: string, user: string): Promise<string> {
    const key = getAiKey();
    if (!key) throw new Error("Sem chave de IA configurada.");
    const r = await this.fetchFn(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: getAiModel(), max_tokens: 1024, system, messages: [{ role: "user", content: user }] }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
      const why = r.status === 401 ? "A chave de IA foi recusada (inválida ou revogada)." : r.status === 429 ? "Limite de uso da IA atingido. Tente de novo em instantes." : r.status === 402 || /credit|billing/i.test(j.error?.message ?? "") ? "A conta da IA está sem créditos." : `A IA respondeu com erro ${r.status}.`;
      throw new AiHttpError(why, r.status);
    }
    const j = (await r.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    if (!text.trim()) throw new Error("A IA não devolveu texto.");
    return text;
  }
}
