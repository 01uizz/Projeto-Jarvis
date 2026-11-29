"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, Select, Switch } from "@/components/ui";
import { CORE_STATE_LABEL } from "@/voice/types";
import { useVoiceSession } from "@/voice/useVoiceSession";
import { CoreOrb } from "./CoreOrb";

/** Tela de conversa por voz. O microfone só está ativo quando o estado é "Ouvindo", e o selo de microfone reflete isso. */
export function VoiceMode({ onClose }: { onClose: () => void }) {
  const v = useVoiceSession();
  const [showSettings, setShowSettings] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const state = v.snap?.state ?? "idle";
  const running = v.snap?.running ?? false;
  const lines = v.snap?.lines ?? [];
  const pending = v.snap?.pending ?? null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines.length]);

  const close = () => {
    v.end();
    onClose();
  };

  const s = v.settings;
  const hint = !running
    ? state === "error" || state === "offline"
      ? "Toque no núcleo para tentar de novo."
      : s.requireWake
        ? `Toque no núcleo e diga "${s.wakeWord}" antes de cada pedido.`
        : "Toque no núcleo para começar a falar."
    : s.requireWake && state === "listening"
      ? `Aguardando "${s.wakeWord}"…`
      : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-modal="true" aria-label="Conversa por voz">
      <header className="flex items-center justify-between px-4 py-3">
        <Button variant="ghost" size="sm" onClick={close}>
          Fechar
        </Button>
        <div className="flex items-center gap-2">
          {state === "listening" ? <Badge tone="danger">● Microfone ativo</Badge> : <Badge>Microfone desligado</Badge>}
          <Button variant="ghost" size="sm" onClick={() => setShowSettings((x) => !x)} aria-expanded={showSettings}>
            Ajustes
          </Button>
        </div>
      </header>

      <div className="flex flex-col items-center gap-3 px-4 pt-4">
        <CoreOrb state={state} onClick={() => (running ? v.end() : v.start())} label={running ? "Encerrar conversa" : "Começar a falar"} />
        <p className="text-sm tracking-widest text-accent" role="status" aria-live="polite">
          {CORE_STATE_LABEL[state].toUpperCase()}
        </p>
        {hint ? <p className="text-center text-sm text-muted">{hint}</p> : null}
        {v.snap?.error ? <p className="text-center text-sm text-danger">{v.snap.error}</p> : null}
        {state === "speaking" ? (
          <Button size="sm" variant="secondary" onClick={v.interrupt}>
            Interromper resposta
          </Button>
        ) : null}
      </div>

      {showSettings ? (
        <div className="mx-4 mt-3 space-y-3 rounded-2xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">Respostas faladas</span>
            <Switch checked={s.speakReplies} onChange={(x) => v.setSettings({ ...s, speakReplies: x })} label="Respostas faladas" disabled={!v.ttsAvailable} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">Exigir &quot;{s.wakeWord}&quot; em cada pedido</span>
            <Switch checked={s.requireWake} onChange={(x) => v.setSettings({ ...s, requireWake: x })} label="Exigir palavra de ativação" />
          </div>
          <label className="block space-y-1 text-sm">
            <span className="text-xs text-muted">Palavra de ativação (só vale com esta tela aberta)</span>
            <input
              className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2"
              defaultValue={s.wakeWord}
              maxLength={24}
              onBlur={(e) => v.setSettings({ ...s, wakeWord: e.target.value })}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-xs text-muted">Velocidade da fala: {s.rate.toFixed(2)}x</span>
            <input type="range" min={0.6} max={1.6} step={0.05} value={s.rate} onChange={(e) => v.setSettings({ ...s, rate: Number(e.target.value) })} className="w-full" />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-xs text-muted">Volume: {Math.round(s.volume * 100)}%</span>
            <input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => v.setSettings({ ...s, volume: Number(e.target.value) })} className="w-full" />
          </label>
          <Select label="Encerrar após frases sem fala" value={s.silenceLimit} onChange={(e) => v.setSettings({ ...s, silenceLimit: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
          {v.voices().length > 0 ? (
            <Select label="Voz" value={s.voiceUri ?? ""} onChange={(e) => v.setSettings({ ...s, voiceUri: e.target.value || null })}>
              <option value="">Padrão do aparelho</option>
              {v.voices().map((x) => (
                <option key={x.uri} value={x.uri}>
                  {x.name} ({x.lang})
                </option>
              ))}
            </Select>
          ) : null}
          <p className="text-xs text-muted">O JARVIS não grava nem guarda áudio. Só o texto reconhecido vai para a conversa. No navegador e no Android, o reconhecimento de voz costuma ser feito pelo serviço de voz do sistema (Google), que pode usar a internet.</p>
        </div>
      ) : null}

      {pending ? (
        <div className="mx-4 mt-3 space-y-2 rounded-2xl border border-accent bg-accent-soft p-4">
          <p className="text-sm font-medium">Aguardando confirmação</p>
          <p className="text-sm">{pending.summary}</p>
          {pending.financial ? <p className="text-xs text-muted">Operação financeira: só esta confirmação na tela vale.</p> : <p className="text-xs text-muted">Você também pode dizer &quot;sim, confirmar&quot; ou &quot;cancelar&quot;.</p>}
          <div className="flex gap-2">
            <Button size="sm" onClick={() => v.confirmByButton(true)}>
              Confirmar
            </Button>
            <Button size="sm" variant="secondary" onClick={() => v.confirmByButton(false)}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-6">
        {lines.map((l, i) => (
          <p key={i} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${l.role === "user" ? "ml-auto bg-accent text-accent-contrast" : l.role === "system" ? "bg-surface-2 text-muted" : "bg-surface"}`}>
            {l.text}
          </p>
        ))}
        <div ref={endRef} />
      </div>
    </div>
  );
}
