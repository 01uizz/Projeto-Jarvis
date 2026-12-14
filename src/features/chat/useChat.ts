"use client";

import { dwellPlan } from "./orbTiming";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/Providers";
import { coreClient } from "@/core/coreClient";
import { parseConfirmationReply } from "@/core/engine/confirmationManager";
import type { ConfirmationChannel } from "@/core/engine/confirmationManager";
import type { AgentResponse } from "@/features/agent/agent";
import { clearOrbIf, flashOrbState, setOrbState } from "@/features/voice/orbBus";
import { friendlyError } from "@/lib/errors";
import { getOrCreateConversation, loadMessages, saveMessage, startNewConversation, updateMessageMetadata } from "@/services/conversations";
import type { ChatMessage } from "@/types";


export function useChat() {
  const { db, user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const conversationId = useRef<string | null>(null);
  const hasPending = useRef(false);

  const load = useCallback(async () => {
    if (!db || !user) return;
    setLoading(true);
    setError(null);
    try {
      const id = await getOrCreateConversation(db, user.id);
      conversationId.current = id;
      setMessages(await loadMessages(db, id));
    } catch (e) {
      setError(friendlyError(e, "Não foi possível carregar o histórico."));
    } finally {
      setLoading(false);
    }
  }, [db, user]);

  // Há uma ação esperando o "sim/não" do usuário: o núcleo mostra "aguardando confirmação".
  useEffect(() => {
    hasPending.current = messages.some((m) => m.role === "assistant" && m.metadata?.confirmation?.status === "pending");
    if (hasPending.current) setOrbState("confirming");
    else clearOrbIf("confirming");
  }, [messages]);

  useEffect(() => {
    load();
  }, [load]);

  const appendAssistant = useCallback(
    async (res: AgentResponse) => {
      if (!db || !user || !conversationId.current) return;
      const saved = await saveMessage(db, user.id, conversationId.current, "assistant", res.text, {
        actions: res.actions,
        confirmation: res.confirmation,
      });
      setMessages((prev) => [...prev, saved]);
      // o núcleo só mostra "armazenando" quando uma ferramenta de memória realmente concluiu
      if (res.actions.some((a) => a.tool === "memory_save" && a.status === "success")) flashOrbState("storing");
    },
    [db, user],
  );

  const resolveInternal = useCallback(
    async (message: ChatMessage, approve: boolean, channel: ConfirmationChannel = "button") => {
      const confirmation = message.metadata?.confirmation;
      if (!db || !user || !confirmation) return;
      const res = await coreClient.resolve(db, confirmation.id, approve, channel);
      if (res.keepPending) {
        await appendAssistant(res);
        return;
      }
      const updated = { ...message.metadata, confirmation: { ...confirmation, status: approve ? ("confirmed" as const) : ("cancelled" as const) } };
      await updateMessageMetadata(db, user.id, message.id, updated);
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, metadata: updated } : m)));
      await appendAssistant(res);
    },
    [db, user, appendAssistant],
  );

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || !db || !user || !conversationId.current || sending) return;
      setSending(true);
      setError(null);
      setOrbState("thinking");
      const startedAt = Date.now();
      try {
        const userMsg = await saveMessage(db, user.id, conversationId.current, "user", content);
        setMessages((prev) => [...prev, userMsg]);

        // "Sim" / "Não" respondem à confirmação pendente mais recente
        const pending = [...messages].reverse().find((m) => m.role === "assistant" && m.metadata?.confirmation?.status === "pending");
        const reply = pending ? parseConfirmationReply(content, "text") : "ambiguous";
        if (pending && reply !== "ambiguous") {
          await resolveInternal(pending, reply === "yes", "text");
        } else {
          const history = messages.filter((m) => m.content.trim()).slice(-10).map((m) => ({ role: m.role === "user" ? ("user" as const) : ("assistant" as const), content: m.content }));
          const res = await coreClient.message(db, content, history);
          const reduce = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
          const plan = dwellPlan(Date.now() - startedAt, res.actions.length > 0, reduce);
          if (plan.thinkMs > 0) await new Promise((r) => setTimeout(r, plan.thinkMs));
          if (plan.executeMs > 0) {
            setOrbState("executing");
            await new Promise((r) => setTimeout(r, plan.executeMs));
            setOrbState("thinking");
          }
          await appendAssistant(res);
        }
      } catch (e) {
        setError(friendlyError(e, "Não consegui enviar essa mensagem. Tente novamente."));
        flashOrbState("error", 2200);
      } finally {
        clearOrbIf("thinking");
        if (hasPending.current) setOrbState("confirming");
        setSending(false);
      }
    },
    [db, user, sending, messages, appendAssistant, resolveInternal],
  );

  const resolveConfirmation = useCallback(
    async (message: ChatMessage, approve: boolean) => {
      if (sending) return;
      setSending(true);
      try {
        await resolveInternal(message, approve);
      } catch (e) {
        setError(friendlyError(e));
      } finally {
        setSending(false);
      }
    },
    [sending, resolveInternal],
  );

  const newConversation = useCallback(async () => {
    if (!db || !user) return;
    try {
      conversationId.current = await startNewConversation(db, user.id);
      setMessages([]);
    } catch (e) {
      setError(friendlyError(e));
    }
  }, [db, user]);

  return { messages, loading, sending, error, send, resolveConfirmation, newConversation, reload: load };
}
