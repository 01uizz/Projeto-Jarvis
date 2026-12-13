import type { ToolContext, ToolDefinition } from "@/features/agent/types";
import { serverCall } from "@/integrations/serverApi";

const PHONE = /\+?\d[\d\s().-]{8,}\d/;
export const toDigits = (s: string) => s.replace(/\D/g, "");
export function normalizeBR(s: string): string | null {
  const d = toDigits(s);
  if (d.length >= 10 && d.length <= 11) return `55${d}`;
  return d.length >= 12 && d.length <= 15 ? d : null;
}

/** Número direto ou nome de um contato guardado na memória ("Contato Maria: WhatsApp 11 98888-7777"). */
export async function resolveRecipient(to: string, ctx: ToolContext): Promise<{ phone: string; label: string } | null> {
  const direct = PHONE.test(to) ? normalizeBR(to.match(PHONE)![0]) : null;
  if (direct) return { phone: direct, label: to.trim() };
  const name = to.trim().replace(/[%_]/g, "");
  if (!name) return null;
  const { data } = await ctx.db.from("memories").select("content").eq("user_id", ctx.userId).eq("is_active", true).ilike("content", `%${name}%`).order("created_at", { ascending: false }).limit(10);
  for (const r of data ?? []) {
    const m = String((r as any).content).match(PHONE);
    const phone = m ? normalizeBR(m[0]) : null;
    if (phone) return { phone, label: name };
  }
  return null;
}

async function whatsappReady(): Promise<boolean> {
  const r = await serverCall<{ whatsapp?: { configured?: boolean } }>("GET", "/connectors/status");
  return !!(r?.ok && r.json.whatsapp?.configured);
}

export const messageSend: ToolDefinition = {
  name: "message_send",
  description: "Envia uma mensagem de WhatsApp. Com o WhatsApp Business conectado no servidor, envia de verdade pela API oficial; senão, prepara o link do WhatsApp com a mensagem pronta (a pessoa toca em enviar). O destinatário é um número ou o nome de um contato guardado na memória.",
  parameters: { to: "número com DDD ou nome do contato (obrigatório)", body: "texto da mensagem (obrigatório)" },
  permission: "messaging",
  risk: "high",
  requiresConfirmation: true,
  implemented: true,
  describe: (p) => `Enviar WhatsApp para ${String(p.to ?? "?")}: “${String(p.body ?? "").slice(0, 80)}”`,
  async execute(p, ctx) {
    const body = String(p.body ?? "").trim();
    if (!body) return { ok: false, status: "error", message: "Qual é o texto da mensagem?" };
    const who = await resolveRecipient(String(p.to ?? ""), ctx);
    if (!who) return { ok: false, status: "error", message: `Não achei o número de “${String(p.to ?? "")}”. Diga o número com DDD ou peça: “guarde o contato ${String(p.to ?? "Fulano")}: WhatsApp 11 98888-7777”.` };
    const link = `https://wa.me/${who.phone}?text=${encodeURIComponent(body)}`;
    if (await whatsappReady()) {
      const r = await serverCall<{ id?: string; error?: string }>("POST", "/connectors/whatsapp/send", { to: who.phone, text: body });
      if (r?.ok && r.json.id) return { ok: true, status: "success", message: `Mensagem enviada pelo WhatsApp para ${who.label}.`, data: { id: r.json.id } };
      if (r) return { ok: false, status: "error", message: `${r.json.error ?? "O WhatsApp recusou o envio."} Nada foi enviado. Se quiser, abra a conversa com a mensagem pronta: ${link}` };
      return { ok: false, status: "error", message: `Não consegui falar com o servidor. Nada foi enviado. Mensagem pronta no WhatsApp: ${link}` };
    }
    return { ok: true, status: "success", message: `O WhatsApp Business ainda não está conectado, então NÃO enviei. Preparei a mensagem para ${who.label}: toque no link, o WhatsApp abre com o texto pronto e você toca em enviar.\n${link}` };
  },
};

export const _internal = { PHONE };
