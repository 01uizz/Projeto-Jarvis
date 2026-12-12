import type { ToolDefinition } from "@/features/agent/types";
import { buildPixCode, extractPixKey, isPixKey } from "@/features/finance/brcode";
import { formatBRL } from "@/finance/finance";

async function fromMemory(ctx: Parameters<ToolDefinition["execute"]>[1], like: string): Promise<string[]> {
  const { data } = await ctx.db.from("memories").select("content").eq("user_id", ctx.userId).eq("is_active", true).ilike("content", `%${like}%`).order("created_at", { ascending: false }).limit(5);
  return (data ?? []).map((r: any) => String(r.content));
}

export const pixCharge: ToolDefinition = {
  name: "pix_charge",
  module: "finance",
  description: "Gera um código Pix 'copia e cola' de COBRANÇA para o usuário receber (valor opcional). Não paga nada e não move dinheiro. A chave vem do pedido ou de uma memória 'Chave Pix: …'.",
  parameters: { amount: "número em reais (opcional)", key: "chave Pix (opcional se já guardada)", name: "nome do recebedor (opcional)", city: "cidade (opcional)", description: "texto curto (opcional)" },
  permission: "finance",
  risk: "low",
  requiresConfirmation: false,
  implemented: true,
  describe: (p) => `Gerar cobrança Pix${p.amount ? ` de ${formatBRL(Math.round(Number(p.amount) * 100))}` : ""}`,
  async execute(p, ctx) {
    let key = typeof p.key === "string" ? p.key.trim() : "";
    if (!key) {
      key = (await fromMemory(ctx, "chave pix")).map(extractPixKey).find(Boolean) ?? "";
    }
    if (!key) return { ok: false, status: "error", message: "Qual é a sua chave Pix? Diga, por exemplo: “guarde que minha chave Pix é seu@email.com”." };
    if (!isPixKey(key)) return { ok: false, status: "error", message: `“${key}” não parece uma chave Pix válida (e-mail, telefone, CPF/CNPJ ou chave aleatória). Confira e me diga de novo.` };
    let name = typeof p.name === "string" ? p.name : "";
    if (!name) {
      const { data } = await ctx.db.from("profiles").select("display_name").eq("id", ctx.userId).maybeSingle();
      name = String(data?.display_name ?? "");
    }
    let city = typeof p.city === "string" ? p.city : "";
    if (!city) city = (await fromMemory(ctx, "cidade")).map((t) => t.match(/cidade[:\s-]*([^,;|\n]+)/i)?.[1]?.trim()).find(Boolean) ?? "";
    const amount = p.amount === undefined || p.amount === null || p.amount === "" ? undefined : Number(p.amount);
    if (amount !== undefined && !(amount > 0)) return { ok: false, status: "error", message: "Não entendi o valor da cobrança." };
    let code: string;
    try {
      code = buildPixCode({ key, name, city, amount, description: typeof p.description === "string" ? p.description : undefined });
    } catch (e) {
      return { ok: false, status: "error", message: e instanceof Error ? e.message : "Não consegui gerar o código." };
    }
    return { ok: true, status: "success", message: `Cobrança Pix gerada${amount ? ` de ${formatBRL(Math.round(amount * 100))}` : " (sem valor definido)"}. Copie o código abaixo e cole no app do banco de quem vai pagar. Nenhum dinheiro foi movimentado.\n\n${code}`, data: { code } };
  },
};
