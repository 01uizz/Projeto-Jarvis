/**
 * Contas LOCAIS (modo padrão, sem servidor): ficam só neste aparelho, em localStorage.
 * A senha nunca é guardada: só um hash PBKDF2-SHA256 (150 mil iterações, sal aleatório).
 * Sem servidor não há sincronização entre aparelhos nem recuperação de senha: quem perder a senha perde o acesso a esta conta local.
 */
export interface LocalUser { id: string; username: string; email: string | null; display_name: string | null }
interface Account extends LocalUser { salt: string; hash: string; iterations: number; created_at: string }

export class LocalAuthError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "LocalAuthError";
  }
}

const KEY = "jarvis.local_accounts";
const ITER = 150_000;

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b instanceof Uint8Array ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new LocalAuthError("Este navegador não oferece criptografia segura (use HTTPS).", "no_crypto");
  const key = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as BufferSource, iterations }, key, 256));
}

function readAll(): Account[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? (v as Account[]) : [];
  } catch {
    return [];
  }
}
function writeAll(list: Account[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    throw new LocalAuthError("Não consegui salvar a conta neste aparelho (armazenamento bloqueado ou cheio).", "storage");
  }
}
const publicUser = ({ id, username, email, display_name }: Account): LocalUser => ({ id, username, email, display_name });
const norm = (s: string) => s.trim().toLowerCase();
const same = (a: string, b: string) => a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

/** Identificador interno automático (a pessoa não precisa criar username): nome sem acentos + sufixo aleatório. */
function genUsername(name: string, taken: Set<string>): string {
  const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || "usuario";
  for (;;) {
    const u = `${base}-${hex(crypto.getRandomValues(new Uint8Array(3)))}`;
    if (!taken.has(u)) return u;
  }
}

export async function localRegister(input: { username?: string; email?: string; password: string; display_name?: string }): Promise<LocalUser> {
  const username = input.username?.trim() ? norm(input.username) : genUsername(input.display_name ?? "", new Set(readAll().map((a) => a.username)));
  const email = input.email?.trim() ? norm(input.email) : null;
  const all = readAll();
  if (all.some((a) => a.username === username)) throw new LocalAuthError("Esse username já está em uso neste aparelho.", "username_taken");
  if (email && all.some((a) => a.email === email)) throw new LocalAuthError("Esse e-mail já está em uso neste aparelho.", "email_taken");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const acc: Account = { id: crypto.randomUUID(), username, email, display_name: input.display_name?.trim() || null, salt: hex(salt), hash: await derive(input.password, salt, ITER), iterations: ITER, created_at: new Date().toISOString() };
  writeAll([...all, acc]);
  return publicUser(acc);
}

export async function localLogin(identifier: string, password: string): Promise<LocalUser> {
  const id = norm(identifier);
  // Entra pelo nome de exibição (como nas outras IAs), pelo e-mail opcional ou pelo identificador interno. Nomes repetidos: vale quem tiver a senha.
  const candidates = readAll().filter((a) => a.username === id || (a.email !== null && a.email === id) || (a.display_name !== null && norm(a.display_name) === id));
  // Mesma resposta para conta inexistente e senha errada.
  const bad = new LocalAuthError("Nome ou senha incorretos.", "invalid_credentials");
  if (candidates.length === 0) {
    await derive(password, new Uint8Array(16), ITER).catch(() => undefined);
    throw bad;
  }
  for (const acc of candidates) {
    if (same(await derive(password, unhex(acc.salt), acc.iterations), acc.hash)) return publicUser(acc);
  }
  throw bad;
}

export async function localChangePassword(userId: string, current: string, next: string): Promise<void> {
  const all = readAll();
  const acc = all.find((a) => a.id === userId);
  if (!acc) throw new LocalAuthError("Conta local não encontrada.", "no_account");
  if (!same(await derive(current, unhex(acc.salt), acc.iterations), acc.hash)) throw new LocalAuthError("A senha atual está incorreta.", "invalid_credentials");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  acc.salt = hex(salt);
  acc.iterations = ITER;
  acc.hash = await derive(next, salt, ITER);
  writeAll(all);
}

export function localUsernameAvailable(username: string): boolean {
  const u = norm(username);
  return !readAll().some((a) => a.username === u);
}
