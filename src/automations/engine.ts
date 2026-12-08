import type { DataClient } from "@/data/client";

export type Trigger =
  | { kind: "schedule"; time: string; days?: number[] } // "HH:MM", dias 1=segunda … 7=domingo (vazio = todos)
  | { kind: "event"; event: string }; // ex.: "task.created", "task.completed", "reminder.due"

export interface Condition {
  /** Campo do evento (ex.: "priority") ou "hour" / "weekday" do momento da execução. */
  field: string;
  op: "eq" | "neq" | "gt" | "lt" | "contains";
  value: string | number | boolean;
}

export interface AutomationAction {
  tool: string;
  params: Record<string, unknown>;
}

export interface Automation {
  id: string;
  name: string;
  trigger: Trigger;
  conditions: Condition[];
  actions: AutomationAction[];
  enabled: boolean;
  last_run_at: string | null;
}

export interface RunOutcome {
  status: "success" | "error" | "denied" | "unavailable" | "pending_confirmation";
  message: string;
}
export type ActionRunner = (tool: string, params: Record<string, unknown>, label: string) => Promise<RunOutcome>;

export const LIMITS = { maxActions: 5, maxRunsPerHour: 6, maxAutomations: 50, catchUpMs: 6 * 3600_000, maxDepth: 1 } as const;

export class AutomationError extends Error {}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateAutomation(a: { name: string; trigger: Trigger; conditions?: Condition[]; actions: AutomationAction[] }, knownTools: (name: string) => boolean): void {
  if (!a.name.trim()) throw new AutomationError("Dê um nome à automação.");
  if (a.trigger.kind === "schedule") {
    if (!TIME_RE.test(a.trigger.time)) throw new AutomationError("Horário inválido (use HH:MM).");
    if (a.trigger.days?.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw new AutomationError("Dia da semana inválido.");
  } else if (a.trigger.kind === "event") {
    if (!/^[a-z_]+\.[a-z_]+$/.test(a.trigger.event)) throw new AutomationError("Evento inválido.");
  } else throw new AutomationError("Gatilho desconhecido.");
  if (!a.actions.length) throw new AutomationError("Inclua ao menos uma ação.");
  if (a.actions.length > LIMITS.maxActions) throw new AutomationError(`No máximo ${LIMITS.maxActions} ações por automação.`);
  for (const act of a.actions) if (!knownTools(act.tool)) throw new AutomationError(`A ação "${act.tool}" não existe.`);
  for (const c of a.conditions ?? []) if (!["eq", "neq", "gt", "lt", "contains"].includes(c.op) || !c.field) throw new AutomationError("Condição inválida.");
}

export function evaluateConditions(conds: Condition[], facts: Record<string, unknown>): boolean {
  return conds.every((c) => {
    const v = facts[c.field];
    if (v === undefined || v === null) return false;
    switch (c.op) {
      case "eq": return v === c.value || String(v) === String(c.value);
      case "neq": return String(v) !== String(c.value);
      case "gt": return Number(v) > Number(c.value);
      case "lt": return Number(v) < Number(c.value);
      case "contains": return String(v).toLowerCase().includes(String(c.value).toLowerCase());
    }
  });
}

/** Horário (local) da última ocorrência prevista até `now`, ou null se hoje não é dia da automação. */
export function lastSlot(trigger: Extract<Trigger, { kind: "schedule" }>, now: Date): Date | null {
  const [h, m] = trigger.time.split(":").map(Number);
  const slot = new Date(now);
  slot.setHours(h, m, 0, 0);
  const weekday = ((now.getDay() + 6) % 7) + 1; // 1=segunda … 7=domingo
  if (trigger.days?.length && !trigger.days.includes(weekday)) return null;
  return slot <= now ? slot : null;
}

export class AutomationEngine {
  constructor(private db: DataClient, private run: ActionRunner, private now: () => Date = () => new Date()) {}

