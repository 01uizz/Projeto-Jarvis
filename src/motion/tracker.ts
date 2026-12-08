import type { DataClient } from "@/data/client";
import { acceptPoint, computeStats } from "./geo";
import type { GeoPoint, MotionKind, MotionStats } from "./geo";

export type MotionStatus = "recording" | "paused" | "finished" | "discarded";

export class MotionError extends Error {}

/**
 * JARVIS Motion: grava deslocamentos (caminhada, corrida, ciclismo, carro, personalizado) no banco local.
 * Cada ponto é gravado na hora, então uma sessão interrompida (app fechado, bateria) pode ser recuperada.
 * Esta classe NÃO acessa o GPS: quem tem permissão e serviço em primeiro plano (camada nativa) entrega os pontos por `addPoint`.
 */
export class MotionTracker {
  private id: string | null = null;
  private kind: MotionKind = "walk";
  private last: GeoPoint | null = null;
  private seq = 0;
  private status: MotionStatus | null = null;
  private pausedMs = 0;
  private pauseStart: number | null = null;
  private points: GeoPoint[] = [];
  private startedAt = 0;
  private segment = 0;

  constructor(private db: DataClient, private now: () => number = Date.now, private weightKg: () => number | null = () => null) {}

  get activityId() { return this.id; }
  get state() { return this.status; }

  async start(kind: MotionKind, name?: string, deviceId?: string): Promise<string> {
    if (this.status === "recording" || this.status === "paused") throw new MotionError("Já existe uma atividade em andamento.");
    const existing = await this.interrupted();
    if (existing.length) throw new MotionError("Há uma atividade interrompida. Recupere ou descarte antes de iniciar outra.");
    this.startedAt = this.now();
    const { data, error } = await this.db
      .from("motion_activities")
      .insert({ user_id: this.db.userId, kind, name: name ?? null, status: "recording", started_at: new Date(this.startedAt).toISOString(), distance_m: 0, duration_s: 0, moving_s: 0, device_id: deviceId ?? null })
      .select("id")
      .single();
    if (error || !data) throw new MotionError(error?.message ?? "Não consegui iniciar a atividade.");
    this.id = data.id as string;
    this.kind = kind;
    this.status = "recording";
    this.last = null; this.segment = 0; this.seq = 0; this.pausedMs = 0; this.pauseStart = null; this.points = [];
    return this.id;
  }

  /** Entrega um ponto de GPS. Retorna false se foi descartado (impreciso, salto, fora de ordem) ou se está pausado. */
  async addPoint(p: GeoPoint): Promise<boolean> {
    if (this.status !== "recording" || !this.id) return false;
    if (!acceptPoint(this.last, p, this.kind).ok) return false;
    const { error } = await this.db.from("motion_points").insert({
      user_id: this.db.userId, activity_id: this.id, seq: this.seq, segment: this.segment, latitude: p.lat, longitude: p.lon, altitude: p.alt ?? null, accuracy: p.acc ?? null, speed_ms: p.speed ?? null, recorded_at: new Date(p.t).toISOString(),
    });
    if (error) throw new MotionError(error.message);
    this.seq++;
    this.last = p;
    this.points.push({ ...p, seg: this.segment });
    return true;
  }

  live(): MotionStats {
    return computeStats(this.points, this.kind, this.currentPausedMs(), this.weightKg());
  }
  private currentPausedMs() {
    return this.pausedMs + (this.pauseStart !== null ? this.now() - this.pauseStart : 0);
  }

  async pause(): Promise<void> {
    if (this.status !== "recording") throw new MotionError("Não há atividade gravando.");
    this.pauseStart = this.now();
    this.status = "paused";
    await this.save("paused");
  }
  async resume(): Promise<void> {
    if (this.status !== "paused" || this.pauseStart === null) throw new MotionError("A atividade não está pausada.");
    this.pausedMs += this.now() - this.pauseStart;
    this.pauseStart = null;
    this.last = null; // o primeiro ponto depois da pausa não conta distância desde antes dela
    this.segment++;
    this.status = "recording";
    await this.save("recording");
  }

  async finish(): Promise<MotionStats> {
    if ((this.status !== "recording" && this.status !== "paused") || !this.id) throw new MotionError("Não há atividade para finalizar.");
    if (this.status === "paused" && this.pauseStart !== null) { this.pausedMs += this.now() - this.pauseStart; this.pauseStart = null; }
    const stats = computeStats(this.points, this.kind, this.pausedMs, this.weightKg());
    await this.save("finished", stats);
    this.status = "finished";
    return stats;
  }

