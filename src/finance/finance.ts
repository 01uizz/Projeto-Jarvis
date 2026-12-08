import type { DataClient } from "@/data/client";

export class FinanceError extends Error {}

/** "R$ 1.234,50" / "12,5" / "12.50" → centavos. Nulo se não for um valor claro. Nunca estima. */
export function parseBRL(text: string): number | null {
  const t = text.replace(/R\$\s*/gi, "").replace(/\s/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+\.\d{1,2}$/.test(t)) return null;
  const normalized = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  const v = Number(normalized);
  return Number.isFinite(v) ? Math.round(v * 100) : null;
}

export const formatBRL = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type TxKind = "expense" | "income";

export interface NewTransaction {
  kind: TxKind;
  amountCents: number;
  category?: string;
  description?: string;
  occurredAt?: string;
  account?: string;
}

export async function addTransaction(db: DataClient, t: NewTransaction, now = () => new Date()): Promise<string> {
  if (!Number.isInteger(t.amountCents) || t.amountCents <= 0) throw new FinanceError("O valor precisa ser maior que zero.");
  if (t.kind !== "expense" && t.kind !== "income") throw new FinanceError("Tipo inválido.");
  const { data, error } = await db
    .from("finance_transactions")
    .insert({ user_id: db.userId, kind: t.kind, amount_cents: t.amountCents, currency: "BRL", category: t.category?.trim() || "outros", description: t.description?.trim() || null, occurred_at: t.occurredAt ?? now().toISOString(), account: t.account ?? null })
    .select("id")
    .single();
  if (error || !data) throw new FinanceError(error?.message ?? "Não consegui registrar.");
  return data.id as string;
}

export interface MonthSummary {
  month: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  byCategory: Array<{ category: string; expenseCents: number }>;
  budgets: Array<{ category: string; limitCents: number; spentCents: number; remainingCents: number; over: boolean }>;
}

const monthRange = (month: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new FinanceError("Mês inválido (use AAAA-MM).");
  const [y, m] = month.split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() };
};

export async function setBudget(db: DataClient, category: string, month: string, limitCents: number): Promise<void> {
  monthRange(month);
  if (!Number.isInteger(limitCents) || limitCents <= 0) throw new FinanceError("O limite precisa ser maior que zero.");
  const { error } = await db.from("finance_budgets").upsert({ user_id: db.userId, category: category.trim(), month, limit_cents: limitCents }, { onConflict: "user_id,category,month" });
  if (error) throw new FinanceError(error.message);
}

export async function monthSummary(db: DataClient, month: string): Promise<MonthSummary> {
  const { from, to } = monthRange(month);
  const { data, error } = await db.from("finance_transactions").select("kind, amount_cents, category").gte("occurred_at", from).lt("occurred_at", to);
  if (error) throw new FinanceError(error.message);
  let income = 0, expense = 0;
  const cats = new Map<string, number>();
  for (const r of (data ?? []) as Array<{ kind: TxKind; amount_cents: number; category: string }>) {
    if (r.kind === "income") income += r.amount_cents;
    else {
      expense += r.amount_cents;
      cats.set(r.category, (cats.get(r.category) ?? 0) + r.amount_cents);
    }
  }
  const b = await db.from("finance_budgets").select("category, limit_cents").eq("month", month);
  const budgets = ((b.data ?? []) as Array<{ category: string; limit_cents: number }>).map((x) => {
    const spent = cats.get(x.category) ?? 0;
    return { category: x.category, limitCents: x.limit_cents, spentCents: spent, remainingCents: x.limit_cents - spent, over: spent > x.limit_cents };
  });
  return { month, incomeCents: income, expenseCents: expense, balanceCents: income - expense, byCategory: [...cats].map(([category, expenseCents]) => ({ category, expenseCents })).sort((a, b2) => b2.expenseCents - a.expenseCents), budgets };
}

// ---------------- Pix: PREPARAR, nunca executar ----------------

const onlyDigits = (s: string) => s.replace(/\D/g, "");

export function validCPF(raw: string): boolean {
  const c = onlyDigits(raw);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (const len of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(c[i]) * (len + 1 - i);
    const d = ((sum * 10) % 11) % 10;
    if (d !== Number(c[len])) return false;
  }
  return true;
}

export function validCNPJ(raw: string): boolean {
  const c = onlyDigits(raw);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const calc = (len: number) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = w.reduce((a, wi, i) => a + Number(c[i]) * wi, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
}

export type PixKeyType = "cpf" | "cnpj" | "email" | "phone" | "random";

export function classifyPixKey(key: string): { type: PixKeyType; normalized: string } | null {
  const k = key.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return { type: "random", normalized: k.toLowerCase() };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(k)) return { type: "email", normalized: k.toLowerCase() };
  if (/^\+55\d{10,11}$/.test(k.replace(/[\s()-]/g, ""))) return { type: "phone", normalized: k.replace(/[\s()-]/g, "") };
  const d = onlyDigits(k);
  if (d.length === 11 && validCPF(d)) return { type: "cpf", normalized: d };
  if (d.length === 14 && validCNPJ(d)) return { type: "cnpj", normalized: d };
  return null;
}

export interface PixDraft {
  keyType: PixKeyType;
  key: string;
  amountCents: number;
  recipientName: string | null;
  summary: string;
}

/** Valida e monta o rascunho para a confirmação. NÃO envia nada. Rejeita qualquer dado de autenticação bancária. */
export function preparePix(input: { key: string; amountCents: number; recipientName?: string }): PixDraft {
  const k = classifyPixKey(input.key);
  if (!k) throw new FinanceError("Chave Pix inválida. Confira CPF, CNPJ, e-mail, telefone com +55 ou chave aleatória.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new FinanceError("O valor do Pix precisa ser maior que zero.");
  if (input.amountCents > 100_000_00) throw new FinanceError("Valor acima do limite de segurança do JARVIS (R$ 100.000,00).");
  const name = input.recipientName?.trim() || null;
  return { keyType: k.type, key: k.normalized, amountCents: input.amountCents, recipientName: name, summary: `Pix de ${formatBRL(input.amountCents)} para ${name ?? "destinatário não informado"} (chave ${k.type}: ${maskKey(k.type, k.normalized)})` };
}

export function maskKey(type: PixKeyType, key: string): string {
  if (type === "cpf") return `***.${key.slice(3, 6)}.***-${key.slice(9)}`;
  if (type === "cnpj") return `**.***.${key.slice(5, 8)}/****-${key.slice(12)}`;
  if (type === "email") return key.replace(/^(.).*(@.*)$/, "$1***$2");
  if (type === "phone") return key.slice(0, 5) + "****" + key.slice(-2);
  return key.slice(0, 8) + "…";
}

export interface PixExecution {
  ok: false;
  status: "not_connected";
  message: string;
}

/** Sem integração bancária autorizada não há como enviar Pix, e o JARVIS não finge que enviou. */
export function executePix(_draft: PixDraft): PixExecution {
  return { ok: false, status: "not_connected", message: "Essa integração ainda não está conectada. Nenhum Pix foi enviado. Abra o app do seu banco para concluir." };
}

const SECRET_WORDS = /\b(senha|pin|token|otp|c[óo]digo de seguran[çc]a|cvv)\b/i;
/** Texto que parece conter segredo bancário não deve ser gravado em histórico. */
export function containsBankingSecret(text: string): boolean {
  return SECRET_WORDS.test(text) || /\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/.test(text);
}
