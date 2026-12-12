"use client";

import { useEffect, useState } from "react";
import { CoreOrb } from "@/features/voice/CoreOrb";
import { CORE_STATE_LABEL } from "@/voice/types";
import type { CoreState } from "@/voice/types";

const DEMO: CoreState[] = ["idle", "listening", "thinking", "executing", "storing", "speaking"];

/** Prévia do núcleo do JARVIS. É uma demonstração (os estados trocam sozinhos); no app, cada estado reflete o que o assistente está fazendo de verdade. */
export function OrbShowcase({ size = 168, compact = false }: { size?: number; compact?: boolean }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto || (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)) return;
    const t = setInterval(() => setI((v) => (v + 1) % DEMO.length), 3400);
    return () => clearInterval(t);
  }, [auto]);
  const state = DEMO[i];
  return (
    <div className="flex flex-col items-center gap-4" aria-label="Prévia dos estados do núcleo do JARVIS">
      <div className="grid place-items-center" style={{ width: size * 1.7, height: size * 1.7 }}>
        <CoreOrb state={state} size={size} label={`Núcleo do JARVIS: ${CORE_STATE_LABEL[state]}`} />
      </div>
      <p className="text-sm font-medium text-accent" aria-live="polite">{CORE_STATE_LABEL[state]}</p>
      {compact ? null : (
        <div className="flex max-w-xs flex-wrap justify-center gap-1.5">
          {DEMO.map((s, k) => (
            <button
              key={s}
              type="button"
              onClick={() => { setAuto(false); setI(k); }}
              className={`min-h-8 rounded-full border px-3 text-xs transition ${k === i ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-text"}`}
            >
              {CORE_STATE_LABEL[s]}
            </button>
          ))}
        </div>
      )}
      <p className="text-center text-[11px] text-muted">Prévia ilustrativa dos estados do núcleo.</p>
    </div>
  );
}
