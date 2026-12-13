"use client";

import { useState } from "react";
import { Button, useToast } from "@/components/ui";
import { crc16 } from "@/features/finance/brcode";

export const PIX_RE = /(000201[\x21-\x7E]*?6304[0-9A-Fa-f]{4})/;

/** Só trata como Pix um texto que realmente é um BR Code com CRC correto. */
export function isValidPixCode(code: string): boolean {
  return code.startsWith("000201") && code.slice(-8, -4) === "6304" && crc16(code.slice(0, -4)) === code.slice(-4).toUpperCase();
}

/** Cobrança Pix em cartão: copiar o código e (sob demanda) ver o QR, gerado no próprio aparelho. Receber apenas: não paga nada. */
export function PixCard({ code }: { code: string }) {
  const toast = useToast();
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast("Código Pix copiado.", "success");
    } catch {
      toast("Não consegui copiar. Segure no código para selecionar.", "error");
    }
  };
  const showQr = async () => {
    if (qr) return setQr(null);
    setBusy(true);
    try {
      const QR = (await import("qrcode")).default;
      setQr(await QR.toDataURL(code, { margin: 2, width: 280, errorCorrectionLevel: "M", color: { dark: "#0B1220", light: "#FFFFFF" } }));
    } catch {
      toast("Não consegui gerar o QR code.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="my-2 space-y-2 rounded-xl border border-border bg-surface-2 p-3" data-testid="pix-card">
      <p className="text-xs font-medium text-muted">Pix copia e cola</p>
      <code className="block max-h-20 overflow-hidden break-all text-xs text-text">{code}</code>
      <div className="flex flex-wrap gap-2">
        <Button onClick={copy}>Copiar código</Button>
        <Button variant="secondary" onClick={showQr} disabled={busy}>{qr ? "Ocultar QR" : "Mostrar QR code"}</Button>
      </div>
      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt="QR code do Pix" width={220} height={220} className="rounded-lg bg-white" />
      ) : null}
    </div>
  );
}
