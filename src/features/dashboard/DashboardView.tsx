"use client";

import { describeAction, describeActionShort, toolIcon, toolName } from "@/lib/actionLabels";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useAuth } from "@/components/Providers";
import { Badge, Button, Card, ErrorState, Loading } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { CoreOrb } from "@/features/voice/CoreOrb";
import { AUTONOMY_LABELS } from "@/config/theme";
import { friendlyError } from "@/lib/errors";
import { getAutonomy } from "@/services/permissions";
import { checkVoiceSupport } from "@/services/voice";
import type { AutonomyLevel } from "@/types";
import { endOfDay, formatWhen, startOfDay } from "@/utils/datetime";

export type TabId = "inicio" | "chat" | "tarefas" | "agenda" | "mais";

interface DashData {
  name: string | null;
  openTasks: number;
  dueToday: number;
  overdue: number;
  tasks: Array<{ id: string; title: string; due_at: string | null }>;
  events: Array<{ id: string; title: string; starts_at: string }>;
  reminders: Array<{ id: string; message: string; remind_at: string }>;
  unread: number;
  notifications: Array<{ id: string; title: string; body: string | null; created_at: string }>;
  activity: Array<{ id: string; tool: string | null; status: string | null; created_at: string }>;
  autonomy: AutonomyLevel;
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? "Boa madrugada" : h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}


