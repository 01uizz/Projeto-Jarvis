import { getBridge } from "./bridge";

/**
 * Identificador do aparelho GERADO pelo aplicativo (UUID). Não usa IMEI nem outros identificadores restritos.
 * Fica nas preferências do app só para ele se reconhecer; os dados do aparelho vivem no banco local e sincronizam com o servidor.
 */
const KEY = "jarvis.device_identifier";

export async function getDeviceIdentifier(): Promise<string> {
  const bridge = await getBridge();
  const existing = await bridge.storage.get(KEY);
  if (existing) return existing;
  if (typeof crypto === "undefined" || !("randomUUID" in crypto)) throw new Error("Este aparelho não consegue gerar um identificador seguro.");
  const id = crypto.randomUUID();
  await bridge.storage.set(KEY, id);
  return id;
}
