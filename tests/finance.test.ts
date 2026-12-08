import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";
import { addTransaction, classifyPixKey, containsBankingSecret, executePix, formatBRL, maskKey, monthSummary, parseBRL, preparePix, setBudget, validCNPJ, validCPF } from "../src/finance/finance";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }
const throws = async (f: () => unknown) => { try { await f(); return false; } catch { return true; } };

async function main() {
  ok(parseBRL("R$ 1.234,50") === 123450 && parseBRL("12,5") === 1250 && parseBRL("12.50") === 1250 && parseBRL("7") === 700, "parseBRL formatos válidos");
  ok(parseBRL("abc") === null && parseBRL("") === null && parseBRL("1,234,5") === null, "parseBRL não adivinha");
  ok(formatBRL(123450).replace(/\s/g, " ").includes("1.234,50"), "formatBRL");

  ok(validCPF("529.982.247-25") && !validCPF("529.982.247-24") && !validCPF("111.111.111-11"), "CPF: dígito verificador");
  ok(validCNPJ("11.222.333/0001-81") && !validCNPJ("11.222.333/0001-80"), "CNPJ: dígito verificador");
  ok(classifyPixKey("529.982.247-25")?.type === "cpf", "chave CPF");
  ok(classifyPixKey("Ana@Exemplo.com")?.normalized === "ana@exemplo.com", "chave e-mail");
  ok(classifyPixKey("+55 (11) 91234-5678")?.type === "phone", "chave telefone");
  ok(classifyPixKey("123e4567-e89b-12d3-a456-426614174000")?.type === "random", "chave aleatória");
  ok(classifyPixKey("12345") === null && classifyPixKey("529.982.247-24") === null, "chave inválida recusada");
  const d = preparePix({ key: "529.982.247-25", amountCents: 5000, recipientName: "Ana" });
  ok(d.summary.includes("R$") && !d.summary.includes("52998224725") && d.summary.includes("Ana"), "rascunho mascara a chave");
  ok(maskKey("email", "ana@exemplo.com") === "a***@exemplo.com", "máscara de e-mail");
  ok(await throws(() => preparePix({ key: "529.982.247-25", amountCents: 0 })), "Pix de valor zero recusado");
  ok(await throws(() => preparePix({ key: "529.982.247-25", amountCents: 10_000_001 })), "Pix acima do limite recusado");
  ok(await throws(() => preparePix({ key: "xx", amountCents: 100 })), "Pix com chave inválida recusado");
  const ex = executePix(d);
  ok(ex.ok === false && ex.status === "not_connected" && ex.message.includes("ainda não está conectada"), "executar Pix sem integração = não conectada, nada enviado");
  ok(containsBankingSecret("minha senha é 1234") && containsBankingSecret("cvv 123") && !containsBankingSecret("pague 50 reais ao João"), "detecta segredos bancários");

  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  let g = 0;
  const c = new DataClient(db, { userId: () => "u1", deviceId: () => "d", uuid: () => `f-${++g}` });
  const nov = (day: number) => new Date(Date.UTC(2026, 10, day, 12)).toISOString();
  await addTransaction(c, { kind: "income", amountCents: 500000, category: "salário", occurredAt: nov(5) });
  await addTransaction(c, { kind: "expense", amountCents: 120000, category: "moradia", occurredAt: nov(6) });
  await addTransaction(c, { kind: "expense", amountCents: 45000, category: "mercado", occurredAt: nov(10) });
  await addTransaction(c, { kind: "expense", amountCents: 20000, category: "mercado", occurredAt: nov(20) });
  await addTransaction(c, { kind: "expense", amountCents: 9999, category: "mercado", occurredAt: new Date(Date.UTC(2026, 11, 1, 0)).toISOString() });
  ok(await throws(() => addTransaction(c, { kind: "expense", amountCents: -5 })), "valor negativo recusado");
  await setBudget(c, "mercado", "2026-11", 60000);
  await setBudget(c, "mercado", "2026-11", 70000);
  const s = await monthSummary(c, "2026-11");
  ok(s.incomeCents === 500000 && s.expenseCents === 185000 && s.balanceCents === 315000, `totais do mês (${s.expenseCents})`);
  ok(s.byCategory[0].category === "moradia" && s.byCategory[1].expenseCents === 65000, "gastos por categoria, maior primeiro");
  ok(s.budgets.length === 1 && s.budgets[0].limitCents === 70000 && !s.budgets[0].over && s.budgets[0].remainingCents === 5000, "orçamento: upsert sem duplicar e saldo");
  await setBudget(c, "moradia", "2026-11", 100000);
  ok((await monthSummary(c, "2026-11")).budgets.find((b) => b.category === "moradia")?.over === true, "orçamento estourado detectado");
  ok((await monthSummary(c, "2026-12")).expenseCents === 9999, "mês seguinte separado");
  ok(await throws(() => monthSummary(c, "2026-13")), "mês inválido recusado");
  const other = new DataClient(db, { userId: () => "u2", deviceId: () => "d", uuid: () => `o-${++g}` });
  ok((await monthSummary(other, "2026-11")).expenseCents === 0, "finanças isoladas por usuário");

  await db.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
