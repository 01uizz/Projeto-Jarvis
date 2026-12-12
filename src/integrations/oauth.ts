/**
 * OAuth 2.0 com PKCE (padrão oficial para apps sem servidor). O usuário entra no site do próprio serviço (Spotify etc.),
 * autoriza, e o app recebe só um TOKEN revogável. A senha da conta nunca passa pelo JARVIS e nunca é pedida nem guardada.
 */
export interface OAuthTokens {
  access: string;
  refresh?: string;
  /** epoch ms */
  expires_at: number;
  scope?: string;
}

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const randomString = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const challengeFor = async (verifier: string) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));

export function buildAuthUrl(o: { authEndpoint: string; clientId: string; redirectUri: string; scopes: string[]; state: string; challenge: string }): string {
  const u = new URL(o.authEndpoint);
  u.search = new URLSearchParams({ client_id: o.clientId, response_type: "code", redirect_uri: o.redirectUri, scope: o.scopes.join(" "), state: o.state, code_challenge_method: "S256", code_challenge: o.challenge }).toString();
  return u.toString();
}

async function tokenRequest(endpoint: string, params: Record<string, string>, fetchFn: typeof fetch, prev?: OAuthTokens, now = Date.now()): Promise<OAuthTokens> {
  const r = await fetchFn(endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error_description?: string; error?: string };
  if (!r.ok || !j.access_token) throw new Error(`O serviço recusou a autorização${j.error_description || j.error ? ` (${j.error_description ?? j.error})` : ""}.`);
  return { access: j.access_token, refresh: j.refresh_token ?? prev?.refresh, expires_at: now + (j.expires_in ?? 3600) * 1000, scope: j.scope ?? prev?.scope };
}

export const exchangeCode = (o: { tokenEndpoint: string; clientId: string; redirectUri: string; code: string; verifier: string }, fetchFn: typeof fetch = (i, n) => fetch(i, n), now?: number) =>
  tokenRequest(o.tokenEndpoint, { grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId, code_verifier: o.verifier }, fetchFn, undefined, now);

export const refreshTokens = (o: { tokenEndpoint: string; clientId: string; tokens: OAuthTokens }, fetchFn: typeof fetch = (i, n) => fetch(i, n), now?: number) => {
  if (!o.tokens.refresh) throw new Error("Sem token de renovação: conecte de novo.");
  return tokenRequest(o.tokenEndpoint, { grant_type: "refresh_token", refresh_token: o.tokens.refresh, client_id: o.clientId }, fetchFn, o.tokens, now);
};

const k = (provider: string) => `jarvis.oauth.${provider}`;
export function loadTokens(provider: string): OAuthTokens | null {
  try {
    const raw = localStorage.getItem(k(provider));
    return raw ? (JSON.parse(raw) as OAuthTokens) : null;
  } catch {
    return null;
  }
}
export function saveTokens(provider: string, t: OAuthTokens | null) {
  try {
    if (t) localStorage.setItem(k(provider), JSON.stringify(t));
    else localStorage.removeItem(k(provider));
  } catch { /* sem storage */ }
}
