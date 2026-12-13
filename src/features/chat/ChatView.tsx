"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Badge, Button, ErrorState, Loading } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { useOrbOverride } from "@/features/voice/orbBus";
import { CORE_STATE_LABEL } from "@/voice/types";
import { PIX_RE, PixCard, isValidPixCode } from "./PixCard";
import { CoreOrb } from "@/features/voice/CoreOrb";
import { useVoice } from "@/hooks/useVoice";
import { speak, speechAvailable, stopSpeaking } from "@/services/voice";
import type { ActionStatus, ChatMessage } from "@/types";
import { useChat } from "./useChat";

const STATUS_LABEL: Record<ActionStatus, { text: string; tone: "success" | "danger" | "neutral" | "accent" }> = {
  success: { text: "Executado", tone: "success" },
  error: { text: "Erro", tone: "danger" },
  unavailable: { text: "Não conectado", tone: "neutral" },
  denied: { text: "Bloqueado", tone: "danger" },
  pending_confirmation: { text: "Aguardando confirmação", tone: "accent" },
  cancelled: { text: "Cancelado", tone: "neutral" },
};

const URL_RE = /(https?:\/\/[^\s<>"')]+)/g;
/** Transforma links em toques clicáveis (ex.: WhatsApp com a mensagem pronta). Só http(s). */
function linkify(text: string): React.ReactNode[] {
  return text.split(URL_RE).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="break-all text-accent underline underline-offset-2">
        {part.startsWith("https://wa.me/") ? "Abrir no WhatsApp" : part}
      </a>
    ) : (
      part
    ),
  );
}

/** Texto do assistente: links clicáveis e cobrança Pix válida em cartão (copiar + QR). */
function renderContent(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  text.split(PIX_RE).forEach((part, i) => {
    if (i % 2 === 1 && isValidPixCode(part)) out.push(<PixCard key={`pix${i}`} code={part} />);
    else out.push(<span key={`t${i}`}>{linkify(part)}</span>);
  });
  return out;
}

