/** Pix "copia e cola" (BR Code estático, padrão do Banco Central). Gera uma COBRANÇA para a pessoa receber; não movimenta dinheiro. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const f = (id: string, v: string) => `${id}${String(v.length).padStart(2, "0")}${v}`;
const ascii = (s: string, max: number) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "").trim().slice(0, max);

export interface PixInput {
  key: string;
  name: string;
  city: string;
  amount?: number;
  description?: string;
  txid?: string;
}

export function buildPixCode(i: PixInput): string {
  const key = i.key.trim();
  if (!key) throw new Error("Falta a chave Pix.");
  const name = ascii(i.name, 25).toUpperCase() || "RECEBEDOR";
  const city = ascii(i.city, 15).toUpperCase() || "BRASIL";
  if (i.amount !== undefined && (!(i.amount > 0) || i.amount > 999_999_999.99)) throw new Error("Valor inválido.");
  const account = f("00", "br.gov.bcb.pix") + f("01", key) + (i.description ? f("02", ascii(i.description, 40)) : "");
  const body =
    f("00", "01") +
    f("26", account) +
    f("52", "0000") +
    f("53", "986") +
    (i.amount !== undefined ? f("54", i.amount.toFixed(2)) : "") +
    f("58", "BR") +
    f("59", name) +
    f("60", city) +
    f("62", f("05", ascii(i.txid ?? "***", 25) || "***")) +
    "6304";
  return body + crc16(body);
}

/** Chave Pix válida: e-mail, telefone (+55…), CPF/CNPJ (só dígitos, 11 ou 14) ou chave aleatória (UUID). */
export function isPixKey(k: string): boolean {
  const v = k.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v.length <= 77;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return true;
  if (/^\+?\d{10,14}$/.test(v)) return true;
  const digits = v.replace(/[.\-/\s()]/g, "");
  return /^\d{11}$|^\d{14}$/.test(digits) && /^[\d.\-/\s()]+$/.test(v);
}

/** Acha a chave numa frase guardada na memória ("Chave Pix: x", "minha chave Pix é x"). */
export function extractPixKey(text: string): string | null {
  const m = text.match(/chave\s+pix(?:\s+(?:[ée]|eh|seria|:))?\s*[:=\-]?\s*([^\s,;|]+)/i);
  return m && isPixKey(m[1]) ? m[1] : null;
}