  private async save(status: MotionStatus, stats?: MotionStats) {
    const s = stats ?? computeStats(this.points, this.kind, this.currentPausedMs(), this.weightKg());
    const patch: Record<string, unknown> = { status, distance_m: s.distance_m, duration_s: s.duration_s, moving_s: s.moving_s, avg_speed_ms: s.avg_speed_ms, max_speed_ms: s.max_speed_ms, elevation_gain_m: s.elevation_gain_m, calories: s.calories };
    if (status === "finished") patch.ended_at = new Date(this.now()).toISOString();
    const { error } = await this.db.from("motion_activities").update(patch).eq("id", this.id!);
    if (error) throw new MotionError(error.message);
  }

  /** Atividades que ficaram "gravando"/"pausadas" no banco sem este tracker as estar conduzindo (app fechado). */
  async interrupted(): Promise<Array<{ id: string; kind: MotionKind; started_at: string }>> {
    const { data } = await this.db.from("motion_activities").select("id, kind, started_at, status").in("status", ["recording", "paused"]);
    return ((data ?? []) as Array<{ id: string; kind: MotionKind; started_at: string }>).filter((a) => a.id !== this.id);
  }

  /** Fecha uma atividade interrompida usando os pontos já gravados. Nada é inventado: só o que foi gravado conta. */
  async recover(activityId: string): Promise<MotionStats> {
    const act = await this.db.from("motion_activities").select("id, kind, status").eq("id", activityId).single();
    if (act.error || !act.data) throw new MotionError("Atividade não encontrada.");
    const rows = await this.db.from("motion_points").select("latitude, longitude, altitude, accuracy, segment, recorded_at").eq("activity_id", activityId).order("seq", { ascending: true });
    const pts: GeoPoint[] = ((rows.data ?? []) as Array<Record<string, unknown>>).map((r) => ({ lat: r.latitude as number, lon: r.longitude as number, alt: r.altitude as number | null, acc: r.accuracy as number | null, seg: (r.segment as number | null) ?? 0, t: Date.parse(r.recorded_at as string) }));
    const kind = act.data.kind as MotionKind;
    const stats = computeStats(pts, kind, 0, this.weightKg());
    const end = pts.length ? new Date(pts[pts.length - 1].t).toISOString() : new Date(this.now()).toISOString();
    const { error } = await this.db.from("motion_activities").update({ status: "finished", ended_at: end, distance_m: stats.distance_m, duration_s: stats.duration_s, moving_s: stats.moving_s, avg_speed_ms: stats.avg_speed_ms, max_speed_ms: stats.max_speed_ms, elevation_gain_m: stats.elevation_gain_m, calories: stats.calories, metadata: { recovered: true } }).eq("id", activityId);
    if (error) throw new MotionError(error.message);
    return stats;
  }

  async discard(activityId: string): Promise<void> {
    await this.db.from("motion_activities").update({ status: "discarded" }).eq("id", activityId);
    if (this.id === activityId) { this.status = "discarded"; this.id = null; }
  }

  async points_(activityId: string): Promise<GeoPoint[]> {
    const rows = await this.db.from("motion_points").select("latitude, longitude, altitude, accuracy, segment, recorded_at").eq("activity_id", activityId).order("seq", { ascending: true });
    return ((rows.data ?? []) as Array<Record<string, unknown>>).map((r) => ({ lat: r.latitude as number, lon: r.longitude as number, alt: r.altitude as number | null, acc: r.accuracy as number | null, seg: (r.segment as number | null) ?? 0, t: Date.parse(r.recorded_at as string) }));
  }
}

export interface PersonalRecords {
  longest_distance_m: number | null;
  longest_duration_s: number | null;
  fastest_avg_speed_ms: number | null;
}

/** Recordes por tipo, só de atividades finalizadas. */
export async function personalRecords(db: DataClient, kind: MotionKind): Promise<PersonalRecords> {
  const { data } = await db.from("motion_activities").select("distance_m, duration_s, avg_speed_ms").eq("kind", kind).eq("status", "finished");
  const rows = (data ?? []) as Array<{ distance_m: number; duration_s: number; avg_speed_ms: number }>;
  if (!rows.length) return { longest_distance_m: null, longest_duration_s: null, fastest_avg_speed_ms: null };
  return {
    longest_distance_m: Math.max(...rows.map((r) => r.distance_m)),
    longest_duration_s: Math.max(...rows.map((r) => r.duration_s)),
    fastest_avg_speed_ms: Math.max(...rows.map((r) => r.avg_speed_ms)),
  };
}
