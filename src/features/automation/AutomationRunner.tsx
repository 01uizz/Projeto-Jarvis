"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/Providers";
import { makeEngine } from "./AutomationPanel";

/** Dispara os horários das automações: ao abrir, a cada minuto e ao voltar para o app. Não renderiza nada. */
export function AutomationRunner() {
  const { db } = useAuth();
  useEffect(() => {
    if (!db) return;
    const engine = makeEngine(db);
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await engine.tick();
      } catch (e) {
        console.error("[JARVIS] automações", e);
      } finally {
        busy = false;
      }
    };
    void tick();
    const t = setInterval(tick, 60_000);
    const vis = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [db]);
  return null;
}
