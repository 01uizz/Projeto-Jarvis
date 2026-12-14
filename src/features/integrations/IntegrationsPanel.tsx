"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Input, Modal, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { getAiKey } from "@/ai/config";
import { AIConnectionPanel } from "@/features/ai/AIConnectionPanel";
import { serverCall } from "@/integrations/serverApi";
import { buildCatalog, STATUS_LABEL } from "@/integrations/catalog";
import type { IntegrationCard, IntegrationId, IntegrationStatus } from "@/integrations/catalog";
import { WhatsAppBody } from "./WhatsAppPanel";
import type { WaState } from "./WhatsAppPanel";
import { getSpotifyClientId, setSpotifyClientId, spotifyAuthUrl, spotifyConnected, spotifyDisconnect, spotifyRedirectUri } from "@/integrations/spotify";

const PILL: Record<IntegrationStatus, string> = {
  connected: "border-success/40 bg-success/10 text-success",
  partial: "border-warning/40 bg-warning/10 text-warning",
  disconnected: "border-border bg-surface-2 text-muted",
};

function StatusPill({ status, text }: { status: IntegrationStatus; text: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${PILL[status]}`} data-status={status}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {text}
    </span>
  );
}

function ServiceCard({ card, onOpen }: { card: IntegrationCard; onOpen: () => void }) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" data-testid={`integration-${card.id}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Icon name={card.icon} size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-tight">{card.name}</h3>
          <div className="mt-1.5">
            <StatusPill status={card.status} text={card.statusText} />
          </div>
        </div>
      </div>
      <div>
        <p className="text-xs font-medium text-muted">O JARVIS passa a poder</p>
        <ul className="mt-1.5 space-y-1 text-sm">
          {card.can.map((c) => (
            <li key={c} className="flex gap-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" aria-hidden />
              <span>{c}</span>
            </li>
          ))}
        </ul>
      </div>
      {card.missing ? (
        <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs leading-relaxed text-muted">
          <strong className="font-medium text-text">O que falta: </strong>
          {card.missing}
        </p>
      ) : null}
      <Button className="mt-auto w-full" variant={card.status === "connected" || !card.built ? "secondary" : "primary"} onClick={onOpen}>
        {card.action}
      </Button>
    </article>
  );
}

function SpotifyFlow({ connected, onChange, onClose }: { connected: boolean; onChange: () => void; onClose: () => void }) {
  const toast = useToast();
  const [cid, setCid] = useState(getSpotifyClientId());
  const [confirm, setConfirm] = useState(false);
  const go = async () => {
    try {
      setSpotifyClientId(cid);
      window.location.href = await spotifyAuthUrl();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Não foi possível iniciar a conexão.", "error");
    }
  };
  if (connected) {
    return (
      <div className="space-y-3 text-sm">
        <p>O Spotify está conectado neste aparelho. Você pode pedir “toque…”, “pause” e “próxima”.</p>
        <Button variant="secondary" onClick={() => { spotifyDisconnect(); onChange(); toast("Spotify desconectado deste aparelho.", "success"); onClose(); }}>Desconectar</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">Você será levado ao site oficial do Spotify para autorizar. O JARVIS só recebe permissão para controlar a reprodução e <strong className="text-text">nunca vê a sua senha</strong>.</p>
      <ol className="list-decimal space-y-1.5 pl-5 text-muted">
        <li>Crie um app grátis em developer.spotify.com/dashboard.</li>
        <li>Em <em>Redirect URIs</em>, adicione este endereço e salve:</li>
      </ol>
      <code className="block break-all rounded-lg bg-surface-2 px-3 py-2 text-xs text-text">{typeof window !== "undefined" ? spotifyRedirectUri() : ""}</code>
      <ol className="list-decimal space-y-1.5 pl-5 text-muted" start={3}>
        <li>Em <em>User Management</em>, inclua o seu usuário do Spotify.</li>
        <li>Cole abaixo o Client ID do app.</li>
      </ol>
      <Input label="Client ID do seu app Spotify" value={cid} onChange={(e) => setCid(e.target.value)} autoComplete="off" autoCapitalize="none" />
      {confirm ? (
        <div className="space-y-2 rounded-xl border border-accent/50 bg-surface-2 p-3">
          <p>Abrir o login oficial do Spotify agora?</p>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirm(false)}>Agora não</Button>
            <Button className="flex-1" onClick={go}>Sim, abrir o Spotify</Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setConfirm(true)} disabled={!cid.trim()}>Conectar com o Spotify</Button>
      )}
      <p className="text-xs text-muted">Ainda não foi testado com o Spotify de verdade: depende do seu Client ID e de uma conta Premium.</p>
    </div>
  );
}

