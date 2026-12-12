import { CORE_STATE_LABEL } from "@/voice/types";
import type { CoreState } from "@/voice/types";

/** Núcleo esférico animado. `state` vem do sistema real (voz, chat, Action Engine); a animação só reflete esse estado. */
export function CoreOrb({ state, onClick, label, size = 176, still = false }: { state: CoreState; onClick?: () => void; label?: string; size?: number; /** sem animação (ex.: avatar em lista de mensagens) */ still?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? CORE_STATE_LABEL[state]}
      className={`core-orb${still ? " core-orb--still" : ""} focus:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
      data-state={state}
      style={{ "--orb-size": `${size}px` } as React.CSSProperties}
    >
      <span className="core-orb__halo" aria-hidden />
      <span className="core-orb__ring" aria-hidden />
      <span className="core-orb__ring core-orb__ring--2" aria-hidden />
      <span className="core-orb__orbit" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span className="core-orb__body" aria-hidden>
        <span className="core-orb__core">
          <span className="core-orb__sheen" />
        </span>
      </span>
    </button>
  );
}
