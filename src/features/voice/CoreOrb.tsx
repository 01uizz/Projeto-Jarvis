import { CORE_STATE_LABEL } from "@/voice/types";
import type { CoreState } from "@/voice/types";

/** Núcleo esférico. `state` precisa vir do sistema de voz real (VoiceSession); a animação só reflete esse estado. */
export function CoreOrb({ state, onClick, label, size = 176 }: { state: CoreState; onClick?: () => void; label?: string; size?: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? CORE_STATE_LABEL[state]}
      className="core-orb focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      data-state={state}
      style={{ "--orb-size": `${size}px` } as React.CSSProperties}
    >
      <span className="core-orb__ring" aria-hidden />
      <span className="core-orb__core" aria-hidden />
    </button>
  );
}
