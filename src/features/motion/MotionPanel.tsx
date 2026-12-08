"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/Providers";
import { Badge, Button, Card, EmptyState, Loading, Select, useToast } from "@/components/ui";
import { formatPace, toGpx } from "@/motion/geo";
import type { MotionKind } from "@/motion/geo";
import { MotionTracker, personalRecords } from "@/motion/tracker";
import type { PersonalRecords } from "@/motion/tracker";
import { friendlyError } from "@/lib/errors";
import { formatWhen } from "@/utils/datetime";

const KINDS: Record<MotionKind, string> = { walk: "Caminhada", run: "Corrida", bike: "Ciclismo", car: "Carro", custom: "Personalizado" };
interface Row { id: string; kind: MotionKind; name: string | null; status: string; started_at: string; distance_m: number; duration_s: number; avg_speed_ms: number }

const km = (m: number) => `${(m / 1000).toFixed(2)} km`;
const hms = (s: number) => `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}min`;

export function MotionPanel() {
  const { db } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [kind, setKind] = useState<MotionKind>("walk");
  const [records, setRecords] = useState<PersonalRecords | null>(null);
  const [interrupted, setInterrupted] = useState<Array<{ id: string }>>([]);

  const load = useCallback(async () => {
    if (!db) return;
    const { data } = await db.from("motion_activities").select("id, kind, name, status, started_at, distance_m, duration_s, avg_speed_ms").order("started_at", { ascending: false }).limit(50);
    setRows((data ?? []) as Row[]);
    setRecords(await personalRecords(db, kind));
    setInterrupted(await new MotionTracker(db).interrupted());
  }, [db, kind]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, "success");
      await load();
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  };

  const exportGpx = async (r: Row) => {
    if (!db) return;
    const pts = await new MotionTracker(db).points_(r.id);
    if (!pts.length) return toast("Esta atividade não tem pontos de GPS.", "error");
    const blob = new Blob([toGpx(r.name ?? KINDS[r.kind], pts)], { type: "application/gpx+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(r.name ?? KINDS[r.kind]).replace(/\W+/g, "_")}.gpx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  if (!rows) return <Loading />;
  return (
    <div className="space-y-4">
      <Card className="space-y-2">
        <Badge tone="danger">GPS nativo aguardando teste no Android real</Badge>
        <p className="text-sm text-muted">A gravação precisa do serviço de localização em primeiro plano do app Android. Neste ambiente o histórico, os recordes e a exportação GPX funcionam sobre os dados já gravados; iniciar um trajeto só é liberado quando o app nativo entregar pontos de GPS. A localização é privada e só fica neste aparelho e na sua conta.</p>
      </Card>

      {interrupted.length > 0 ? (
        <Card className="space-y-2">
          <p className="font-medium">Atividade interrompida encontrada</p>
          {interrupted.map((i) => (
            <div key={i.id} className="flex gap-2">
              <Button size="sm" onClick={() => act(() => new MotionTracker(db!).recover(i.id), "Atividade recuperada.")}>Recuperar</Button>
              <Button size="sm" variant="secondary" onClick={() => act(() => new MotionTracker(db!).discard(i.id), "Atividade descartada.")}>Descartar</Button>
            </div>
          ))}
        </Card>
      ) : null}

      <Select label="Recordes por tipo" value={kind} onChange={(e) => setKind(e.target.value as MotionKind)}>
        {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      {records?.longest_distance_m == null ? <p className="text-sm text-muted">Sem atividades finalizadas deste tipo.</p> : (
        <Card className="!p-3 text-sm">
          <p>Maior distância: {km(records.longest_distance_m)}</p>
          <p>Maior duração: {hms(records.longest_duration_s ?? 0)}</p>
          <p>Melhor velocidade média: {((records.fastest_avg_speed_ms ?? 0) * 3.6).toFixed(1)} km/h ({formatPace(records.fastest_avg_speed_ms ? 1000 / records.fastest_avg_speed_ms : null)})</p>
        </Card>
      )}

      <h2 className="font-medium">Histórico</h2>
      {rows.length === 0 ? <EmptyState title="Nenhuma atividade gravada" /> : rows.map((r) => (
        <Card key={r.id} className="flex items-center justify-between gap-2 !p-3">
          <div className="min-w-0">
            <p className="text-[15px]">{r.name ?? KINDS[r.kind]} <Badge>{r.status}</Badge></p>
            <p className="text-xs text-muted">{formatWhen(r.started_at)} · {km(r.distance_m)} · {hms(r.duration_s)}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => exportGpx(r)}>GPX</Button>
        </Card>
      ))}
    </div>
  );
}
