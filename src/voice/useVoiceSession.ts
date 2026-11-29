"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/Providers";
import { coreClient } from "@/core/coreClient";
import { getOrCreateConversation, saveMessage, updateMessageMetadata } from "@/services/conversations";
import type { MessageMetadata } from "@/types";
import { createStt, createTts } from "./engines";
import { VoiceSession } from "./session";
import type { VoiceSnapshot } from "./session";
import { loadVoiceSettings, saveVoiceSettings } from "./settings";
import type { CorePort, CoreReply, VoiceSettings } from "./types";

/** Liga a sessão de voz ao Core real e ao histórico de conversas (as falas aparecem no Chat). */
export function useVoiceSession() {
  const { supabase, user } = useAuth();
  const [settings, setSettingsState] = useState<VoiceSettings>(() => (typeof window === "undefined" ? loadVoiceSettings() : loadVoiceSettings()));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [snap, setSnap] = useState<VoiceSnapshot | null>(null);

  const setSettings = useCallback((s: VoiceSettings) => {
    setSettingsState(s);
    settingsRef.current = s;
    saveVoiceSettings(s);
  }, []);

  const tts = useMemo(() => createTts(), []);
  const session = useMemo(() => {
    if (!supabase || !user) return null;
    let conversationId: string | null = null;
    const msgFor = new Map<string, { id: string; metadata: MessageMetadata }>();
    const convo = async () => (conversationId ??= await getOrCreateConversation(supabase, user.id));

    const persist = async (r: CoreReply & { raw?: unknown }, actions: unknown, confirmation: unknown) => {
      const saved = await saveMessage(supabase, user.id, await convo(), "assistant", r.text, { actions, confirmation } as MessageMetadata);
      if (r.confirmation) msgFor.set(r.confirmation.id, { id: saved.id, metadata: saved.metadata ?? ({} as MessageMetadata) });
    };

    const core: CorePort = {
      online: () => (typeof navigator === "undefined" ? true : navigator.onLine),
      async message(text) {
        await saveMessage(supabase, user.id, await convo(), "user", text);
        const res = await coreClient.message(supabase, text);
        const reply: CoreReply = { text: res.text, confirmation: res.confirmation ? { id: res.confirmation.id, summary: res.confirmation.summary, financial: res.confirmation.financial } : null };
        await persist(reply, res.actions, res.confirmation);
        return reply;
      },
      async resolve(id, approve, channel) {
        const res = await coreClient.resolve(supabase, id, approve, channel);
        const reply: CoreReply = { text: res.text, confirmation: null, keepPending: res.keepPending };
        if (!res.keepPending) {
          const prev = msgFor.get(id);
          if (prev?.metadata?.confirmation) {
            await updateMessageMetadata(supabase, user.id, prev.id, { ...prev.metadata, confirmation: { ...prev.metadata.confirmation, status: approve ? "confirmed" : "cancelled" } });
            msgFor.delete(id);
          }
        }
        await persist(reply, res.actions, null);
        return reply;
      },
    };
    return new VoiceSession({ stt: createStt(), tts, core, settings: () => settingsRef.current, onSettings: setSettings });
  }, [supabase, user, tts, setSettings]);

  useEffect(() => {
    if (!session) return;
    const off = session.subscribe(setSnap);
    return () => {
      off();
      void session.end();
    };
  }, [session]);

  return {
    snap,
    settings,
    setSettings,
    voices: () => tts.voices(),
    ttsAvailable: tts.available(),
    start: () => void session?.start(),
    end: () => void session?.end(),
    interrupt: () => session?.interrupt(),
    confirmByButton: (approve: boolean) => void session?.confirmByButton(approve),
  };
}
