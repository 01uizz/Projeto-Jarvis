import { AppLauncher } from "@capacitor/app-launcher";
import { App } from "@capacitor/app";
import { Device } from "@capacitor/device";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Preferences } from "@capacitor/preferences";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { BridgeError } from "./types";
import type { NativeBridge, PermissionState } from "./types";

/**
 * Implementação Android (plugins Capacitor). Este módulo só é carregado em runtime dentro do APK
 * (ver bridge/index.ts): o bundle do navegador não o executa. Nada aqui devolve sucesso sem o Android confirmar.
 */
function perm(state: string | undefined): PermissionState {
  if (state === "granted") return "granted";
  if (state === "denied") return "denied";
  return "prompt";
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error("[JARVIS] ponte Android", e);
    return fallback;
  }
}

export const nativeBridge: NativeBridge = {
  platform: "android",

  async getAppInfo() {
    const info = await App.getInfo();
    return { versionName: info.version, versionCode: Number(info.build) || 0 };
  },

  async getDeviceInfo() {
    const info = await Device.getInfo();
    return { manufacturer: info.manufacturer ?? null, model: info.model ?? null, osVersion: info.osVersion ?? null };
  },

  storage: {
    get: async (key) => (await Preferences.get({ key })).value ?? null,
    set: async (key, value) => {
      await Preferences.set({ key, value });
    },
  },

  speech: {
    available: () => safe(async () => (await SpeechRecognition.available()).available, false),
    permission: () => safe(async () => perm((await SpeechRecognition.checkPermissions()).speechRecognition), "denied" as PermissionState),
    requestPermission: () => safe(async () => perm((await SpeechRecognition.requestPermissions()).speechRecognition), "denied" as PermissionState),
    async listen(language) {
      if (!(await SpeechRecognition.available().catch(() => ({ available: false }))).available) {
        throw new BridgeError("unavailable", "Este aparelho não tem um serviço de reconhecimento de voz disponível.");
      }
      let state = perm((await SpeechRecognition.checkPermissions()).speechRecognition);
      if (state !== "granted") state = perm((await SpeechRecognition.requestPermissions()).speechRecognition);
      if (state !== "granted") throw new BridgeError("permission_denied", "Sem permissão do microfone.");
      try {
        const res = await SpeechRecognition.start({ language, maxResults: 1, prompt: "Fale com o JARVIS", partialResults: false, popup: false });
        const text = (res.matches?.[0] ?? "").trim();
        if (!text) throw new BridgeError("no_speech", "Não ouvi nada.");
        return text;
      } catch (e) {
        if (e instanceof BridgeError) throw e;
        const msg = e instanceof Error ? e.message.toLowerCase() : "";
        if (msg.includes("permission")) throw new BridgeError("permission_denied", "Sem permissão do microfone.");
        if (msg.includes("no match") || msg.includes("no speech")) throw new BridgeError("no_speech", "Não ouvi nada.");
        throw new BridgeError("failed", "O reconhecimento de voz falhou.");
      }
    },
    stop: () => safe(async () => SpeechRecognition.stop(), undefined),
  },

  notifications: {
    permission: () => safe(async () => perm((await LocalNotifications.checkPermissions()).display), "denied" as PermissionState),
    requestPermission: () => safe(async () => perm((await LocalNotifications.requestPermissions()).display), "denied" as PermissionState),
    async schedule(items) {
      if (perm((await LocalNotifications.checkPermissions()).display) !== "granted") {
        throw new BridgeError("permission_denied", "A permissão de notificações não está concedida.");
      }
      await LocalNotifications.schedule({
        notifications: items.map((n) => ({ id: n.id, title: n.title, body: n.body, schedule: { at: n.at, allowWhileIdle: true } })),
      });
    },
  },

  location: {
    permission: () => safe(async () => perm((await Geolocation.checkPermissions()).location), "denied" as PermissionState),
    requestPermission: () => safe(async () => perm((await Geolocation.requestPermissions({ permissions: ["location"] })).location), "denied" as PermissionState),
    async getCurrent() {
      if (perm((await Geolocation.checkPermissions()).location) !== "granted") {
        throw new BridgeError("permission_denied", "A permissão de localização não está concedida.");
      }
      try {
        const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15_000 });
        return { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
      } catch (e) {
        throw new BridgeError("failed", e instanceof Error ? e.message : "Não foi possível obter a localização.");
      }
    },
  },

  apps: {
    canOpen: (pkg) => safe(async () => (await AppLauncher.canOpenUrl({ url: pkg })).value, false),
    async open(pkg) {
      return (await AppLauncher.openUrl({ url: pkg })).completed;
    },
  },
};
