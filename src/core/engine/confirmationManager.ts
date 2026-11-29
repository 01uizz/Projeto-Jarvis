import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolParams } from "@/features/agent/types";
import { ActionError } from "./errors";

export type ConfirmationChannel = "button" | "text" | "voice";
export type ReplyKind = "yes" | "no" | "ambiguous";

/** Tempo de validade de uma confirmação. Depois disso ela é cancelada e nunca mais executa. */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

export interface StoredConfirmation {
  id: string;
  tool: string;
  params: ToolParams;
  summary: string;
  status: "pending" | "confirmed" | "cancelled";
  created_at: string | null;
}

const COLUMNS = "id, tool, params, summary, status, created_at";

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const NEGATION = /\b(nao|cancela|cancelar|cancele|pare|para|deixa|esquece|desiste|negativo|nunca|espera|calma)\b/;
const HEDGE = /\b(talvez|acho|sera|nao sei|depois|quem sabe|mais ou menos|tanto faz)\b/;
const YES_TEXT = /^(sim|s|pode|pode sim|claro|isso|isso mesmo|confirmo|confirmar|confirma|ok|pode criar|pode fazer|pode executar|vai|faca|faz|sim confirmar|sim confirmo|sim pode)$/;
// Por voz: exige afirmação inequívoca (curta e sem hesitação). Ruído e frases soltas viram "ambíguo".
const YES_VOICE = /^(sim|sim confirmar|sim confirmo|confirmo|confirmar|sim pode|sim pode fazer|pode fazer|pode executar|isso mesmo confirmar)$/;

/** Interpreta a resposta do usuário a UMA confirmação pendente. Na dúvida, nunca é "yes". */
export function parseConfirmationReply(text: string, channel: ConfirmationChannel): ReplyKind {
  const t = norm(text);
  if (!t || t.split(" ").length > 6) return "ambiguous";
  if (NEGATION.test(t)) return "no";
  if (HEDGE.test(t)) return "ambiguous";
  return (channel === "voice" ? YES_VOICE : YES_TEXT).test(t) ? "yes" : "ambiguous";
}

export function isExpired(createdAt: string | null, now = Date.now()): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now - t > CONFIRMATION_TTL_MS;
}

/**
 * Confirmation Manager: cada confirmação é gravada em action_confirmations, vinculada a UMA ação (ferramenta + parâmetros
 * guardados no banco; quem executa usa os parâmetros guardados, nunca os do texto do "sim"), vale uma vez e expira.
 * Financeiro: só o botão da interface confirma (voz/texto não bastam).
 */
export class ConfirmationManager {
  constructor(
    private supabase: SupabaseClient,
    private userId: string,
  ) {}

  async create(tool: string, params: ToolParams, summary: string): Promise<StoredConfirmation> {
    const { data, error } = await this.supabase
      .from("action_confirmations")
      .insert({ user_id: this.userId, tool, params, summary, status: "pending" })
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return data as StoredConfirmation;
  }

  async get(id: string): Promise<StoredConfirmation | null> {
    const { data, error } = await this.supabase.from("action_confirmations").select(COLUMNS).eq("id", id).eq("user_id", this.userId).maybeSingle();
    if (error) throw error;
    return (data as StoredConfirmation | null) ?? null;
  }

  /** Confirmação pendente mais recente (para "sim" falado/digitado sem botão). */
  async latestPending(): Promise<StoredConfirmation | null> {
    const { data, error } = await this.supabase
      .from("action_confirmations")
      .select(COLUMNS)
      .eq("user_id", this.userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as StoredConfirmation | null) ?? null;
  }

  /**
   * Valida e consome a confirmação (uso único). Lança ActionError se não existir, já foi usada, expirou
   * ou veio por um canal que a política não aceita.
   */
  async consume(id: string, approve: boolean, opts: { financial: boolean; channel: ConfirmationChannel }): Promise<StoredConfirmation> {
    const stored = await this.get(id);
    if (!stored || stored.status !== "pending") throw new ActionError("confirmation_missing", "Essa confirmação não está mais disponível.");
    if (isExpired(stored.created_at)) {
      await this.mark(id, "cancelled");
      throw new ActionError("confirmation_expired", "Essa confirmação expirou. Peça de novo se ainda quiser executar.");
    }
    if (approve && opts.financial && opts.channel !== "button") {
      throw new ActionError("confirmation_channel", "Operações financeiras e compras só são confirmadas pelo botão de confirmação na tela, e não por voz ou texto.");
    }
    const changed = await this.mark(id, approve ? "confirmed" : "cancelled");
    if (!changed) throw new ActionError("confirmation_missing", "Essa confirmação já foi usada.");
    return stored;
  }

  /** Marca como resolvida só se ainda estiver pendente. Retorna false se outra requisição chegou primeiro. */
  async mark(id: string, status: "confirmed" | "cancelled"): Promise<boolean> {
    const { data, error } = await this.supabase
      .from("action_confirmations")
      .update({ status, resolved_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", this.userId)
      .eq("status", "pending")
      .select("id");
    if (error) throw error;
    return (data ?? []).length > 0;
  }
}