  async list(): Promise<Automation[]> {
    const { data } = await this.db.from("automations").select("*").order("created_at", { ascending: true });
    return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: r.id as string, name: r.name as string, trigger: r.trigger as Trigger, conditions: (r.conditions as Condition[]) ?? [], actions: (r.actions as AutomationAction[]) ?? [], enabled: r.enabled === true, last_run_at: (r.last_run_at as string | null) ?? null,
    }));
  }

  async create(a: { name: string; trigger: Trigger; conditions?: Condition[]; actions: AutomationAction[] }, knownTools: (n: string) => boolean): Promise<string> {
    validateAutomation(a, knownTools);
    if ((await this.list()).length >= LIMITS.maxAutomations) throw new AutomationError("Limite de automações atingido.");
    const { data, error } = await this.db.from("automations").insert({ user_id: this.db.userId, name: a.name.trim(), trigger: a.trigger, conditions: a.conditions ?? [], actions: a.actions, enabled: true }).select("id").single();
    if (error || !data) throw new AutomationError(error?.message ?? "Não consegui criar a automação.");
    return data.id as string;
  }

  async setEnabled(id: string, enabled: boolean) {
    await this.db.from("automations").update({ enabled }).eq("id", id);
  }
  async remove(id: string) {
    await this.db.from("automations").delete().eq("id", id);
  }

  async history(id?: string, limit = 50) {
    let q = this.db.from("automation_runs").select("*").order("started_at", { ascending: false }).limit(limit);
    if (id) q = q.eq("automation_id", id);
    return ((await q).data ?? []) as Array<Record<string, unknown>>;
  }

  private async runsLastHour(id: string): Promise<number> {
    const since = new Date(this.now().getTime() - 3600_000).toISOString();
    const r = await this.db.from("automation_runs").select("id", { count: "exact", head: true }).eq("automation_id", id).gte("started_at", since);
    return r.count ?? 0;
  }

  private async execute(a: Automation, reason: string): Promise<void> {
    const started = this.now().toISOString();
    const results: Array<{ tool: string } & RunOutcome> = [];
    let status = "success";
    for (const act of a.actions) {
      let out: RunOutcome;
      try {
        out = await this.run(act.tool, act.params, `Automação "${a.name}"`);
      } catch (e) {
        out = { status: "error", message: e instanceof Error ? e.message : String(e) };
      }
      results.push({ tool: act.tool, ...out });
      if (out.status !== "success") status = out.status === "pending_confirmation" ? "partial" : "error";
      if (out.status === "error") break; // não segue com ações seguintes depois de uma falha
    }
    await this.db.from("automation_runs").insert({ user_id: this.db.userId, automation_id: a.id, status, result: { reason, results }, started_at: started, finished_at: this.now().toISOString() });
    await this.db.from("automations").update({ last_run_at: started }).eq("id", a.id);
  }

  /** Chamar periodicamente (ex.: a cada minuto e ao abrir o app). Roda cada horário previsto uma vez; recupera atrasos até 6 h. */
  async tick(): Promise<number> {
    const now = this.now();
    let ran = 0;
    for (const a of await this.list()) {
      if (!a.enabled || a.trigger.kind !== "schedule") continue;
      const slot = lastSlot(a.trigger, now);
      if (!slot) continue;
      if (now.getTime() - slot.getTime() > LIMITS.catchUpMs) continue;
      if (a.last_run_at && new Date(a.last_run_at) >= slot) continue;
      const hour = now.getHours(), weekday = ((now.getDay() + 6) % 7) + 1;
      if (!evaluateConditions(a.conditions, { hour, weekday })) continue;
      if ((await this.runsLastHour(a.id)) >= LIMITS.maxRunsPerHour) continue;
      await this.execute(a, `horário ${a.trigger.time}`);
      ran++;
    }
    return ran;
  }

  /** Eventos do app. Eventos gerados por automações (`origin: "automation"`) NÃO disparam outras: evita laços infinitos. */
  async handleEvent(event: string, payload: Record<string, unknown>, origin: "user" | "automation" = "user"): Promise<number> {
    if (origin === "automation") return 0;
    let ran = 0;
    const now = this.now();
    for (const a of await this.list()) {
      if (!a.enabled || a.trigger.kind !== "event" || a.trigger.event !== event) continue;
      const facts = { ...payload, hour: now.getHours(), weekday: ((now.getDay() + 6) % 7) + 1 };
      if (!evaluateConditions(a.conditions, facts)) continue;
      if ((await this.runsLastHour(a.id)) >= LIMITS.maxRunsPerHour) continue;
      await this.execute(a, `evento ${event}`);
      ran++;
    }
    return ran;
  }
}