function PixDetails() {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p><strong className="text-text">Funciona agora:</strong> peça “gere um Pix de R$ 30” e o JARVIS cria uma cobrança copia e cola (padrão do Banco Central) com QR code, para você receber. Para fixar a sua chave, diga “guarde que minha chave Pix é …”.</p>
      <p><strong className="text-text">Não conectado:</strong> pagar um Pix pelo JARVIS. Isso exige um banco ou provedor de pagamentos autorizado, e a decisão é sua. Enquanto isso, nenhum pagamento é feito e o JARVIS nunca pede senha, PIN nem códigos de banco.</p>
    </div>
  );
}

function NotBuilt({ card }: { card: IntegrationCard }) {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p><strong className="text-text">Estado:</strong> ainda não foi construído no JARVIS. Por isso não existe botão de conectar: ele não faria nada de verdade.</p>
      <p><strong className="text-text">Como vai funcionar:</strong> {card.how}</p>
      <p><strong className="text-text">O que falta:</strong> {card.missing}</p>
      <p>Quando essa integração for construída, o JARVIS vai mostrar a tela de autorização do próprio serviço aqui dentro, pedir a sua confirmação antes de qualquer ação e permitir revogar a qualquer momento.</p>
    </div>
  );
}

/** Estado REAL de cada integração. Senhas de contas nunca são pedidas nem guardadas: só login oficial (OAuth) ou chaves/tokens que você controla. */
export function IntegrationsPanel() {
  const [wa, setWa] = useState<WaState>("checking");
  const [autoReply, setAutoReply] = useState(false);
  const [spot, setSpot] = useState(spotifyConnected());
  const [hasKey, setHasKey] = useState(!!getAiKey());
  const [open, setOpen] = useState<IntegrationId | null>(null);

  useEffect(() => {
    serverCall<{ whatsapp?: { configured?: boolean; owner?: boolean; autoReply?: boolean } }>("GET", "/connectors/status").then((r) => {
      if (!r || !r.ok) return setWa("noserver");
      const w = r.json.whatsapp;
      setWa(w?.configured ? "ready" : w && w.owner === false ? "notowner" : "unconfigured");
      setAutoReply(!!w?.autoReply);
    });
  }, []);

  const cards = useMemo(() => buildCatalog({ aiKey: hasKey, wa, waAutoReply: autoReply, spotifyConnected: spot }), [hasKey, wa, autoReply, spot]);
  const current = cards.find((c) => c.id === open) ?? null;
  const close = () => {
    setOpen(null);
    setHasKey(!!getAiKey());
  };
  const connectedCount = cards.filter((c) => c.status === "connected").length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><Icon name="shield" size={20} /></span>
          <div>
            <p className="text-sm font-medium">{connectedCount} de {cards.length} serviços conectados</p>
            <p className="mt-1 text-sm text-muted">O JARVIS <strong className="text-text">nunca pede nem guarda a senha</strong> das suas contas. Ele usa o login oficial de cada serviço ou uma chave que você controla e pode revogar. Toda ação sensível pede o seu “sim” antes.</p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {cards.map((c) => (
          <ServiceCard key={c.id} card={c} onOpen={() => setOpen(c.id)} />
        ))}
      </div>

      <Modal open={!!current} title={current ? current.name : ""} onClose={close}>
        {current?.id === "whatsapp" ? <WhatsAppBody state={wa} onChanged={setAutoReply} /> : null}
        {current?.id === "spotify" ? <SpotifyFlow connected={spot} onChange={() => setSpot(spotifyConnected())} onClose={close} /> : null}
        {current?.id === "anthropic" ? <AIConnectionPanel /> : null}
        {current?.id === "pix" ? <PixDetails /> : null}
        {current && !current.built ? <NotBuilt card={current} /> : null}
      </Modal>
      <p className="px-1 text-xs text-muted">Estados: <strong>{STATUS_LABEL.connected}</strong> = funcionando; <strong>{STATUS_LABEL.partial}</strong> = parte funciona e o cartão diz o que falta; <strong>{STATUS_LABEL.disconnected}</strong> = nada é lido nem enviado.</p>
    </div>
  );
}
