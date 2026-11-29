import { DEFAULT_VOICE_SETTINGS } from "./types";
import type { VoiceSettings } from "./types";

/**
 * Preferências de voz deste aparelho (interface). Não guardam áudio nem transcrições.
 * Sem armazenamento disponível, valem os padrões.
 */
const KEY = "jarvis.voice_settings";

export function clampSettings(s: Partial<VoiceSettings>): VoiceSettings {
  const d = DEFAULT_VOICE_SETTINGS;
  const num = (v: unknown, min: number, max: number, fb: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb);
  const wake = typeof s.wakeWord === "string" ? s.wakeWord.trim().toLowerCase().slice(0, 24) : "";
  return {
    wakeWord: /^[a-zà-ú0-9 ]{2,24}$/i.test(wake) ? wake : d.wakeWord,
    requireWake: s.requireWake === true,
    speakReplies: s.speakReplies !== false,
    rate: num(s.rate, 0.6, 1.6, d.rate),
    volume: num(s.volume, 0, 1, d.volume),
    voiceUri: typeof s.voiceUri === "string" && s.voiceUri ? s.voiceUri : null,
    silenceLimit: Math.round(num(s.silenceLimit, 1, 5, d.silenceLimit)),
    language: "pt-BR",
  };
}

export function loadVoiceSettings(): VoiceSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    return clampSettings(raw ? (JSON.parse(raw) as Partial<VoiceSettings>) : {});
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(s: VoiceSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(clampSettings(s)));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}
