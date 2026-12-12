import type { LlmClient } from "./plan";

type Avail = LlmClient & { available(): Promise<boolean> };

/** Usa o primeiro cliente disponível; se ele falhar, tenta o próximo. */
export class FirstAvailableClient implements LlmClient {
  id = "chain";
  constructor(private clients: Avail[]) {}
  async available(): Promise<boolean> {
    for (const c of this.clients) if (await c.available().catch(() => false)) return true;
    return false;
  }
  async complete(system: string, user: string): Promise<string> {
    let last: unknown;
    for (const c of this.clients) {
      if (!(await c.available().catch(() => false))) continue;
      try {
        return await c.complete(system, user);
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error("Nenhuma IA online disponível.");
  }
}
