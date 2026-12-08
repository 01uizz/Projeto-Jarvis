import { normalizeSpeech } from "./text";

/**
 * Contexto da conversa por voz: entende continuações ("E amanhã?"), correções ("Não, quis dizer amanhã")
 * e "Continue". É lógica pura: não executa nada; só decide o que a sessão deve fazer com a fala.
 * Nunca duplica uma ação já executada: correção de algo já feito vira orientação, não nova ação.
 */
export type ContextDecision =
  | { kind: "send"; text: string }
  | { kind: "correction"; text: string; cancelPending: boolean }
  | { kind: "continue" }
  | { kind: "say"; text: string };

export interface SentRecord {
  text: string;
  /** A ação foi executada de verdade (não só planejada nem aguardando confirmação). */
  executed: boolean;
}

// \b não funciona com letras acentuadas em JS; usamos limites por classe Unicode.
const B = "(?<![\\p{L}\\d])";
const E = "(?![\\p{L}\\d])";
const DATE_RE = new RegExp(`${B}(depois de amanh[ãa]|amanh[ãa]|hoje|(?:segunda|ter[çc]a|quarta|quinta|sexta)(?:-feira)?|s[áa]bado|domingo|dia \\d{1,2}(?:/\\d{1,2})?)${E}`, "iu");
const TIME_RE = new RegExp(`${B}(?:[àa]s?\\s+)?(?:\\d{1,2}(?::\\d{2})?\\s*h(?:oras?)?(?:\\s*\\d{2})?|\\d{1,2}:\\d{2})(?:\\s+da\\s+(?:manh[ãa]|tarde|noite))?${E}`, "iu");
const QUERY_RE = /^(o que|que |quais|quantas?|quando|tenho|tem |mostre|mostra|liste|lista|veja|ver |me (diga|mostre|fale)|como est[áa])/iu;
const CORRECTION_RE = /^(?:n[ãa]o[,.\s]+)?(?:(?:eu\s+)?(?:quis|quero)\s+(?:dizer|falar)|na verdade|corrigindo|quer dizer|melhor)[,:\s]+(.+)$/i;
const FOLLOWUP_RE = /^e\s+(.+?)\??$/i;
const CONTINUE_RE = /^(continue|continua|pode continuar|prossiga|segue|continuar)$/;

const isDateOrTime = (frag: string) => DATE_RE.test(frag) || TIME_RE.test(frag);

/** Troca (ou acrescenta) data e hora do comando anterior pelas do fragmento novo. */
export function applyTemporalFragment(base: string, frag: string): string {
  let out = base;
  const d = frag.match(DATE_RE);
  const t = frag.match(TIME_RE);
  if (d) out = DATE_RE.test(out) ? out.replace(DATE_RE, d[0]) : `${out.trim()} ${d[0]}`;
  if (t) {
    const time = /^[àa]s?\s/i.test(t[0]) ? t[0] : `às ${t[0]}`;
    out = TIME_RE.test(out) ? out.replace(TIME_RE, time) : `${out.trim()} ${time}`;
  }
  return out.replace(/\s+/g, " ").trim();
}

export class ConversationContext {
  private last: SentRecord | null = null;
  private remainder: string[] = [];

  /** Guarda o que a sessão enviou ao Core e o que aconteceu. */
  recordSent(rec: SentRecord): void {
    this.last = rec;
  }
  markExecuted(): void {
    if (this.last) this.last = { ...this.last, executed: true };
  }
  setRemainder(chunks: string[]): void {
    this.remainder = chunks;
  }
  nextChunk(): string | null {
    return this.remainder.shift() ?? null;
  }
  get hasRemainder(): boolean {
    return this.remainder.length > 0;
  }
  reset(): void {
    this.last = null;
    this.remainder = [];
  }

  resolve(utterance: string, state: { hasPending: boolean }): ContextDecision {
    const raw = utterance.trim().replace(/[.!]+$/, "");
    const n = normalizeSpeech(raw);

    if (CONTINUE_RE.test(n)) {
      return this.hasRemainder ? { kind: "continue" } : { kind: "say", text: "Não há nada para continuar. Pode falar o próximo comando." };
    }

    const corr = raw.match(CORRECTION_RE);
    if (corr && this.last) {
      const frag = corr[1].trim();
      if (this.last.executed && !QUERY_RE.test(this.last.text)) {
        return { kind: "say", text: "Isso já foi feito, e não quero duplicar. Peça para alterar, por exemplo: altere a tarefa para amanhã." };
      }
      if (isDateOrTime(frag)) return { kind: "correction", text: applyTemporalFragment(this.last.text, frag), cancelPending: state.hasPending };
      if (frag.split(/\s+/).length >= 3) return { kind: "correction", text: frag, cancelPending: state.hasPending };
      return { kind: "say", text: "Não entendi a correção. Diga o comando completo de novo." };
    }

    const fu = raw.match(FOLLOWUP_RE);
    if (fu && this.last && isDateOrTime(fu[1]) && QUERY_RE.test(this.last.text) && !state.hasPending) {
      return { kind: "send", text: applyTemporalFragment(this.last.text, fu[1]) };
    }
    return { kind: "send", text: raw };
  }
}
