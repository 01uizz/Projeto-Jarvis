const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export { norm as normalizeSpeech };

/** Remove a palavra de ativação no início ("Jarvis, ..."). Retorna null se ela não estiver presente. */
export function stripWakeWord(text: string, wake: string): { heard: boolean; rest: string } {
  const w = norm(wake);
  const t = text.trim();
  const n = norm(t);
  if (n === w) return { heard: true, rest: "" };
  if (n.startsWith(w + " ")) {
    const re = new RegExp(`^\\s*${wake.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[\\s,.:;!?-]*`, "i");
    const rest = t.replace(re, "").trim();
    return { heard: true, rest: rest || t.split(/\s+/).slice(1).join(" ") };
  }
  return { heard: false, rest: t };
}

function cleanForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\p{Extended_Pictographic}️]/gu, "")
    .replace(/^\s*[•\-*]\s*/gm, "")
    .replace(/[*_`#>~]+/g, "")
    .replace(/Responda "sim" ou use os botões abaixo\.?/gi, "Diga sim ou cancelar.")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s*\.\s*\./g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Transforma a resposta escrita numa fala curta: sem emojis, símbolos de lista nem URLs; só as primeiras frases.
 * Respostas longas não são lidas inteiras (a tela mostra o texto completo).
 */
export function toSpeech(text: string, maxChars = 280): string {
  let t = cleanForSpeech(text);
  if (t.length <= maxChars) return t;
  const cut = t.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  t = lastStop > 60 ? cut.slice(0, lastStop + 1) : cut.replace(/\s+\S*$/, "") + "…";
  return t;
}

export type VoiceCommand =
  | { kind: "stop" }
  | { kind: "repeat" }
  | { kind: "slower" }
  | { kind: "faster" }
  | { kind: "cancel" }
  | { kind: "end" }
  | { kind: "none" };

/**
 * Comandos de controle da conversa, tratados localmente (funcionam até sem internet).
 * Só frases curtas e inequívocas: "Pare, Jarvis", "Repita", "Fale mais devagar", "Cancelar essa operação", "Encerrar".
 */
export function parseVoiceCommand(text: string, wake = "jarvis"): VoiceCommand {
  let t = norm(text);
  const w = norm(wake);
  t = t.replace(new RegExp(`^${w}\\s+`), "").replace(new RegExp(`\\s+${w}$`), "").trim();
  if (t.split(" ").length > 6) return { kind: "none" };
  if (/^(pare|para|chega|silencio|fique quieto)$/.test(t)) return { kind: "stop" };
  if (/^(repita|repete|repita isso|fala de novo|pode repetir|como assim)$/.test(t)) return { kind: "repeat" };
  if (/^(fale|fala) (mais )?(devagar|lento)$/.test(t) || t === "mais devagar") return { kind: "slower" };
  if (/^(fale|fala) (mais )?(rapido|depressa)$/.test(t) || t === "mais rapido") return { kind: "faster" };
  if (/^(cancelar|cancela|cancele) (essa |esta |a )?(operacao|acao)$/.test(t) || t === "cancelar") return { kind: "cancel" };
  if (/^(encerrar|encerre|tchau|ate logo|fim da conversa|pode encerrar|encerrar conversa)$/.test(t)) return { kind: "end" };
  return { kind: "none" };
}

/** Divide a resposta em trechos falados (até `maxChars`, cortando em fim de frase). Permite "Continue" ler o resto. */
export function speechChunks(text: string, maxChars = 280): string[] {
  let rest = cleanForSpeech(text);
  const out: string[] = [];
  while (rest.length > maxChars) {
    const cut = rest.slice(0, maxChars);
    const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    const at = stop > 60 ? stop + 1 : cut.lastIndexOf(" ") > 60 ? cut.lastIndexOf(" ") : maxChars;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}
