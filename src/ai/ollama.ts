import type { LlmClient } from "./plan";

/** Ollama no computador (HTTP local). Funciona offline. Não existe equivalente local no Android nesta versão. */
export class OllamaClient implements LlmClient {
  id = "ollama";
  constructor(private baseUrl = "http://127.0.0.1:11434", private model = "llama3.1", private fetchFn: typeof fetch = (i, n) => fetch(i, n), private timeoutMs = 60_000) {}

  async available(): Promise<boolean> {
    try {
      const r = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
      if (!r.ok) return false;
      const j = (await r.json()) as { models?: Array<{ name: string }> };
      return (j.models ?? []).some((m) => m.name === this.model || m.name.startsWith(`${this.model}:`));
    } catch {
      return false;
    }
  }

  async complete(system: string, user: string): Promise<string> {
    const r = await this.fetchFn(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: this.model, stream: false, format: "json", messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!r.ok) throw new Error(`Ollama respondeu ${r.status}.`);
    const j = (await r.json()) as { message?: { content?: string } };
    if (!j.message?.content) throw new Error("Ollama não devolveu conteúdo.");
    return j.message.content;
  }
}
