/**
 * Detecção de plataforma. Sem importar nenhum módulo nativo: lê apenas o objeto global que o Capacitor injeta
 * dentro do APK. No navegador (e no servidor) devolve false.
 */
export type Platform = "android" | "web";

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

export function getPlatform(): Platform {
  if (typeof window === "undefined") return "web";
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  try {
    return cap?.isNativePlatform?.() === true && cap.getPlatform?.() === "android" ? "android" : "web";
  } catch {
    return "web";
  }
}

/** True somente dentro do aplicativo Android. No navegador/PWA o aparelho NÃO é registrado como Android. */
export function isNativeAndroid(): boolean {
  return getPlatform() === "android";
}
