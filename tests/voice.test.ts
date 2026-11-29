import { VoiceSession } from "../src/voice/session";
import { clampSettings } from "../src/voice/settings";
import { parseVoiceCommand, stripWakeWord, toSpeech } from "../src/voice/text";
import { DEFAULT_VOICE_SETTINGS, VoiceError } from "../src/voice/types";
import type { CorePort, CoreReply, SttPort, TtsPort, VoiceSettings } from "../src/voice/types";

let pass = 0, fail = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) pass++; else { fail++; console.log("FALHOU:", name, extra); }
}

type Item = string | VoiceError;
class FakeStt implements SttPort {
  id = "fake"; open = false; opened = 0; onEmpty: () => void = () => {};
  constructor(public queue: Item[], public speakingRef?: { v: boolean }, public heardWhileSpeaking = { v: false }) {}
  async available() { return true; }
  async listen(): Promise<string> {
    if (this.speakingRef?.v) this.heardWhileSpeaking.v = true;
    this.open = true; this.opened++;
    await Promise.resolve();
    const it = this.queue.shift();
    if (it === undefined) { this.onEmpty(); this.open = false; throw new VoiceError("no_speech", "x"); }
    this.open = false;
    if (it instanceof VoiceError) throw it;
    return it;
  }
  async stop() { this.open = false; }
}
class FakeTts implements TtsPort {
  id = "t"; spoken: string[] = []; speaking = { v: false }; cancelled = 0;
  available() { return true; }
  async speak(t: string) { this.speaking.v = true; this.spoken.push(t); await Promise.resolve(); this.speaking.v = false; }
  cancel() { this.cancelled++; }
  voices() { return []; }
}
class FakeCore implements CorePort {
  sent: string[] = []; resolved: Array<[string, boolean, string]> = []; isOnline = true;
  constructor(public replies: CoreReply[] = [], public resolveReplies: CoreReply[] = []) {}
  online() { return this.isOnline; }
  async message(t: string) { this.sent.push(t); return this.replies.shift() ?? { text: "ok", confirmation: null }; }
  async resolve(id: string, a: boolean, c: "voice" | "button") { this.resolved.push([id, a, c]); return this.resolveReplies.shift() ?? { text: a ? "Feito." : "Cancelado.", confirmation: null }; }
}

async function run(items: Item[], core: FakeCore, over: Partial<VoiceSettings> = {}) {
  const tts = new FakeTts();
  const heard = { v: false };
  const stt = new FakeStt(items, tts.speaking, heard);
  let settings: VoiceSettings = clampSettings({ ...DEFAULT_VOICE_SETTINGS, ...over });
  const states: string[] = [];
  const s = new VoiceSession({ stt, tts, core, settings: () => settings, onSettings: (n) => (settings = n) });
  s.subscribe((x) => { if (states[states.length - 1] !== x.state) states.push(x.state); });
  stt.onEmpty = () => { void s.end(); };
  await s.start();
  return { s, stt, tts, states, heard, settings: () => settings };
}

