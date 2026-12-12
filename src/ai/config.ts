/** Configuração da IA online com chave PRÓPRIA do usuário. A chave fica só neste aparelho (localStorage); nunca vai para o repositório. */
const KEY = "jarvis.ai.key";
const MODEL = "jarvis.ai.model";

export const AI_MODELS = [
  { id: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5 (mais barato e rápido)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (mais capaz)" },
] as const;
export const DEFAULT_AI_MODEL: string = AI_MODELS[0].id;

function get(k: string): string {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
}
function set(k: string, v: string) {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch { /* sem storage */ }
}

export const getAiKey = () => get(KEY).trim();
export const setAiKey = (v: string) => set(KEY, v.trim());
export const getAiModel = () => get(MODEL) || DEFAULT_AI_MODEL;
export const setAiModel = (v: string) => set(MODEL, v);
export const maskKey = (k: string) => (k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : k ? "••••" : "");
