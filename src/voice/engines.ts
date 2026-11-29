import { BridgeError, getBridge } from "@/android/bridge";
import { getPlatform } from "@/android/platform";
import { VoiceError } from "./types";
import type { SpeakOptions, SttPort, TtsPort } from "./types";

/* ------------------------------ STT ------------------------------ */

/** Android: reconhecimento pelo plugin nativo (via ponte). */
export class BridgeStt implements SttPort {
  readonly id = "android-native";
  async available() {
    return (await getBridge()).speech.available();
  }
  async listen(language: string): Promise<string> {
    try {
      return await (await getBridge()).speech.listen(language);
    } catch (e) {
      if (e instanceof BridgeError) {
        const code = e.code === "permission_denied" ? "permission_denied" : e.code === "no_speech" ? "no_speech" : e.code === "unavailable" ? "unavailable" : "failed";
        throw new VoiceError(code, e.message);
      }
      throw new VoiceError("failed", e instanceof Error ? e.message : "O reconhecimento de voz falhou.");
    }
  }
  async stop() {
    await (await getBridge()).speech.stop();
  }
}

interface WebRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function webRecognitionCtor(): (new () => WebRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => WebRecognition; webkitSpeechRecognition?: new () => WebRecognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Navegador: Web Speech API. Em geral o áudio é processado pelo serviço do fabricante do navegador (ex.: Google no Chrome). */
export class WebStt implements SttPort {
  readonly id = "web-speech";
  private current: WebRecognition | null = null;
  async available() {
    return webRecognitionCtor() !== null;
  }
  listen(language: string): Promise<string> {
    const Ctor = webRecognitionCtor();
    if (!Ctor) return Promise.reject(new VoiceError("unavailable", "Este navegador não tem reconhecimento de voz."));
    return new Promise((resolve, reject) => {
      const rec = new Ctor();
      this.current = rec;
      rec.lang = language;
      rec.continuous = false;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        this.current = null;
        fn();
      };
      rec.onresult = (e) => {
        const text = (e.results[0]?.[0]?.transcript ?? "").trim();
        finish(() => (text ? resolve(text) : reject(new VoiceError("no_speech", "Não ouvi nada."))));
      };
      rec.onerror = (e) =>
        finish(() => {
          if (e.error === "no-speech" || e.error === "aborted") reject(new VoiceError("no_speech", "Não ouvi nada."));
          else if (e.error === "not-allowed" || e.error === "service-not-allowed") reject(new VoiceError("permission_denied", "Sem permissão do microfone."));
          else reject(new VoiceError("failed", "O reconhecimento de voz falhou."));
        });
      rec.onend = () => finish(() => reject(new VoiceError("no_speech", "Não ouvi nada.")));
      try {
        rec.start();
      } catch {
        finish(() => reject(new VoiceError("failed", "Não foi possível abrir o microfone.")));
      }
    });
  }
  async stop() {
    this.current?.abort();
  }
}

/** Escolhe o provedor de STT da plataforma. Para trocar o provedor, implemente SttPort e devolva-o aqui. */
export function createStt(): SttPort {
  return getPlatform() === "android" ? new BridgeStt() : new WebStt();
}

/* ------------------------------ TTS ------------------------------ */

/** Síntese do navegador/WebView (no Android usa o mecanismo de TTS instalado no aparelho). */
export class WebTts implements TtsPort {
  readonly id = "web-speech-synthesis";
  available() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }
  voices() {
    if (!this.available()) return [];
    return window.speechSynthesis
      .getVoices()
      .filter((v) => v.lang.toLowerCase().startsWith("pt"))
      .map((v) => ({ uri: v.voiceURI, name: v.name, lang: v.lang }));
  }
  speak(text: string, opts: SpeakOptions): Promise<void> {
    if (!this.available()) return Promise.reject(new VoiceError("unavailable", "Síntese de voz indisponível."));
    return new Promise((resolve, reject) => {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = opts.language;
      u.rate = opts.rate;
      u.volume = opts.volume;
      if (opts.voiceUri) {
        const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === opts.voiceUri);
        if (v) u.voice = v;
      }
      u.onend = () => resolve();
      u.onerror = (e) => (e.error === "canceled" || e.error === "interrupted" ? resolve() : reject(new VoiceError("failed", "A síntese de voz falhou.")));
      window.speechSynthesis.speak(u);
    });
  }
  cancel() {
    if (this.available()) window.speechSynthesis.cancel();
  }
}

export function createTts(): TtsPort {
  return new WebTts();
}
