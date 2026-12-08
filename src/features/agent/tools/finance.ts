import type { ToolDefinition } from "@/features/agent/types";
import { addTransaction, containsBankingSecret, formatBRL, monthSummary } from "@/finance/finance";

const currentMonth = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

function makeAdd(name: string, kind: "expense" | "income"): ToolDefinition {
  const label = kind === "expense" ? "despesa" : "receita";
  return {
    name,
    module: "finance",
    description: `Registra uma ${label} no controle financeiro local. NÃO movimenta dinheiro nem acessa banco.`,
    parameters: { amount_cents: "inteiro em centavos (obrigatório)", category: "string (opcional)", description: "string (opcional)", occurred_at: "ISO 8601 (opcional)" },
    permission: "finance",
    risk: "low",
    requiresConfirmation: false,
    implemented: true,
    describe: (p) => `Registrar ${label} de ${formatBRL(Number(p.amount_cents ?? 0))}${p.category ? ` em ${String(p.category)}` : ""}`,
    async execute(p, ctx) {
      const cents = Number(p.amount_cents);
      if (!Number.isInteger(cents) || cents <= 0) return { ok: false, status: "error", message: "Não entendi o valor. Diga, por exemplo: gastei 50 reais no mercado." };
      if (containsBankingSecret(`${p.description ?? ""} ${p.category ?? ""}`)) return { ok: false, status: "error", message: "Não registro senhas, PIN ou códigos. Tire isso da descrição e tente de novo." };
      const id = await addTransaction(ctx.db, { kind, amountCents: cents, category: typeof p.category === "string" ? p.category : undefined, description: typeof p.description === "string" ? p.description : undefined, occurredAt: typeof p.occurred_at === "string" ? p.occurred_at : ctx.now.toISOString() });
      return { ok: true, status: "success", message: `Pronto. ${kind === "expense" ? "Despesa" : "Receita"} de ${formatBRL(cents)} registrada${p.category ? ` em ${String(p.category)}` : ""}.`, data: { id } };
    },
  };
}

export const addExpense = makeAdd("add_expense", "expense");
export const addIncome = makeAdd("add_income", "income");

export const financeSummary: ToolDefinition = {
  name: "finance_summary",
  module: "finance",
  description: "Resumo do mês: receitas, despesas, saldo, maiores categorias e orçamentos.",
  parameters: { month: "AAAA-MM (opcional; padrão: mês atual)" },
  permission: "finance",
  risk: "low",
  requiresConfirmation: false,
  implemented: true,
  describe: (p) => `Resumo financeiro de ${String(p.month ?? "este mês")}`,
  async execute(p, ctx) {
    const month = typeof p.month === "string" ? p.month : currentMonth(ctx.now);
    const s = await monthSummary(ctx.db, month);
    if (s.incomeCents === 0 && s.expenseCents === 0) return { ok: true, status: "success", message: `Não há lançamentos em ${month}.` };
    const top = s.byCategory.slice(0, 3).map((c) => `${c.category}: ${formatBRL(c.expenseCents)}`).join("; ");
    const over = s.budgets.filter((b) => b.over).map((b) => b.category);
    return { ok: true, status: "success", message: `Em ${month}: receitas ${formatBRL(s.incomeCents)}, despesas ${formatBRL(s.expenseCents)}, saldo ${formatBRL(s.balanceCents)}.${top ? ` Maiores gastos: ${top}.` : ""}${over.length ? ` Orçamento estourado em: ${over.join(", ")}.` : ""}` };
  },
};
