import { getPlatform } from "../platform";
import { webBridge } from "./web";
import type { NativeBridge } from "./types";

export * from "./types";

let cached: Promise<NativeBridge> | null = null;

/**
 * Devolve a ponte da plataforma atual. No Android, carrega a implementação nativa sob demanda (code splitting:
 * o chunk com os plugins Capacitor só é baixado e executado dentro do APK). No navegador, devolve a ponte web,
 * que reporta tudo como indisponível.
 */
export function getBridge(): Promise<NativeBridge> {
  if (getPlatform() !== "android") return Promise.resolve(webBridge);
  cached ??= import("./native").then((m) => m.nativeBridge);
  return cached;
}
