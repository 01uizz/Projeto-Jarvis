import { openNodeDatabase } from "../server/db/nodeSqlite";
import { MIGRATIONS } from "../src/data/migrations";
import { migrate } from "../src/data/migrate";
import { DataClient } from "../src/data/client";
import { acceptPoint, computeStats, formatPace, haversine, toGpx } from "../src/motion/geo";
import type { GeoPoint } from "../src/motion/geo";
import { MotionTracker, personalRecords } from "../src/motion/tracker";

let fails = 0, n = 0;
function ok(c: unknown, m: string) { n++; if (!c) { fails++; console.error("FALHA:", m); } else console.log("ok  ", m); }

// ~1,11 m por 1e-5 grau de latitude
const walk = (steps: number, t0 = 1_700_000_000_000, stepM = 1.4): GeoPoint[] =>
  Array.from({ length: steps }, (_, i) => ({ lat: -23.55 + (i * stepM) / 111_195, lon: -46.63, alt: 760 + (i % 20 < 10 ? i % 20 : 20 - (i % 20)) , acc: 5, t: t0 + i * 1000 }));

async function main() {
  ok(Math.abs(haversine({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }) - 111_195) < 50, "haversine: 1° de latitude ≈ 111,2 km");
  ok(haversine({ lat: -23.55, lon: -46.63 }, { lat: -23.55, lon: -46.63 }) === 0, "haversine: mesmo ponto = 0");

  const base: GeoPoint = { lat: -23.55, lon: -46.63, t: 1000, acc: 5 };
  ok(!acceptPoint(null, { ...base, acc: 120 }, "walk").ok, "ponto impreciso é descartado");
  ok(!acceptPoint(base, { lat: -23.56, lon: -46.63, t: 2000, acc: 5 }, "walk").ok, "salto de GPS (1 km em 1 s) é descartado");
  ok(acceptPoint(base, { lat: -23.56, lon: -46.63, t: 2000, acc: 5 }, "car").ok === false, "mesmo 1 km/s é impossível para carro (70 m/s)");
  ok(!acceptPoint(base, { ...base, t: 500 }, "walk").ok, "ponto fora de ordem é descartado");
  ok(!acceptPoint(null, { lat: 95, lon: 0, t: 1 }, "walk").ok, "coordenada inválida é descartada");

  const pts = walk(601); // 10 min a 1,4 m/s ≈ 840 m
  const st = computeStats(pts, "walk", 0, 70);
  ok(Math.abs(st.distance_m - 840) < 5, `distância ≈ 840 m (${st.distance_m})`);
  ok(st.duration_s === 600 && st.moving_s === 600, "duração e tempo em movimento");
  ok(Math.abs(st.avg_speed_ms - 1.4) < 0.02, "velocidade média ≈ 1,4 m/s");
  ok(st.pace_s_per_km !== null && Math.abs(st.pace_s_per_km - 714) < 8 && formatPace(st.pace_s_per_km).includes("/km"), `ritmo ≈ 11:54 /km (${formatPace(st.pace_s_per_km)})`);
  ok(st.calories !== null && st.calories > 20 && st.calories < 80, `calorias de caminhada plausíveis (${st.calories})`);
  ok(computeStats(pts, "walk", 0, null).calories === null, "sem peso informado não inventa calorias");
  ok(computeStats(pts, "car", 0, 70).calories === null && computeStats(pts, "car", 0, 70).pace_s_per_km === null, "carro: sem calorias e sem ritmo");
  ok(st.elevation_gain_m > 0, "ganho de elevação com suavização");
  const stopped = [...pts.slice(0, 100), ...pts.slice(100, 200).map((p, i) => ({ ...p, lat: pts[99].lat, lat_: i }))] as GeoPoint[];
  const stp = computeStats(stopped, "walk", 0, null);
  ok(stp.moving_s < stp.duration_s, "parado não conta como tempo em movimento");
  ok(computeStats(pts, "walk", 120_000, null).duration_s === 480, "pausa é descontada da duração");

  const gpx = toGpx("Teste <&>", pts.slice(0, 3));
  ok(gpx.includes("<trkpt") && gpx.includes("Teste &lt;&amp;&gt;") && (gpx.match(/<trkpt/g) ?? []).length === 3, "GPX válido e com escape");

  // tracker com SQLite real
  const db = openNodeDatabase();
  await migrate(db, MIGRATIONS);
  let g = 0;
  let clock = 1_700_000_000_000;
  const client = new DataClient(db, { userId: () => "u1", deviceId: () => "d1", uuid: () => `m-${++g}` });
  const tr = new MotionTracker(client, () => clock, () => 70);
  await tr.start("walk", "Caminhada teste");
  let accepted = 0;
  for (const p of walk(121, clock)) { clock = p.t; if (await tr.addPoint(p)) accepted++; }
  ok(accepted === 121, "121 pontos aceitos e gravados");
  ok(!(await tr.addPoint({ lat: -23.5, lon: -46.63, t: clock + 1000, acc: 5 })), "salto durante a gravação é recusado");
  await tr.pause();
  clock += 60_000;
  ok(!(await tr.addPoint({ lat: -23.55, lon: -46.63, t: clock, acc: 5 })), "pausado não aceita pontos");
  await tr.resume();
  const after = walk(61, clock + 1000);
  for (const p of after) { clock = p.t; await tr.addPoint({ ...p, lat: p.lat - 0.0001 }); }
  const fin = await tr.finish();
  ok(fin.distance_m > 200 && fin.distance_m < 300, `distância total plausível sem contar a pausa (${fin.distance_m})`);
  const saved = await client.from("motion_activities").select("status, distance_m, ended_at").eq("id", tr.activityId!).single();
  ok(saved.data?.status === "finished" && saved.data?.distance_m === fin.distance_m && saved.data?.ended_at, "atividade finalizada gravada no banco");
  const outbox = await db.get<{ n: number }>("SELECT COUNT(*) n FROM sync_outbox WHERE table_name = 'motion_points'");
  ok((outbox?.n ?? 0) >= 182, "pontos entram na fila de sincronização");

  // sessão interrompida e recuperada
  const tr2 = new MotionTracker(client, () => clock, () => null);
  await tr2.start("run");
  for (const p of walk(31, clock + 5000, 3)) await tr2.addPoint(p);
  const tr3 = new MotionTracker(client, () => clock, () => null); // "app reiniciou"
  const int = await tr3.interrupted();
  ok(int.length === 1 && int[0].kind === "run", "sessão interrompida é detectada");
  let blocked = false;
  try { await tr3.start("walk"); } catch { blocked = true; }
  ok(blocked, "não inicia outra atividade antes de resolver a interrompida");
  const rec = await tr3.recover(int[0].id);
  ok(rec.distance_m > 80, `recuperação usa só os pontos gravados (${rec.distance_m} m)`);
  const recRow = await client.from("motion_activities").select("status, metadata").eq("id", int[0].id).single();
  ok(recRow.data?.status === "finished" && (recRow.data?.metadata as { recovered?: boolean })?.recovered === true, "atividade marcada como recuperada");
  ok((await tr3.interrupted()).length === 0, "nada mais interrompido");

  // recordes
  const rc = await personalRecords(client, "walk");
  ok(rc.longest_distance_m === fin.distance_m, "recorde de distância da caminhada");
  ok((await personalRecords(client, "bike")).longest_distance_m === null, "sem atividades = sem recorde (nada inventado)");

  // descartar
  await tr3.start("custom");
  const did = tr3.activityId!;
  await tr3.discard(did);
  ok((await tr3.interrupted()).length === 0, "atividade descartada não aparece como interrompida");

  await db.close();
  console.log(`\n${n - fails}/${n} verificações passaram`);
  if (fails) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
