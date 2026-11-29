import type { CapabilityKey } from "@/lib/schema";
import { getBridge } from "./bridge";
import type { PermissionState } from "./bridge";

export interface DetectedCapability {
  capability: CapabilityKey;
  available: boolean;
  permission_granted: boolean;
  metadata: Record<string, unknown>;
}

const NOT_IMPLEMENTED = "Ainda não implementado nesta versão do aplicativo.";
const ANDROID_ONLY = "Disponível apenas no aplicativo Android.";

/**
 * Detecta o que o aparelho REALMENTE consegue fazer agora, pela ponte da plataforma. No navegador a ponte web
 * responde "indisponível", então nada é marcado como disponível sem verificação. O que não existe ou não foi
 * implementado fica available=false com o motivo em metadata.reason.
 */
export async function detectCapabilities(): Promise<DetectedCapability[]> {
  const bridge = await getBridge();
  const native = bridge.platform === "android";
  const out: DetectedCapability[] = [];
  const add = (capability: CapabilityKey, available: boolean, permission_granted: boolean, metadata: Record<string, unknown> = {}) =>
    out.push({ capability, available, permission_granted: available && permission_granted, metadata });

  add("android_device", native, native, native ? {} : { reason: "Não está rodando no aplicativo Android." });

  if (native) {
    const stt = await bridge.speech.available();
    const mic: PermissionState = await bridge.speech.permission();
    add("microphone", stt, mic === "granted", stt ? { permission: mic } : { reason: "Reconhecimento de voz indisponível neste aparelho." });
    add("speech_recognition", stt, mic === "granted", stt ? { engine: "android" } : { reason: "Serviço de reconhecimento de voz não encontrado." });
    const notif = await bridge.notifications.permission();
    add("notifications", true, notif === "granted", { permission: notif, kind: "local" });
    const loc = await bridge.location.permission();
    add("location", true, loc === "granted", { permission: loc });
    add("app_launch", true, true, { note: "Não exige permissão do Android; apps precisam estar instalados." });
  } else {
    for (const key of ["microphone", "speech_recognition", "notifications", "location", "app_launch"] as const) add(key, false, false, { reason: ANDROID_ONLY });
  }

  const tts = typeof window !== "undefined" && "speechSynthesis" in window;
  add("text_to_speech", tts, true, tts ? { engine: "webview" } : { reason: "Síntese de voz indisponível." });

  add("files", false, false, { reason: NOT_IMPLEMENTED });
  add("contacts", false, false, { reason: NOT_IMPLEMENTED });
  add("calendar", false, false, { reason: NOT_IMPLEMENTED });
  add("background_tasks", false, false, { reason: "O Android restringe execução em segundo plano; o JARVIS só recebe comandos com o app aberto." });
  return out;
}

export type RequestableCapability = "microphone" | "notifications" | "location";

/** Pede a permissão real ao Android. Retorna true somente se o usuário concedeu (sempre false no navegador). */
export async function requestCapabilityPermission(cap: RequestableCapability): Promise<boolean> {
  const bridge = await getBridge();
  if (bridge.platform !== "android") return false;
  const state = cap === "microphone" ? await bridge.speech.requestPermission() : cap === "notifications" ? await bridge.notifications.requestPermission() : await bridge.location.requestPermission();
  return state === "granted";
}
