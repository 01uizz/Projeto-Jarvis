"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/Providers";
import { Badge, Button, Card, EmptyState, Input, Loading, useToast } from "@/components/ui";
import { haversine } from "@/motion/geo";
import { friendlyError } from "@/lib/errors";

interface Place { id: string; name: string; address: string | null; latitude: number; longitude: number; category: string | null; favorite: boolean }

export function PlacesPanel() {
  const { db } = useAuth();
  const toast = useToast();
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [from, setFrom] = useState<{ lat: number; lon: number } | null>(null);

  const load = useCallback(async () => {
    if (!db) return;
    const { data } = await db.from("places").select("*").order("name", { ascending: true });
    setPlaces(((data ?? []) as Array<Record<string, unknown>>).map((r) => ({ ...(r as unknown as Place), favorite: r.favorite === true || r.favorite === 1 })));
  }, [db]);
  useEffect(() => {
    load();
  }, [load]);

  const guard = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await load();
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  };

  const add = () =>
    guard(async () => {
      const la = Number(lat.replace(",", ".")), lo = Number(lon.replace(",", "."));
      if (!name.trim() || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) throw new Error("Informe nome, latitude (-90 a 90) e longitude (-180 a 180).");
      const { error } = await db!.from("places").insert({ user_id: db!.userId, name: name.trim(), address: address.trim() || null, latitude: la, longitude: lo, favorite: false });
      if (error) throw error;
      setName(""); setAddress(""); setLat(""); setLon("");
    });

  const here = () => {
    if (!navigator.geolocation) return toast("Este aparelho não oferece localização no navegador.", "error");
    navigator.geolocation.getCurrentPosition(
      (p) => setFrom({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => toast("Permissão de localização negada ou indisponível.", "error"),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  if (!places) return <Loading />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Locais ficam só na sua conta. As distâncias são em linha reta. Rotas, trânsito e busca de endereços exigem um provedor de mapas, que ainda não está conectado.</p>
      <Card className="space-y-2">
        <h2 className="font-medium">Novo local</h2>
        <Input label="Nome" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Endereço (opcional)" value={address} onChange={(e) => setAddress(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <Input label="Latitude" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
          <Input label="Longitude" inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} />
        </div>
        <Button onClick={add}>Salvar local</Button>
      </Card>
      <Button variant="secondary" onClick={here}>{from ? "Atualizar minha posição" : "Calcular distância a partir de mim"}</Button>
      {places.length === 0 ? <EmptyState title="Nenhum local salvo" /> : [...places].sort((a, b) => Number(b.favorite) - Number(a.favorite)).map((p) => (
        <Card key={p.id} className="space-y-1 !p-3">
          <p className="text-[15px] font-medium">{p.favorite ? "★ " : ""}{p.name}</p>
          {p.address ? <p className="text-xs text-muted">{p.address}</p> : null}
          <p className="text-xs text-muted">{p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}{from ? <> · <Badge>{(haversine(from, { lat: p.latitude, lon: p.longitude }) / 1000).toFixed(2)} km em linha reta</Badge></> : null}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => guard(async () => { await db!.from("places").update({ favorite: !p.favorite }).eq("id", p.id); })}>{p.favorite ? "Desfavoritar" : "Favoritar"}</Button>
            <Button size="sm" variant="secondary" onClick={() => guard(async () => { await db!.from("places").delete().eq("id", p.id); })}>Excluir</Button>
          </div>
        </Card>
      ))}
    </div>
  );
}
