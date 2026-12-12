import { buildAuthUrl, challengeFor, exchangeCode, loadTokens, randomString, refreshTokens, saveTokens } from "./oauth";
import type { OAuthTokens } from "./oauth";

/** Spotify pela API oficial (OAuth PKCE). Controle de reprodução exige conta Spotify Premium e um aparelho com o Spotify aberto. */
const AUTH = "https://accounts.spotify.com/authorize";
const TOKEN = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1";
export const SPOTIFY_SCOPES = ["user-read-playback-state", "user-modify-playback-state", "user-read-currently-playing"];
const CID = "jarvis.spotify.client_id";
const PENDING = "jarvis.spotify.pending";

export const getSpotifyClientId = () => { try { return localStorage.getItem(CID) ?? ""; } catch { return ""; } };
export const setSpotifyClientId = (v: string) => { try { v.trim() ? localStorage.setItem(CID, v.trim()) : localStorage.removeItem(CID); } catch { /* */ } };
export const spotifyRedirectUri = () => `${window.location.origin}/app`;
export const spotifyConnected = () => !!loadTokens("spotify");
export const spotifyDisconnect = () => saveTokens("spotify", null);

/** Abre o site do Spotify para o usuário autorizar. Retorna a URL (e o app redireciona). */
export async function spotifyAuthUrl(): Promise<string> {
  const clientId = getSpotifyClientId();
  if (!clientId) throw new Error("Informe o Client ID do seu app Spotify.");
  const verifier = randomString(48);
  const state = randomString(16);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state }));
  return buildAuthUrl({ authEndpoint: AUTH, clientId, redirectUri: spotifyRedirectUri(), scopes: SPOTIFY_SCOPES, state, challenge: await challengeFor(verifier) });
}

/** Chamado quando o Spotify devolve o usuário ao app (?code=…&state=…). Retorna true se concluiu a conexão. */
export async function spotifyFinish(search: string, fetchFn?: typeof fetch): Promise<boolean> {
  const q = new URLSearchParams(search);
  const code = q.get("code");
  const state = q.get("state");
  if (!code || !state) return false;
  let pending: { verifier: string; state: string } | null = null;
  try { pending = JSON.parse(sessionStorage.getItem(PENDING) ?? "null"); } catch { /* */ }
  if (!pending || pending.state !== state) return false; // proteção contra respostas forjadas (CSRF)
  sessionStorage.removeItem(PENDING);
  const tokens = await exchangeCode({ tokenEndpoint: TOKEN, clientId: getSpotifyClientId(), redirectUri: spotifyRedirectUri(), code, verifier: pending.verifier }, fetchFn);
  saveTokens("spotify", tokens);
  return true;
}

async function validToken(fetchFn?: typeof fetch, now = Date.now()): Promise<OAuthTokens> {
  const t = loadTokens("spotify");
  if (!t) throw new Error("O Spotify não está conectado. Conecte em Mais → Integrações.");
  if (t.expires_at - 30_000 > now) return t;
  const fresh = await refreshTokens({ tokenEndpoint: TOKEN, clientId: getSpotifyClientId(), tokens: t }, fetchFn, now);
  saveTokens("spotify", fresh);
  return fresh;
}

export class SpotifyError extends Error {}

async function call(method: string, path: string, body?: unknown, fetchFn: typeof fetch = (i, n) => fetch(i, n)): Promise<any> {
  const t = await validToken(fetchFn);
  const r = await fetchFn(`${API}${path}`, { method, headers: { authorization: `Bearer ${t.access}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 204) return null;
  if (r.status === 401) { saveTokens("spotify", null); throw new SpotifyError("O Spotify recusou o acesso. Conecte de novo em Mais → Integrações."); }
  if (r.status === 403) throw new SpotifyError("O Spotify não permitiu essa ação (controlar a reprodução exige conta Premium).");
  if (r.status === 404) throw new SpotifyError("Não há aparelho com o Spotify ativo. Abra o Spotify no celular ou computador e tente de novo.");
  if (r.status === 429) throw new SpotifyError("O Spotify limitou os pedidos. Tente de novo em instantes.");
  if (!r.ok) throw new SpotifyError(`O Spotify respondeu com erro ${r.status}.`);
  return r.json().catch(() => null);
}

export async function spotifyPlay(query: string, fetchFn?: typeof fetch): Promise<string> {
  const s = await call("GET", `/search?q=${encodeURIComponent(query)}&type=track,playlist,artist&limit=1`, undefined, fetchFn);
  const track = s?.tracks?.items?.[0], artist = s?.artists?.items?.[0], playlist = s?.playlists?.items?.[0];
  if (track) { await call("PUT", "/me/player/play", { uris: [track.uri] }, fetchFn); return `${track.name} — ${track.artists?.map((a: any) => a.name).join(", ")}`; }
  if (artist) { await call("PUT", "/me/player/play", { context_uri: artist.uri }, fetchFn); return `músicas de ${artist.name}`; }
  if (playlist) { await call("PUT", "/me/player/play", { context_uri: playlist.uri }, fetchFn); return `playlist ${playlist.name}`; }
  throw new SpotifyError(`Não encontrei “${query}” no Spotify.`);
}
export const spotifyPause = (f?: typeof fetch) => call("PUT", "/me/player/pause", undefined, f);
export const spotifyNext = (f?: typeof fetch) => call("POST", "/me/player/next", undefined, f);
export const spotifyPrevious = (f?: typeof fetch) => call("POST", "/me/player/previous", undefined, f);
export async function spotifyNowPlaying(f?: typeof fetch): Promise<string | null> {
  const j = await call("GET", "/me/player/currently-playing", undefined, f);
  const it = j?.item;
  return it ? `${it.name} — ${it.artists?.map((a: any) => a.name).join(", ")}` : null;
}
