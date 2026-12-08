import { parseConfirmationReply } from "@/core/engine/confirmationManager";
import { DEFAULT_VOICE_SETTINGS, VoiceError } from "./types";
import type { CoreReply, CorePort, CoreState, SttPort, TtsPort, VoiceSettings } from "./types";
import { ConversationContext } from "./context";
import { parseVoiceCommand, speechChunks, stripWakeWord, toSpeech } from "./text";

export interface VoiceLine {
  role: "user" | "assistant" | "system";
  text: string;
}

export interface VoiceSnapshot {
  state: CoreState;
  running: boolean;
  lines: VoiceLine[];
  pending: { id: string; summary: string; financial: boolean } | null;
  /** Aguardando o botão (confirmação financeira, ou voz ambígua demais). */
  needsButton: boolean;
  error: string | null;
  settings: VoiceSettings;
}

export interface SessionDeps {
  stt: SttPort;
  tts: TtsPort;
  core: CorePort;
  settings: () => VoiceSettings;
  /** Chamado quando a própria conversa muda uma configuração (ex.: "fale mais devagar"). */
  onSettings?: (s: VoiceSettings) => void;
}

const MAX_LINES = 40;

/**
 * Sessão de voz. Mesmo Action Engine do texto (tudo passa pelo Core). O estado do núcleo é derivado do que de fato acontece:
 * "listening" só enquanto o STT está com o microfone aberto; não há escuta enquanto o JARVIS fala (evita eco e gravação oculta).
 * Nada de áudio é guardado aqui.
 */
export class VoiceSession {
  private snap: VoiceSnapshot;
  private listeners = new Set<(s: VoiceSnapshot) => void>();
  private running = false;
  private lastSpoken = "";
  private ambiguity = 0;
  private buttonWaiter: ((approve: boolean) => void) | null = null;
  private ctx = new ConversationContext();

  constructor(private deps: SessionDeps) {
    this.snap = { state: "idle", running: false, lines: [], pending: null, needsButton: false, error: null, settings: deps.settings() ?? DEFAULT_VOICE_SETTINGS };
  }