function Section({ title, action, children }: { title: string; action?: { label: string; onClick: () => void }; children: ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-muted">{title}</h2>
        {action ? (
          <button onClick={action.onClick} className="min-h-9 text-xs text-accent">
            {action.label}
          </button>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

export function DashboardView({ onNavigate }: { onNavigate: (tab: TabId) => void }) {
  const { db, user } = useAuth();
  const [data, setData] = useState<DashData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!db || !user) return;
    setError(null);
    const now = new Date();
    const nowIso = now.toISOString();
    const dayStart = startOfDay(now).toISOString();
    const dayEnd = endOfDay(now).toISOString();
    try {
      const [profile, openTasks, dueToday, overdue, tasks, events, reminders, unread, notifications, activity, autonomy] = await Promise.all([
        db.from("profiles").select("display_name, username").eq("id", user.id).maybeSingle(),
        db.from("tasks").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "pending"),
        db.from("tasks").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "pending").gte("due_at", dayStart).lte("due_at", dayEnd),
        db.from("tasks").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "pending").lt("due_at", dayStart),
        db.from("tasks").select("id, title, due_at").eq("user_id", user.id).eq("status", "pending").order("due_at", { ascending: true, nullsFirst: false }).limit(5),
        db.from("calendar_events").select("id, title, starts_at").eq("user_id", user.id).gte("starts_at", nowIso).order("starts_at").limit(4),
        db.from("reminders").select("id, message, remind_at").eq("user_id", user.id).eq("status", "pending").gte("remind_at", nowIso).order("remind_at").limit(4),
        db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
        db.from("notifications").select("id, title, body, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(3),
        db.from("audit_logs").select("id, tool, status, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(5),
        getAutonomy(db, user.id),
      ]);
      const failed = [profile, openTasks, dueToday, overdue, tasks, events, reminders, unread, notifications, activity].find((r) => r.error);
      if (failed?.error) throw failed.error;
      const p = profile.data as { display_name?: string | null; username?: string | null } | null;
      setData({
        name: p?.display_name || p?.username || null,
        openTasks: openTasks.count ?? 0,
        dueToday: dueToday.count ?? 0,
        overdue: overdue.count ?? 0,
        tasks: (tasks.data ?? []) as DashData["tasks"],
        events: (events.data ?? []) as DashData["events"],
        reminders: (reminders.data ?? []) as DashData["reminders"],
        unread: unread.count ?? 0,
        notifications: (notifications.data ?? []) as DashData["notifications"],
        activity: (activity.data ?? []) as DashData["activity"],
        autonomy,
      });
    } catch (e) {
      setError(friendlyError(e, "Não foi possível carregar o painel."));
    }
  }, [db, user]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loading label="Carregando seu dia" />
      </div>
    );
  }

  const voice = checkVoiceSupport();
  const summary: string[] = [];
  if (data.dueToday > 0) summary.push(`${data.dueToday} ${data.dueToday === 1 ? "tarefa" : "tarefas"} para hoje`);
  if (data.overdue > 0) summary.push(`${data.overdue} ${data.overdue === 1 ? "atrasada" : "atrasadas"}`);
  if (data.events.length > 0) summary.push(`próximo evento: ${formatWhen(data.events[0].starts_at).toLowerCase()}`);
  if (data.unread > 0) summary.push(`${data.unread} ${data.unread === 1 ? "notificação nova" : "notificações novas"}`);

  return (
    <div className="h-full space-y-4 overflow-y-auto px-4 pb-6 pt-4">
      <div className="flex justify-center py-3">
        <CoreOrb state="idle" label="Núcleo do JARVIS" size={104} />
      </div>
      <header>
        <p className="text-sm text-muted">{greeting()}</p>
        <h1 className="text-2xl font-semibold">{data.name ?? "Olá"}</h1>
        <p className="mt-1 text-sm text-muted">{summary.length > 0 ? summary.join(" · ") : "Nada urgente por enquanto."}</p>
      </header>

      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => onNavigate("chat")}><Icon name="mic" size={18} />Falar com o JARVIS</Button>
        <Button variant="secondary" onClick={() => onNavigate("tarefas")}>
          <Icon name="plus" size={18} />Nova tarefa
        </Button>
        <Button variant="secondary" onClick={() => onNavigate("agenda")}>
          <Icon name="calendar" size={18} />Agenda e lembretes
        </Button>
        <Button variant="secondary" onClick={() => onNavigate("mais")}>
          <Icon name="more" size={18} />Configurações
        </Button>
      </div>

      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
      <Section title={`Tarefas pendentes (${data.openTasks})`} action={{ label: "Ver todas", onClick: () => onNavigate("tarefas") }}>
        {data.tasks.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma tarefa pendente.</p>
        ) : (
          data.tasks.map((t) => (
            <div key={t.id} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 break-words">{t.title}</span>
              <span className="shrink-0 text-xs text-muted">{t.due_at ? formatWhen(t.due_at) : "sem prazo"}</span>
            </div>
          ))
        )}
      </Section>

      <Section title="Próximos eventos" action={{ label: "Agenda", onClick: () => onNavigate("agenda") }}>
        {data.events.length === 0 ? (
          <p className="text-sm text-muted">Nenhum evento marcado.</p>
        ) : (
          data.events.map((e) => (
            <div key={e.id} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 break-words">{e.title}</span>
              <span className="shrink-0 text-xs text-muted">{formatWhen(e.starts_at)}</span>
            </div>
          ))
        )}
      </Section>

      <Section title="Lembretes" action={{ label: "Gerenciar", onClick: () => onNavigate("agenda") }}>
        {data.reminders.length === 0 ? (
          <p className="text-sm text-muted">Nenhum lembrete pendente.</p>
        ) : (
          data.reminders.map((r) => (
            <div key={r.id} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 break-words">{r.message}</span>
              <span className="shrink-0 text-xs text-muted">{formatWhen(r.remind_at)}</span>
            </div>
          ))
        )}
      </Section>

      <Section title={`Notificações${data.unread ? ` (${data.unread} novas)` : ""}`}>
        {data.notifications.length === 0 ? (
          <p className="text-sm text-muted">Sem notificações.</p>
        ) : (
          data.notifications.map((n) => (
            <div key={n.id} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 break-words">{n.body ?? n.title}</span>
              <span className="shrink-0 text-xs text-muted">{formatWhen(n.created_at)}</span>
            </div>
          ))
        )}
      </Section>

      <Section title="Atividade recente do JARVIS">
        {data.activity.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma ação registrada ainda.</p>
        ) : (
          data.activity.map((a) => (
            <div key={a.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2"><Icon name={toolIcon(a.tool)} size={14} className="shrink-0 text-muted" />{toolName(a.tool)}</span>
              <span className="text-xs text-muted">
                {describeActionShort(a.tool, a.status).text} · {formatWhen(a.created_at)}
              </span>
            </div>
          ))
        )}
      </Section>

      <Section title="Status do JARVIS">
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="success">Dados salvos neste aparelho</Badge>
          <Badge tone="accent">{AUTONOMY_LABELS[data.autonomy].name}</Badge>
          <Badge tone={voice.supported ? "success" : "neutral"}>{voice.supported ? "Voz disponível" : "Voz indisponível"}</Badge>
          <Badge>Avisos com o app fechado: desligados</Badge>
          <Badge>Serviços externos: veja em Mais → Integrações</Badge>
        </div>
        {!voice.supported && voice.reason ? <p className="text-xs text-muted">{voice.reason}</p> : null}
      </Section>
      </div>
    </div>
  );
}
