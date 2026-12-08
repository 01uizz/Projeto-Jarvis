"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/Providers";
import { Badge, Button, Card, EmptyState, Input, Loading, Select, useToast } from "@/components/ui";
import { addTransaction, formatBRL, monthSummary, parseBRL, setBudget } from "@/finance/finance";
import type { MonthSummary, TxKind } from "@/finance/finance";
import { friendlyError } from "@/lib/errors";

const thisMonth = () => new Date().toISOString().slice(0, 7);

export function FinancePanel() {
  const { db } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(thisMonth());
  const [sum, setSum] = useState<MonthSummary | null>(null);
  const [kind, setKind] = useState<TxKind>("expense");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [desc, setDesc] = useState("");
  const [bCat, setBCat] = useState("");
  const [bLimit, setBLimit] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!db) return;
    try {
      setSum(await monthSummary(db, month));
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  }, [db, month, toast]);
  useEffect(() => {
    load();
  }, [load]);

  const add = async () => {
    const cents = parseBRL(amount);
    if (!db || cents === null || cents <= 0) return toast("Informe um valor válido, como 25,90.", "error");
    setBusy(true);
    try {
      await addTransaction(db, { kind, amountCents: cents, category, description: desc });
      setAmount(""); setDesc("");
      toast(kind === "expense" ? "Despesa registrada." : "Receita registrada.", "success");
      await load();
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const saveBudget = async () => {
    const cents = parseBRL(bLimit);
    if (!db || !bCat.trim() || cents === null || cents <= 0) return toast("Informe a categoria e um limite válido.", "error");
    try {
      await setBudget(db, bCat, month, cents);
      setBCat(""); setBLimit("");
      await load();
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  };

  if (!sum) return <Loading />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Registro e acompanhamento. O JARVIS não movimenta dinheiro: Pix e pagamentos reais dependem de uma integração bancária que ainda não está conectada.</p>
      <Input label="Mês" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      <div className="grid grid-cols-3 gap-2 text-center">
        <Card className="!p-3"><p className="text-xs text-muted">Receitas</p><p className="font-semibold">{formatBRL(sum.incomeCents)}</p></Card>
        <Card className="!p-3"><p className="text-xs text-muted">Despesas</p><p className="font-semibold">{formatBRL(sum.expenseCents)}</p></Card>
        <Card className="!p-3"><p className="text-xs text-muted">Saldo</p><p className="font-semibold">{formatBRL(sum.balanceCents)}</p></Card>
      </div>

      <Card className="space-y-2">
        <h2 className="font-medium">Novo lançamento</h2>
        <Select label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as TxKind)}>
          <option value="expense">Despesa</option>
          <option value="income">Receita</option>
        </Select>
        <Input label="Valor (R$)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="25,90" />
        <Input label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="mercado, transporte…" />
        <Input label="Descrição (opcional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <Button onClick={add} loading={busy}>Registrar</Button>
      </Card>

      <section className="space-y-2">
        <h2 className="font-medium">Gastos por categoria</h2>
        {sum.byCategory.length === 0 ? <EmptyState title="Sem despesas neste mês" /> : sum.byCategory.map((c) => (
          <Card key={c.category} className="flex items-center justify-between !p-3"><span>{c.category}</span><span>{formatBRL(c.expenseCents)}</span></Card>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Orçamentos</h2>
        {sum.budgets.map((b) => (
          <Card key={b.category} className="flex items-center justify-between !p-3">
            <span>{b.category}: {formatBRL(b.spentCents)} de {formatBRL(b.limitCents)}</span>
            {b.over ? <Badge tone="danger">Estourou</Badge> : <Badge tone="success">Restam {formatBRL(b.remainingCents)}</Badge>}
          </Card>
        ))}
        <Card className="space-y-2">
          <Input label="Categoria" value={bCat} onChange={(e) => setBCat(e.target.value)} />
          <Input label="Limite do mês (R$)" inputMode="decimal" value={bLimit} onChange={(e) => setBLimit(e.target.value)} />
          <Button variant="secondary" onClick={saveBudget}>Definir orçamento</Button>
        </Card>
      </section>

      <Card className="!p-3 text-sm text-muted">
        <p className="font-medium text-text">Pix e pagamentos</p>
        <p>Essa integração ainda não está conectada.</p>
      </Card>
    </div>
  );
}
