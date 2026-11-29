import { BridgeError } from "./types";
import type { NativeBridge } from "./types";

/**
 * Implementação para navegador/PWA/servidor. Não existe API nativa Android aqui, então:
 * consultas devolvem "indisponível" e ações lançam BridgeError("unavailable"), nunca um falso sucesso.
 */
const unavailable = (what: string) => new BridgeError("unavailable", `${what} só funciona no aplicativo Android do JARVIS.`);

export const webBridge: NativeBridge = {
  platform: "web",
  getAppInfo: async () => null,
  getDeviceInfo: async () => null,
  storage: {
    get: async (key) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set: async (key, value) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        throw new BridgeError("failed", "O navegador não permite guardar o identificador.");
      }
    },
  },
  speech: {
    available: async () => false,
    permission: async () => "unavailable",
    requestPermission: async () => "unavailable",
    listen: async () => {
      throw unavailable("O reconhecimento de voz nativo");
    },
    stop: async () => undefined,
  },
  notifications: {
    permission: async () => "unavailable",
    requestPermission: async () => "unavailable",
    schedule: async () => {
      throw unavailable("As notificações locais");
    },
  },
  location: {
    permission: async () => "unavailable",
    requestPermission: async () => "unavailable",
    getCurrent: async () => {
      throw unavailable("A localização do aparelho");
    },
  },
  apps: {
    canOpen: async () => false,
    open: async () => {
      throw unavailable("Abrir aplicativos");
    },
  },
};
