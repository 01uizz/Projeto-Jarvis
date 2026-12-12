/** Estados reais do núcleo. Cada um só é usado quando o sistema de fato está naquele estado. */
export type CoreState = "idle" | "listening" | "processing" | "thinking" | "confirming" | "executing" | "storing" | "speaking" | "offline" | "error";

export const CORE_STATE_LABEL: Record<CoreState, string> = {
  idle: "Aguardando",
  listening: "Ouvindo",
  processing: "Interpretando a fala",
  thinking: "Processando",
  confirming: "Aguardando confirmação",
  executing: "Executando",
  storing: "Armazenando na memória",
  speaking: "Respondendo",
  offline: "Sem conexão",
  error: "Erro",
};

/** Falha de STT/TTS com código estável (a interface decide o que mostrar). */
export type VoiceErrorCode = "no_speech" | "permission_denied" | "unavailable" | "failed";
export class VoiceError extends Error {
  constructor(
    public code: VoiceErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Reconhecimento de fala (STT). Trocar de provedor = implementar esta porta. Uma chamada = uma frase. */
export interface SttPort {
  readonly id: string;
  available(): Promise<boolean>;
  /** Ouve UMA frase e devolve o texto. Lança VoiceError. O microfone só fica ativo durante a chamada. */
  listen(language: string): Promise<string>;
  /** Interrompe a escuta em andamento (a promessa de listen é rejeitada ou resolvida). */
  stop(): Promise<void>;
}

export interface SpeakOptions {
  language: string;
  rate: number;
  volume: number;
  voiceUri?: string | null;
}

/** Síntese de fala (TTS). */
export interface TtsPort {
  readonly id: string;
  available(): boolean;
  /** Fala o texto e resolve quando termina (ou é cancelado). Lança VoiceError se falhar. */
  speak(text: string, opts: SpeakOptions): Promise<void>;
  cancel(): void;
  voices(): Array<{ uri: string; name: string; lang: string }>;
}

/** O que a sessão precisa do Core (mesmo Action Engine do chat). */
export interface CoreReply {
  text: string;
  confirmation: { id: string; summary: string; financial?: boolean } | null;
  keepPending?: boolean;
}
export interface CorePort {
  message(text: string): Promise<CoreReply>;
  resolve(confirmationId: string, approve: boolean, channel: "voice" | "button"): Promise<CoreReply>;
  /** Há conexão? Se false, só comandos locais de voz funcionam. */
  online(): boolean;
}

export interface VoiceSettings {
  wakeWord: string;
  /** Exige a palavra de ativação em cada frase (modo "aguardando Jarvis"). Só vale com a tela de voz aberta. */
  requireWake: boolean;
  speakReplies: boolean;
  rate: number;
  volume: number;
  voiceUri: string | null;
  /** Frases sem fala seguidas antes de encerrar a conversa. */
  silenceLimit: number;
  language: string;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  wakeWord: "jarvis",
  requireWake: false,
  speakReplies: true,
  rate: 1,
  volume: 1,
  voiceUri: null,
  silenceLimit: 2,
  language: "pt-BR",
};
