"use client";

import { onNavigate } from "@/lib/navBus";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/Providers";
import { Loading, ErrorState, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import type { IconName } from "@/components/ui/icons";
import { CoreOrb } from "@/features/voice/CoreOrb";
import { useOrbOverride } from "@/features/voice/orbBus";
import { VoiceMode } from "@/features/voice/VoiceMode";
import { spotifyFinish } from "@/integrations/spotify";
import { AgendaView } from "@/features/calendar/AgendaView";
import { ChatView } from "@/features/chat/ChatView";
import { DashboardView } from "@/features/dashboard/DashboardView";
import type { TabId } from "@/features/dashboard/DashboardView";
import { useDueReminders } from "@/features/reminders/useDueReminders";
import { DeviceGate } from "@/android/DeviceGate";
import { DeviceRuntimeProvider } from "@/android/runtime";
import { AutomationRunner } from "@/features/automation/AutomationRunner";
import { AuthScreen } from "@/features/settings/AuthScreen";
import { MoreView } from "@/features/settings/MoreView";
import { TasksView } from "@/features/tasks/TasksView";

const TABS: Array<{ id: TabId; label: string; icon: IconName }> = [
  { id: "inicio", label: "Início", icon: "home" },
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "tarefas", label: "Tarefas", icon: "check" },
  { id: "agenda", label: "Agenda", icon: "calendar" },
  { id: "mais", label: "Mais", icon: "more" },
];

function NavButton({ t, active, onClick, side }: { t: (typeof TABS)[number]; active: boolean; onClick: () => void; side?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={
        side
          ? `flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition ${active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-text"}`
          : `flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${active ? "text-accent" : "text-muted"}`
      }
    >
      <Icon name={t.icon} size={side ? 18 : 22} />
      {t.label}
    </button>
  );
}

function Shell() {
  // O chat é a interface principal; o painel é um toque abaixo. Cada aba recarrega seus dados reais ao abrir.
  const { syncStatus } = useAuth();
  const [tab, setTab] = useState<TabId>("chat");
  useEffect(() => onNavigate((t) => setTab(t.tab)), []);
  const orbOverride = useOrbOverride();
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [chatKey, setChatKey] = useState(0); // recarrega o chat depois da conversa por voz (as falas ficam no histórico)
  useDueReminders();
  const toast = useToast();
  // Volta do login oficial do Spotify (?code=…&state=…): conclui a conexão e limpa o endereço.
  useEffect(() => {
    const q = window.location.search;
    if (!q.includes("state=")) return;
    const params = new URLSearchParams(q);
    if (!params.get("code") && !params.get("error")) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (params.get("error")) return void toast("Conexão com o Spotify cancelada ou recusada.", "error");
    spotifyFinish(q)
      .then((ok) => toast(ok ? "Spotify conectado. Já pode pedir músicas pelo chat." : "Não consegui validar a resposta do Spotify. Tente conectar de novo.", ok ? "success" : "error"))
      .catch((e) => toast(e instanceof Error ? e.message : "Não consegui conectar o Spotify.", "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const online = syncStatus.state !== "offline";
  const syncText = syncStatus.state === "offline" ? "Offline: alterações ficam na fila" : syncStatus.pending > 0 ? `${syncStatus.pending} para sincronizar` : "Tudo salvo";
  return (
    <div className="app-shell">
      <aside className="app-sidebar w-64 shrink-0 flex-col border-r border-border bg-background-2/70 p-3" aria-label="Navegação lateral">
        <div className="flex items-center gap-3 px-2 pb-5 pt-2">
          <CoreOrb state={online ? (orbOverride ?? "idle") : "offline"} onClick={() => setVoiceOpen(true)} label="Falar com o JARVIS" size={30} />
          <span className="text-[15px] font-semibold">JARVIS</span>
        </div>
        <nav className="flex flex-col gap-0.5" aria-label="Seções">
          {TABS.map((t) => (
            <NavButton key={t.id} t={t} active={tab === t.id} onClick={() => setTab(t.id)} side />
          ))}
        </nav>
        <p className="mt-auto flex items-center gap-2 px-3 pb-1 text-xs text-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-success" : "bg-warning"}`} aria-hidden />
          {syncText}
        </p>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1 lg:bg-[radial-gradient(ellipse_70%_45%_at_50%_0%,var(--accent-soft),transparent)]">
          {tab === "chat" ? (
            <ChatView key={chatKey} />
          ) : (
            <div className="mx-auto h-full w-full max-w-3xl lg:max-w-5xl">
              {tab === "inicio" && <DashboardView onNavigate={setTab} />}
              {tab === "tarefas" && <TasksView />}
              {tab === "agenda" && <AgendaView />}
              {tab === "mais" && <MoreView />}
            </div>
          )}
        </main>
        {tab !== "chat" ? (
          <button
            onClick={() => setVoiceOpen(true)}
            aria-label="Falar com o JARVIS"
            className="app-bottomnav fixed bottom-20 right-4 z-40 h-14 w-14 place-items-center rounded-full bg-accent text-accent-contrast shadow-[0_0_1.5rem_var(--accent-soft)]"
          >
            <Icon name="mic" size={24} />
          </button>
        ) : null}
        <nav className="app-bottomnav safe-bottom glass grid-cols-5 border-t border-border" aria-label="Navegação principal">
          {TABS.map((t) => (
            <NavButton key={t.id} t={t} active={tab === t.id} onClick={() => setTab(t.id)} />
          ))}
        </nav>
      </div>
      {voiceOpen ? (
        <VoiceMode
          onClose={() => {
            setVoiceOpen(false);
            setChatKey((k) => k + 1);
          }}
        />
      ) : null}
    </div>
  );
}

export default function Home() {
  const { user, loading, dbError, db } = useAuth();
  if (dbError) {
    return <ErrorState message={`Não consegui abrir o banco de dados local deste aparelho: ${dbError}. Seus dados não foram apagados.`} />;
  }
  if (loading || (user && !db)) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loading label="Iniciando JARVIS" />
      </div>
    );
  }
  if (!user) return <AuthScreen />;
  return (
    <DeviceRuntimeProvider>
      <DeviceGate>
        <AutomationRunner />
        <Shell />
      </DeviceGate>
    </DeviceRuntimeProvider>
  );
}