(async () => {
  // texto
  check("wake prefixo", stripWakeWord("Jarvis, abre o whatsapp", "jarvis").heard && stripWakeWord("Jarvis, abre o whatsapp", "jarvis").rest === "abre o whatsapp");
  check("wake ausente", !stripWakeWord("abre o whatsapp", "jarvis").heard);
  check("cmd parar", parseVoiceCommand("para").kind === "stop");
  check("cmd repetir", parseVoiceCommand("repete").kind === "repeat");
  check("cmd devagar", parseVoiceCommand("fale mais devagar").kind === "slower");
  check("cmd nenhum", parseVoiceCommand("quais tarefas tenho hoje").kind === "none");
  check("toSpeech corta", toSpeech("a".repeat(500)).length <= 290);
  check("toSpeech sem markdown", !toSpeech("**oi** `x`").includes("*"));
  check("clamp rate", clampSettings({ rate: 9 }).rate <= 1.6 && clampSettings({ rate: -1 }).rate >= 0.6);

  // fluxo simples
  let core = new FakeCore([{ text: "Você tem 2 tarefas.", confirmation: null }]);
  let r = await run(["quais minhas tarefas"], core);
  check("envia ao core", core.sent[0] === "quais minhas tarefas");
  check("fala resposta", r.tts.spoken.includes("Você tem 2 tarefas."));
  check("listening só com STT aberto", r.states.includes("listening") && r.states.includes("thinking") && r.states.includes("speaking"));
  check("nunca escuta falando", !r.heard.v);

  // confirmação por voz
  core = new FakeCore([{ text: "Confirma?", confirmation: { id: "c1", summary: "Criar tarefa X" } }]);
  r = await run(["criar tarefa x", "sim, confirmar"], core);
  check("voz confirma", core.resolved.length === 1 && core.resolved[0][1] === true && core.resolved[0][2] === "voice", JSON.stringify(core.resolved));

  // cancelar por voz
  core = new FakeCore([{ text: "Confirma?", confirmation: { id: "c2", summary: "Criar tarefa X" } }]);
  r = await run(["criar tarefa x", "cancelar"], core);
  check("voz cancela", core.resolved[0]?.[1] === false);

  // ambiguidade x2 -> botão
  core = new FakeCore([{ text: "Confirma?", confirmation: { id: "c3", summary: "Criar tarefa X" } }]);
  const tts = new FakeTts();
  const stt = new FakeStt(["criar tarefa x", "talvez", "hmm sei lá"]);
  let st = clampSettings({});
  const s = new VoiceSession({ stt, tts, core, settings: () => st });
  const p = s.start();
  await new Promise((res) => setTimeout(res, 50));
  check("ambiguidade -> needsButton", s.snapshot.needsButton && core.resolved.length === 0);
  await s.confirmByButton(true);
  await p;
  check("botão resolve", core.resolved[0]?.[2] === "button" && core.resolved[0][1] === true);

  // financeiro: só botão
  core = new FakeCore([{ text: "Confirma?", confirmation: { id: "f1", summary: "Pagar R$ 50", financial: true } }]);
  const stt2 = new FakeStt(["pagar 50", "sim"]);
  const s2 = new VoiceSession({ stt: stt2, tts: new FakeTts(), core, settings: () => st });
  const p2 = s2.start();
  await new Promise((res) => setTimeout(res, 50));
  check("financeiro exige botão", s2.snapshot.needsButton && s2.snapshot.pending?.financial === true && core.resolved.length === 0);
  await s2.confirmByButton(false);
  await p2;

  // offline
  core = new FakeCore(); core.isOnline = false;
  r = await run(["abrir whatsapp"], core);
  check("offline não envia", core.sent.length === 0 && r.states.includes("offline"));

  // silêncio
  core = new FakeCore();
  const stt3 = new FakeStt([new VoiceError("no_speech", "x"), new VoiceError("no_speech", "x")]);
  const s3 = new VoiceSession({ stt: stt3, tts: new FakeTts(), core, settings: () => clampSettings({ silenceLimit: 2 }) });
  await s3.start();
  check("encerra por silêncio", !s3.snapshot.running && s3.snapshot.lines.some((l) => l.text.includes("silêncio")));

  // permissão negada
  const stt4 = new FakeStt([new VoiceError("permission_denied", "x")]);
  const s4 = new VoiceSession({ stt: stt4, tts: new FakeTts(), core, settings: () => st });
  await s4.start();
  check("permissão negada -> erro", s4.snapshot.state === "error" && !!s4.snapshot.error);

  // requireWake descarta
  core = new FakeCore();
  r = await run(["abre o whatsapp", "jarvis, que horas são"], core, { requireWake: true });
  check("sem wake descartado", core.sent.length === 1 && core.sent[0] === "que horas são", JSON.stringify(core.sent));

  // repetir e devagar
  core = new FakeCore([{ text: "Olá.", confirmation: null }]);
  r = await run(["oi", "repete", "fale mais devagar"], core);
  check("repete local", core.sent.length === 1 && r.tts.spoken.filter((x) => x === "Olá.").length === 2, JSON.stringify(r.tts.spoken));
  check("devagar muda rate", r.settings().rate < 1);

  console.log(`voice: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
})();