function Bubble({ message, onResolve, busy }: { message: ChatMessage; onResolve: (m: ChatMessage, approve: boolean) => void; busy: boolean }) {
  const mine = message.role === "user";
  const actions = message.metadata?.actions ?? [];
  const confirmation = message.metadata?.confirmation;
  if (mine) {
    return (
      <div className="anim-in flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed sm:max-w-[75%]">{message.content}</div>
      </div>
    );
  }
  return (
    <div className="anim-in flex items-start gap-3">
      <span className="mt-1 shrink-0" aria-hidden>
        <span className="pointer-events-none block">
          <CoreOrb state="idle" size={22} still />
        </span>
      </span>
      <div className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[15px] leading-7">
        {renderContent(message.content)}
        {actions.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {actions.map((a, i) => (
              <Badge key={i} tone={STATUS_LABEL[a.status].tone}>
                {a.tool} · {STATUS_LABEL[a.status].text}
              </Badge>
            ))}
          </div>
        ) : null}
        {confirmation?.status === "pending" ? (
          <div className="mt-3 flex max-w-xs gap-2">
            <Button variant="secondary" size="sm" className="flex-1" disabled={busy} onClick={() => onResolve(message, false)}>
              Cancelar
            </Button>
            <Button size="sm" className="flex-1" disabled={busy} onClick={() => onResolve(message, true)}>
              Confirmar
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const SUGGESTIONS = [
  "Me lembra amanhã às 8 de estudar",
  "Marque uma consulta no dia 15 às 14h",
  "Crie uma tarefa para comprar pão",
  "Guarde que meu objetivo é comprar um notebook",
];

/** Painel do agente (telas largas): estado atual e ações reais executadas nesta conversa. */
function AgentPanel({ messages, sending }: { messages: ChatMessage[]; sending: boolean }) {
  const actions = messages.flatMap((m) => (m.role === "assistant" ? m.metadata?.actions ?? [] : [])).slice(-8).reverse();
  const pending = messages.filter((m) => m.metadata?.confirmation?.status === "pending").length;
  const orb = useOrbOverride();
  return (
    <aside className="hidden w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border bg-background-2/50 p-4 xl:flex" aria-label="Painel do agente">
      <div>
        <h2 className="text-xs font-medium uppercase text-muted">Agente</h2>
        <p className="mt-2 flex items-center gap-2 text-sm">
          <span className={`h-2 w-2 rounded-full ${sending ? "bg-accent anim-pulse" : "bg-success"}`} aria-hidden />
          {orb && orb !== "thinking" ? CORE_STATE_LABEL[orb] : sending ? "Trabalhando…" : "Pronto"}
        </p>
        {pending > 0 ? <p className="mt-1 text-xs text-accent">{pending} aguardando confirmação</p> : null}
      </div>
      <div>
        <h2 className="text-xs font-medium uppercase text-muted">Atividade desta conversa</h2>
        {actions.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nenhuma ação executada ainda.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {actions.map((a, i) => (
              <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <Icon name="activity" size={14} className="shrink-0 text-muted" />
                  <span className="truncate">{a.tool}</span>
                </span>
                <Badge tone={STATUS_LABEL[a.status].tone}>{STATUS_LABEL[a.status].text}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

const VOICE_LABEL: Record<string, string> = {
  listening: "Ouvindo… fale agora",
  processing: "Processando…",
  speaking: "Respondendo…",
};

const SPEAK_KEY = "jarvis.speak_replies";

export function ChatView() {
  const { messages, loading, sending, error, send, resolveConfirmation, newConversation, reload } = useChat();
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const spokenUpTo = useRef<string | null>(null);
  const voice = useVoice((spoken) => {
    setText("");
    void send(spoken);
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  useEffect(() => {
    try {
      setAutoSpeak(window.localStorage.getItem(SPEAK_KEY) === "1");
    } catch {
      /* preferência de interface; sem armazenamento, fica desligado */
    }
    return () => stopSpeaking();
  }, []);

  // Resposta falada: só fala mensagens NOVAS do JARVIS (não o histórico carregado)
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (loading || !last) return;
    if (spokenUpTo.current === null) {
      spokenUpTo.current = last.id;
      return;
    }
    if (last.id === spokenUpTo.current) return;
    spokenUpTo.current = last.id;
    if (autoSpeak && last.role === "assistant") speak(last.content, { onStart: () => setSpeaking(true), onEnd: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }, [messages, loading, autoSpeak]);

  const toggleSpeak = () => {
    const next = !autoSpeak;
    setAutoSpeak(next);
    if (!next) {
      stopSpeaking();
      setSpeaking(false);
    }
    try {
      window.localStorage.setItem(SPEAK_KEY, next ? "1" : "0");
    } catch {
      /* ignorado */
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = text;
    setText("");
    void send(value);
  };

  const listening = voice.state === "listening";
  const voiceUnavailable = voice.state === "unsupported";
  const voiceProblem = voice.state === "error" || voice.state === "denied" || voiceUnavailable;
  const voiceNote = voiceProblem ? (voice.state === "denied" ? `Sem permissão. ${voice.detail ?? ""}` : voiceUnavailable ? `Indisponível. ${voice.detail ?? ""}` : `Erro. ${voice.detail ?? ""}`) : speaking ? VOICE_LABEL.speaking : VOICE_LABEL[voice.state] ?? null;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
          <h1 className="text-[15px]">Conversa</h1>
          <div className="flex items-center gap-1">
            {speechAvailable() ? (
              <Button variant="ghost" size="sm" onClick={toggleSpeak} aria-pressed={autoSpeak} aria-label="Resposta falada" title="Resposta falada">
                <Icon name={autoSpeak ? "volume" : "volume-off"} size={18} />
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => void newConversation()}>
              <Icon name="plus" size={16} />
              Nova conversa
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
            {loading ? (
              <div className="flex justify-center py-10">
                <Loading label="Carregando conversa" />
              </div>
            ) : error && messages.length === 0 ? (
              <ErrorState message={error} onRetry={reload} />
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center px-2 pb-4 pt-10 text-center">
                <CoreOrb state="idle" size={84} />
                <h2 className="mt-6 text-2xl">Como posso ajudar?</h2>
                <p className="mt-2 text-sm text-muted">Toque em uma sugestão ou escreva abaixo.</p>
                <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={sending}
                      onClick={() => void send(q)}
                      className="rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm text-text transition hover:border-accent/50 hover:bg-surface-2 disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => <Bubble key={m.id} message={m} onResolve={resolveConfirmation} busy={sending} />)
            )}
            {sending ? (
              <div className="flex items-center gap-3" aria-live="polite">
                <CoreOrb state="thinking" size={22} />
                <span className="text-sm text-muted">Pensando…</span>
              </div>
            ) : null}
            {error && messages.length > 0 ? <p className="text-center text-sm text-danger">{error}</p> : null}
            <div ref={endRef} />
          </div>
        </div>

        <div className="shrink-0 px-4 pb-4 pt-2">
          <div className="mx-auto w-full max-w-3xl">
            {voiceNote ? (
              <p className={`px-2 pb-1.5 text-xs ${voiceProblem ? "text-danger" : "text-accent"}`} role="status">
                {voice.interim ? `“${voice.interim}”` : voiceNote}
              </p>
            ) : null}
            <form onSubmit={submit} className="composer flex items-center gap-1 rounded-[28px] border border-border bg-surface py-1.5 pl-1.5 pr-1.5">
              <button
                type="button"
                onClick={voice.toggle}
                disabled={sending || loading}
                title={voiceUnavailable ? voice.detail ?? "Voz indisponível" : listening ? "Parar" : "Falar"}
                aria-label={listening ? "Parar gravação" : "Falar com o JARVIS"}
                aria-pressed={listening}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 ${
                  listening ? "bg-accent text-accent-contrast anim-pulse" : voiceUnavailable ? "text-muted opacity-60" : "text-muted hover:bg-surface-2 hover:text-text"
                }`}
              >
                <Icon name="mic" size={20} />
              </button>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Fale com o JARVIS…"
                aria-label="Mensagem"
                className="min-h-10 min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-muted"
                disabled={loading}
              />
              <button
                type="submit"
                disabled={!text.trim() || sending || loading}
                aria-label="Enviar"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast transition hover:opacity-90 disabled:bg-surface-2 disabled:text-muted"
              >
                <Icon name="send" size={20} />
              </button>
            </form>
          </div>
        </div>
      </div>
      <AgentPanel messages={messages} sending={sending} />
    </div>
  );
}