  subscribe(fn: (s: VoiceSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  get snapshot(): VoiceSnapshot {
    return this.snap;
  }

  private set(patch: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...patch, settings: this.deps.settings() };
    this.listeners.forEach((l) => l(this.snap));
  }

  private line(role: VoiceLine["role"], text: string) {
    if (!text) return;
    this.set({ lines: [...this.snap.lines, { role, text }].slice(-MAX_LINES) });
  }

  /** Inicia a conversa (ação do usuário: toque no núcleo). Retorna quando a conversa termina. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.set({ running: true, error: null });
    try {
      if (!(await this.deps.stt.available())) {
        this.fail("Reconhecimento de voz indisponível neste aparelho.");
        return;
      }
      await this.loop();
    } finally {
      this.running = false;
      this.set({ running: false, state: this.snap.state === "error" || this.snap.state === "offline" ? this.snap.state : "idle" });
    }
  }

  /** Encerra a conversa e fecha o microfone. */
  async end(reason?: string): Promise<void> {
    this.running = false;
    this.deps.tts.cancel();
    this.buttonWaiter?.(false);
    await this.deps.stt.stop().catch(() => undefined);
    if (reason) this.line("system", reason);
    this.set({ state: "idle", running: false, needsButton: false });
  }

  /** Interrompe a fala do JARVIS (botão). A conversa continua. */
  interrupt(): void {
    this.deps.tts.cancel();
  }

  private fail(message: string) {
    this.running = false;
    this.line("system", message);
    this.set({ state: "error", error: message, running: false });
  }

  private async loop(): Promise<void> {
    let silent = 0;
    while (this.running) {
      if (this.snap.needsButton) {
        await new Promise<void>((resolve) => {
          this.buttonWaiter = () => resolve();
        });
        this.buttonWaiter = null;
        continue;
      }
      const s = this.deps.settings();
      this.set({ state: "listening" });
      let heard: string;
      try {
        heard = await this.deps.stt.listen(s.language);
      } catch (e) {
        if (!this.running) return;
        const code = e instanceof VoiceError ? e.code : "failed";
        if (code === "no_speech") {
          if (s.requireWake) continue; // aguardando "Jarvis": silêncio é normal
          silent++;
          if (silent >= s.silenceLimit) {
            await this.end("Encerrei a conversa por silêncio. Toque no núcleo para falar de novo.");
            return;
          }
          continue;
        }
        this.fail(code === "permission_denied" ? "Sem permissão do microfone. Libere em Configurações do Android → Apps → JARVIS → Permissões." : e instanceof Error ? e.message : "O reconhecimento de voz falhou.");
        return;
      }
      if (!this.running) return;
      silent = 0;
      this.set({ state: "processing" });
      await this.handleUtterance(heard);
    }
  }

  private async handleUtterance(raw: string): Promise<void> {
    const s = this.deps.settings();
    const wake = stripWakeWord(raw, s.wakeWord);
    if (s.requireWake && !wake.heard) return; // sem a palavra de ativação: descartado, nada é enviado nem guardado
    const text = wake.rest;
    if (!text) {
      await this.say("Estou ouvindo.");
      return;
    }
    this.line("user", text);

    const cmd = parseVoiceCommand(text, s.wakeWord);
    if (cmd.kind === "stop") return void this.deps.tts.cancel();
    if (cmd.kind === "repeat") return void (this.lastSpoken ? await this.say(this.lastSpoken, false) : await this.say("Ainda não falei nada para repetir."));
    if (cmd.kind === "slower" || cmd.kind === "faster") {
      const rate = Math.min(1.6, Math.max(0.6, +(s.rate + (cmd.kind === "slower" ? -0.15 : 0.15)).toFixed(2)));
      this.deps.onSettings?.({ ...s, rate });
      return void (await this.say(cmd.kind === "slower" ? "Certo, vou falar mais devagar." : "Certo, vou falar mais rápido."));
    }
    if (cmd.kind === "end") {
      await this.say("Até logo.");
      await this.end();
      return;
    }
    if (cmd.kind === "cancel") {
      if (this.snap.pending) return void (await this.resolvePending(false, "voice"));
      return void (await this.say("Não há nenhuma operação pendente para cancelar."));
    }

    if (this.snap.pending) {
      const d = this.ctx.resolve(text, { hasPending: true });
      if (d.kind === "correction") {
        await this.resolvePending(false, "voice"); // a operação antiga nunca é executada
        return void (await this.sendToCore(d.text));
      }
      return void (await this.handleConfirmationReply(text));
    }

    const decision = this.ctx.resolve(text, { hasPending: false });
    if (decision.kind === "continue") return void (await this.say(this.ctx.nextChunk() ?? "Não há mais nada.", false));
    if (decision.kind === "say") return void (await this.say(decision.text));
    return void (await this.sendToCore(decision.text));
  }

  private async sendToCore(text: string): Promise<void> {
    if (!this.deps.core.online()) {
      this.set({ state: "offline" });
      await this.say("Estou sem conexão com a internet. Sem ela só consigo executar comandos de voz locais, como parar, repetir e falar mais devagar.");
      return;
    }
    this.set({ state: "thinking" });
    this.ctx.recordSent({ text, executed: false });
    try {
      await this.handleReply(await this.deps.core.message(text));
    } catch (e) {
      await this.coreFailure(e);
    }
  }

  private async coreFailure(e: unknown) {
    const offline = !this.deps.core.online();
    const msg = offline ? "Estou sem conexão com a internet. Nada foi executado." : e instanceof Error && e.message ? e.message : "Não consegui falar com o Core. Nada foi executado.";
    this.set({ state: offline ? "offline" : "error", error: offline ? null : msg });
    await this.say(msg);
    this.set({ error: null });
  }

  private async handleConfirmationReply(text: string): Promise<void> {
    const pending = this.snap.pending!;
    const reply = parseConfirmationReply(text, "voice");
    if (reply === "yes") return void (await this.resolvePending(true, "voice"));
    if (reply === "no") return void (await this.resolvePending(false, "voice"));
    this.ambiguity++;
    if (this.ambiguity >= 2) {
      this.set({ needsButton: true });
      await this.say("Não consegui confirmar com segurança. Use os botões na tela.");
      return;
    }
    this.set({ state: "confirming" });
    await this.say(`Não entendi. ${toSpeech(pending.summary)}. Diga sim, confirmar, ou cancelar.`);
  }

  /** Confirmação feita pelos botões da tela (também obrigatória para financeiro). */
  async confirmByButton(approve: boolean): Promise<void> {
    if (!this.snap.pending) return;
    await this.resolvePending(approve, "button");
    this.buttonWaiter?.(approve);
  }

  private async resolvePending(approve: boolean, channel: "voice" | "button"): Promise<void> {
    const pending = this.snap.pending;
    if (!pending) return;
    this.set({ state: approve ? "executing" : "thinking" });
    try {
      await this.handleReply(await this.deps.core.resolve(pending.id, approve, channel));
    } catch (e) {
      await this.coreFailure(e);
    }
  }

  private async handleReply(r: CoreReply): Promise<void> {
    this.line("assistant", r.text);
    if (r.keepPending && this.snap.pending) {
      // O Core recusou o canal (ex.: financeiro por voz): continua pendente, só o botão vale.
      this.set({ needsButton: true, state: "confirming" });
      await this.say("Por segurança, confirme na tela.", false);
      return;
    }
    if (r.confirmation) {
      this.ambiguity = 0;
      const financial = Boolean(r.confirmation.financial);
      this.set({ pending: { id: r.confirmation.id, summary: r.confirmation.summary, financial }, needsButton: financial, state: "confirming" });
      await this.say(financial ? `${toSpeech(r.confirmation.summary)}. Por segurança, confirme na tela.` : toSpeech(r.text), false);
      return;
    }
    this.set({ pending: null, needsButton: false });
    this.ctx.markExecuted();
    const chunks = speechChunks(r.text);
    this.ctx.setRemainder(chunks.slice(1));
    await this.say(chunks.length > 1 ? `${chunks[0]} Diga continue para ouvir o resto.` : (chunks[0] ?? ""), false);
  }

  /** Fala (se habilitado). `log` adiciona a frase ao histórico da tela. */
  private async say(text: string, log = true): Promise<void> {
    if (log) this.line("assistant", text);
    this.lastSpoken = text;
    const s = this.deps.settings();
    if (!s.speakReplies || !this.deps.tts.available()) return;
    this.set({ state: "speaking" });
    try {
      await this.deps.tts.speak(text, { language: s.language, rate: s.rate, volume: s.volume, voiceUri: s.voiceUri });
    } catch {
      this.line("system", "A resposta falada falhou; o texto está na tela.");
    }
    if (this.snap.pending && !this.snap.needsButton) this.set({ state: "confirming" });
  }
}
