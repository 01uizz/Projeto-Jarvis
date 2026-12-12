import type { ToolDefinition } from "@/features/agent/types";
import { spotifyNext as next, spotifyNowPlaying, spotifyPause as pause, spotifyPlay, spotifyPrevious as previous } from "@/integrations/spotify";

const wrap = async (f: () => Promise<string>) => {
  try {
    return { ok: true, status: "success" as const, message: await f() };
  } catch (e) {
    return { ok: false, status: "error" as const, message: e instanceof Error ? e.message : "O Spotify não respondeu." };
  }
};
const base = { permission: "spotify", risk: "low" as const, requiresConfirmation: false, implemented: true };

export const spotifyPlayTool: ToolDefinition = {
  ...base,
  name: "spotify_play",
  description: "Toca no Spotify da pessoa uma música, artista ou playlist pelo nome. Exige Spotify conectado e Premium.",
  parameters: { query: "nome da música, artista ou playlist (obrigatório)" },
  describe: (p) => `Tocar “${String(p.query ?? "")}” no Spotify`,
  execute: (p) => wrap(async () => {
    const q = String(p.query ?? "").trim();
    if (!q) throw new Error("O que você quer ouvir?");
    return `Tocando no Spotify: ${await spotifyPlay(q)}.`;
  }),
};
export const spotifyPause: ToolDefinition = { ...base, name: "spotify_pause", description: "Pausa o Spotify.", parameters: {}, describe: () => "Pausar o Spotify", execute: () => wrap(async () => { await pause(); return "Spotify pausado."; }) };
export const spotifyNext: ToolDefinition = { ...base, name: "spotify_next", description: "Pula para a próxima música no Spotify.", parameters: {}, describe: () => "Próxima música", execute: () => wrap(async () => { await next(); return "Pulei para a próxima música."; }) };
export const spotifyPrevious: ToolDefinition = { ...base, name: "spotify_previous", description: "Volta para a música anterior no Spotify.", parameters: {}, describe: () => "Música anterior", execute: () => wrap(async () => { await previous(); return "Voltei para a música anterior."; }) };
export const spotifyNowPlayingTool: ToolDefinition = { ...base, name: "spotify_now_playing", description: "Diz o que está tocando no Spotify agora.", parameters: {}, describe: () => "Ver o que está tocando", execute: () => wrap(async () => { const n = await spotifyNowPlaying(); return n ? `Tocando agora: ${n}.` : "Não há nada tocando no Spotify agora."; }) };
