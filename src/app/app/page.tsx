"use client";

import { useState } from "react";
import { useAuth } from "@/components/Providers";
import { Loading, ErrorState } from "@/components/ui";
import { CoreOrb } from "@/features/voice/CoreOrb";
import { VoiceMode } from "@/features/voice/VoiceMode";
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

const TABS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: "inicio", label: "Início", icon: "◎" },
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "tarefas", label: "Tarefas", icon: "✓" },
  { id: "agenda", label: "Agenda", icon: "📅" },
  { id: "mais", label: "Mais", icon: "⋯" },
];

function NavButton({ t, active, onClick, side }: { t: (typeof TABS)[number]; active: boolean; onClick: () => void; side?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={
        side
          ? `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition ${active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-text"}`
          : `flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] transition ${active ? "text-accent" : "text-muted"}`
      }
    >
      <span className={side ? "w-6 text-center text-lg leading-none" : "text-lg leading-none"} aria-hidden>
        {t.icon}
      </span>
      {t.label}
    </button>
  );
}

function Shell() {
  // O chat é a interface principal; o painel é um toque abaixo. Cada aba recarrega seus dados reais ao abrir.
  const { syncStatus } = useAuth();
  const [tab, setTab] = useState<TabId>("chat");
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [chatKey, setChatKey] = useState(0); // recarrega o chat depois da conversa por voz (as falas ficam no histórico)
  useDueReminders();
  const online = syncStatus.state !== "offline";
  return (
    <div className="app-shell">
      <aside className="app-sidebar w-60 shrink-0 flex-col gap-1 border-r border-border bg-surface/80 p-3" aria-label="Navegação lateral">
        <div className="mb-4 flex items-center gap-3 px-2 pt-2">
          <CoreOrb state={online ? "idle" : "offline"} onClick={() => setVoiceOpen(true)} label="Falar com o JARVIS" />
        </div>
        <p className="px-3 pb-2 font-display text-sm tracking-[0.3em] text-muted">JARVIS</p>
        {TABS.map((t) => (
          <NavButton key={t.id} t={t} active={tab === t.id} onClick={() => setTab(t.id)} side />
        ))}
        <p className="mt-auto px-3 text-xs text-muted">{syncStatus.state === "offline" ? "Offline: alterações ficam na fila" : syncStatus.pending > 0 ? `${syncStatus.pending} para sincronizar` : "Sincronizado"}</p>
      </aside>
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col md:max-w-3xl">
        <main className="min-h-0 flex-1">
          {tab === "inicio" && <DashboardView onNavigate={setTab} />}
          {tab === "chat" && <ChatView key={chatKey} />}
          {tab === "tarefas" && <TasksView />}
          {tab === "agenda" && <AgendaView />}
          {tab === "mais" && <MoreView />}
        </main>
        <button
          onClick={() => setVoiceOpen(true)}
          aria-label="Falar com o JARVIS"
          className="app-bottomnav fixed bottom-20 right-4 z-40 h-14 w-14 place-items-center rounded-full bg-accent text-2xl text-accent-contrast shadow-[0_0_1.5rem_var(--accent-soft)]"
        >
          <span aria-hidden>🎙</span>
        </button>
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
