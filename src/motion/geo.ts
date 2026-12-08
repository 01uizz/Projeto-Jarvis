export type MotionKind = "walk" | "run" | "bike" | "car" | "custom";

export interface GeoPoint {
  lat: number;
  lon: number;
  alt?: number | null;
  /** Precisão horizontal em metros (do GPS). */
  acc?: number | null;
  /** Instante em ms desde 1970. */
  t: number;
  speed?: number | null;
  /** Trecho da gravação: muda a cada retomada após pausa; não se soma distância entre trechos diferentes. */
  seg?: number;
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: Pick<GeoPoint, "lat" | "lon">, b: Pick<GeoPoint, "lat" | "lon">): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Velocidade máxima plausível por tipo (m/s): acima disso o ponto é tratado como salto de GPS. */
export const MAX_PLAUSIBLE_SPEED: Record<MotionKind, number> = { walk: 4, run: 10, bike: 20, car: 70, custom: 90 };
export const MAX_ACCURACY_M = 50;
const STOPPED_BELOW = 0.5; // m/s

export function validPoint(p: GeoPoint): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && Number.isFinite(p.t);
}

/** Decide se um ponto novo é aceito em relação ao último aceito. */
export function acceptPoint(prev: GeoPoint | null, p: GeoPoint, kind: MotionKind): { ok: boolean; reason?: string } {
  if (!validPoint(p)) return { ok: false, reason: "invalid" };
  if (p.acc != null && p.acc > MAX_ACCURACY_M) return { ok: false, reason: "low_accuracy" };
  if (!prev) return { ok: true };
  if (p.t <= prev.t) return { ok: false, reason: "out_of_order" };
  const v = haversine(prev, p) / ((p.t - prev.t) / 1000);
  if (v > MAX_PLAUSIBLE_SPEED[kind]) return { ok: false, reason: "gps_jump" };
  return { ok: true };
}

export interface MotionStats {
  distance_m: number;
  /** Tempo total ativo (exclui pausas), em segundos. */
  duration_s: number;
  /** Tempo em movimento (exclui paradas), em segundos. */
  moving_s: number;
  avg_speed_ms: number;
  max_speed_ms: number;
  elevation_gain_m: number;
  /** Ritmo médio em s/km (só caminhada e corrida; nulo para o resto). */
  pace_s_per_km: number | null;
  calories: number | null;
}

const MET: Partial<Record<MotionKind, (speedMs: number) => number>> = {
  walk: (v) => (v < 1.1 ? 2.8 : v < 1.5 ? 3.5 : 4.3),
  run: (v) => (v < 2.2 ? 7 : v < 3.0 ? 9 : v < 3.8 ? 11 : 12.5),
  bike: (v) => (v < 4.5 ? 5.8 : v < 6.7 ? 8 : 10),
};

/** Estatísticas a partir de pontos já aceitos. `pausedMs` = tempo pausado que não conta. Calorias só com o peso informado e só para atividades físicas. */
export function computeStats(points: GeoPoint[], kind: MotionKind, pausedMs = 0, weightKg?: number | null): MotionStats {
  let distance = 0, moving = 0, maxV = 0, gain = 0;
  let lastAlt: number | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || (a.seg ?? 0) !== (b.seg ?? 0)) continue;
    const d = haversine(a, b);
    distance += d;
    const v = d / dt;
    if (v >= STOPPED_BELOW) moving += dt;
    if (v > maxV && v <= MAX_PLAUSIBLE_SPEED[kind]) maxV = v;
  }
  for (const p of points) {
    if (p.alt == null) continue;
    if (lastAlt == null) lastAlt = p.alt;
    else if (p.alt - lastAlt >= 2) { gain += p.alt - lastAlt; lastAlt = p.alt; }
    else if (lastAlt - p.alt >= 2) lastAlt = p.alt;
  }
  const total = points.length > 1 ? Math.max(0, (points[points.length - 1].t - points[0].t - pausedMs) / 1000) : 0;
  const moveS = Math.min(moving, total);
  const avg = moveS > 0 ? distance / moveS : 0;
  const physical = kind === "walk" || kind === "run" || kind === "bike";
  const cal = physical && weightKg && weightKg > 0 && moveS > 0 ? MET[kind]!(avg) * weightKg * (moveS / 3600) : null;
  return {
    distance_m: Math.round(distance * 10) / 10,
    duration_s: Math.round(total),
    moving_s: Math.round(moveS),
    avg_speed_ms: Math.round(avg * 100) / 100,
    max_speed_ms: Math.round(maxV * 100) / 100,
    elevation_gain_m: Math.round(gain * 10) / 10,
    pace_s_per_km: (kind === "walk" || kind === "run") && distance >= 50 && moveS > 0 ? Math.round(moveS / (distance / 1000)) : null,
    calories: cal === null ? null : Math.round(cal),
  };
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

/** Exporta o trajeto em GPX 1.1. */
export function toGpx(name: string, points: GeoPoint[]): string {
  const pts = points
    .map((p) => `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.alt != null ? `<ele>${p.alt.toFixed(1)}</ele>` : ""}<time>${new Date(p.t).toISOString()}</time></trkpt>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="JARVIS Motion" xmlns="http://www.topografix.com/GPX/1/1">\n  <trk>\n    <name>${esc(name)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>\n</gpx>\n`;
}

export function formatPace(sPerKm: number | null): string {
  if (sPerKm == null) return "—";
  return `${Math.floor(sPerKm / 60)}:${String(sPerKm % 60).padStart(2, "0")} /km`;
}
