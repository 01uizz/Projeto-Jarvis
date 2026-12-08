"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/Providers";
import { Badge, Button, Card, EmptyState, Input, Loading, Select, Switch, useToast } from "@/components/ui";
import { AutomationEngine } from "@/automations/engine";
import type { Automation } from "@/automations/engine";
import { coreClient } from "@/core/coreClient";
import { getTool } from "@/features/agent/tools";
import { friendlyError } from "@/lib/errors";
import { formatWhen } from "@/utils/datetime";

const ACTIONS = [
  { id: "create_task", label: "Criar tarefa", field: "Título da tarefa" },
  { id: "device_notify", label: "Notificar no Android", field: "Texto da notificação" },
] as const;

export function makeEngine(db: Parameters<typeof coreClient.runAutomationAction>[0]) {
  return new AutomationEngine(db, (tool, params, label) => coreClient.runAutomationAction(db, tool, params, label));
}

export function AutomationPanel() {
  const { db } = useAuth();
  const toast = useToast();
  const engine = useMemo(() => (db ? makeEngine(db) : null), [db]);
  const [list, setList] = useState<Automation[] | null>(null);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);
  const [name, setName] = useState("");
  const [time, setTime] = useState("08:00");
  const [action, setAction] = useState<(typeof ACTIONS)[number]["id"]>("create_task");
  const [text, setText] = useState("");

  const load = useCallback(async () => {
    if (!engine) return;
    setList(await engine.list());
    setRuns(await engine.history(undefined, 10));
  }, [engine]);
  useEffect(() => {
    load();
  }, [load]);

  const guard = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok, "success");
      await load();
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  };

  const create = () =>
    guard(async () => {
      if (!engine) return;
      const params = action === "create_task" ? { title: text } : { title: "JARVIS", body: text };
      if (!text.trim()) throw new Error("Escreva o texto da ação.");
      await engine.create({ name, trigger: { kind: "schedule", time }, actions: [{ tool: action, params }] }, (n) => Boolean(getTool(n)));
      setName(""); setText("");
    }, "Automação criada.");

  if (!list) return <Loading />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Automações rodam com o app aberto (ou ao abrir, recuperando até 6 h de atraso). Passam pelas mesmas permissões e confirmações do chat; ações de alto risco ficam aguardando a sua confirmação. Limite de 6 execuções por hora cada.</p>
      <Card className="space-y-2">
        <h2 className="font-medium">Nova automação diária</h2>
        <Input label="Nome" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Horário" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        <Select label="Ação" value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
          {ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </Select>
        <Input label={ACTIONS.find((a) => a.id === action)!.field} value={text} onChange={(e) => setText(e.target.value)} />
        <Button onClick={create}>Criar</Button>
      </Card>

      {list.length === 0 ? <EmptyState title="Nenhuma automação" /> : list.map((a) => (
        <Card key={a.id} className="space-y-1 !p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[15px] font-medium">{a.name}</p>
              <p className="text-xs text-muted">{a.trigger.kind === "schedule" ? `Todo dia às ${a.trigger.time}` : `Evento ${a.trigger.event}`} · {a.actions.map((x) => x.tool).join(", ")}{a.last_run_at ? ` · última: ${formatWhen(a.last_run_at)}` : ""}</p>
            </div>
            <Switch checked={a.enabled} onChange={(v) => guard(() => engine!.setEnabled(a.id, v))} label={`Ativar ${a.name}`} />
          </div>
          <Button size="sm" variant="secondary" onClick={() => guard(() => engine!.remove(a.id), "Automação removida.")}>Excluir</Button>
        </Card>
      ))}

      <h2 className="font-medium">Últimas execuções</h2>
      {runs.length === 0 ? <p className="text-sm text-muted">Nada executado ainda.</p> : runs.map((r) => (
        <Card key={String(r.id)} className="flex items-center justify-between !p-3 text-sm">
          <span>{formatWhen(String(r.started_at))}</span>
          <Badge tone={r.status === "success" ? "success" : r.status === "partial" ? "neutral" : "danger"}>{String(r.status)}</Badge>
        </Card>
      ))}
    </div>
  );
}
