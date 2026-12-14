/** Navegação entre áreas do app a partir de qualquer tela (ex.: cartão do chat que leva às Integrações). */
export type NavTarget = { tab: "inicio" | "chat" | "tarefas" | "agenda" | "mais"; section?: string };

let pendingSection: string | null = null;

export function navigateTo(target: NavTarget) {
  pendingSection = target.section ?? null;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<NavTarget>("jarvis:nav", { detail: target }));
}
/** Quem abre a seção lê (e consome) o pedido pendente. */
export function takePendingSection(): string | null {
  const s = pendingSection;
  pendingSection = null;
  return s;
}
export function onNavigate(fn: (t: NavTarget) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<NavTarget>).detail);
  window.addEventListener("jarvis:nav", h);
  return () => window.removeEventListener("jarvis:nav", h);
}
