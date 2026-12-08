/**
 * Contrato entre o código compartilhado (web + Android) e a plataforma.
 * Há duas implementações: `web.ts` (tudo indisponível, nunca finge) e `native.ts` (plugins Capacitor reais).
 * O restante do projeto só conversa com esta interface.
 */
export type PermissionState = "granted" | "denied" | "prompt" | "unavailable";

export type BridgeErrorCode = "unavailable" | "permission_denied" | "not_found" | "no_speech" | "failed";

export class BridgeError extends Error {
  constructor(
    public code: BridgeErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface AppInfo {
  versionName: string;
  versionCode: number;
}

export interface DeviceInfo {
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface LocalNotification {
  id: number;
  title: string;
  body: string;
  at: Date;
}

export interface NativeBridge {
  readonly platform: "android" | "web";
  /** Metadados do app instalado (null fora do Android). */
  getAppInfo(): Promise<AppInfo | null>;
  getDeviceInfo(): Promise<DeviceInfo | null>;
  /** Armazenamento de preferências do app (só para o identificador do aparelho; dados reais ficam no banco local). */
  storage: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
  };
  speech: {
    available(): Promise<boolean>;
    permission(): Promise<PermissionState>;
    requestPermission(): Promise<PermissionState>;
    /** Ouve uma frase e devolve o texto. Lança BridgeError (no_speech, permission_denied, unavailable, failed). */
    listen(language: string): Promise<string>;
    stop(): Promise<void>;
  };
  notifications: {
    permission(): Promise<PermissionState>;
    requestPermission(): Promise<PermissionState>;
    schedule(items: LocalNotification[]): Promise<void>;
  };
  location: {
    permission(): Promise<PermissionState>;
    requestPermission(): Promise<PermissionState>;
    getCurrent(): Promise<Coordinates>;
  };
  apps: {
    canOpen(packageName: string): Promise<boolean>;
    open(packageName: string): Promise<boolean>;
  };
}
