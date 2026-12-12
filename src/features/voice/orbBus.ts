import { useSyncExternalStore } from "react";
import type { CoreState } from "@/voice/types";

/** Estado do núcleo compartilhado pelo app (chat, voz). Quem faz o trabalho publica; os núcleos na tela só leem. */
let current: CoreState | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function setOrbState(s: CoreState | null) {
  if (timer) clearTimeout(timer);
  timer = null;
  current = s;
  emit();
}
/** Mostra um estado por um instante (ex.: "armazenando" depois de guardar uma memória) e volta ao normal. */
export function flashOrbState(s: CoreState, ms = 2600) {
  setOrbState(s);
  timer = setTimeout(() => setOrbState(null), ms);
}
export function clearOrbIf(s: CoreState) {
  if (current === s) setOrbState(null);
}
export function useOrbOverride(): CoreState | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => void subs.delete(cb); }, () => current, () => null);
}
