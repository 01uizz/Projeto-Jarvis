"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Card, Input, useToast } from "@/components/ui";
import { getAiKey } from "@/ai/config";
import { getServerUrl } from "@/auth/serverConfig";
import { loadSession } from "@/auth/authClient";
import { getSpotifyClientId, setSpotifyClientId, spotifyAuthUrl, spotifyConnected, spotifyDisconnect, spotifyRedirectUri } from "@/integrations/spotify";

type Tone = "neutral" | "accent" | "success" | "danger";
function Row({ title, badge, tone, children }: { title: string; badge: string; tone: Tone; children: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">{title}</h3>
        <Badge tone={tone}>{badge}</Badge>
      </div>
      <div className="space-y-2 text-sm text-muted">{children}</div>
    </Card>
  );
}

/** Estado REAL de cada integração. Nada aparece como conectado sem estar. Senhas de contas nunca são pedidas nem guardadas: só login oficial (OAuth) ou chaves/tokens. */
export function IntegrationsPanel() {
  const toast = useToast();
  const [wa, setWa] = useState<"checking" | "none" | "ready">("checking");
  const [autoReply, setAutoReply] = useState(false);
  const [cid, setCid] = useState(getSpotifyClientId());
  const [spot, setSpot] = useState(spotifyConnected());
  const hasKey = !!getAiKey();

  useEffect(() => {
    const base = getServerUrl();
    const s = loadSession();
    if (!base || !s || s.local || !s.access) return setWa("none");
    fetch(`${base}/connectors/status`, { headers: { authorization: `Bearer ${s.access}` }, signal: AbortSignal.timeout(5000) })
      .then((r) => r.json())
      .then((j: { whatsapp?: { configured?: boolean; autoReply?: boolean } }) => {
        setWa(j.whatsapp?.configured ? "ready" : "none");
        setAutoReply(!!j.whatsapp?.autoReply);
      })
      .catch(() => setWa("none"));
  }, []);

  const connectSpotify = async () => {
    try {
      setSpotifyClientId(cid);
      window.location.href = await spotifyAuthUrl();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Não foi possível iniciar a conexão.", "error");
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Aqui está o estado real de cada serviço. O JARVIS <strong>nunca pede nem guarda a senha</strong> das suas contas: ele usa o login oficial do serviço (você autoriza no site dele) ou uma chave/token que você controla e pode revogar. Toda ação sensível pede a sua confirmação.
      </p>

      <Row title="Conversa livre (IA)" badge={hasKey ? "Funciona" : "Falta a chave"} tone={hasKey ? "success" : "neutral"}>
        <p>{hasKey ? "Conectada com a sua chave da Anthropic, guardada só neste aparelho." : "Precisa da sua chave de API da Anthropic. Configure em Mais → IA e autonomia → Conexão com a IA."} Sem a chave, tarefas, lembretes e anotações continuam funcionando.</p>
      </Row>

      <Row title="WhatsApp" badge={wa === "ready" ? "Conectado (servidor)" : "Parcial"} tone={wa === "ready" ? "success" : "accent"}>
        {wa === "ready" ? (
          <p>O servidor tem a API oficial do WhatsApp Business configurada: o JARVIS envia de verdade, com a sua confirmação. Resposta automática: {autoReply ? "ligada (só para números que você autorizou)" : "desligada"}.</p>
        ) : (
          <>
            <p><strong>Funciona agora:</strong> “mande uma mensagem para a Maria dizendo…” prepara o WhatsApp com o texto pronto; você toca em enviar. O JARVIS avisa que ainda não enviou.</p>
            <p><strong>Depende de você:</strong> envio automático e resposta automática exigem um servidor hospedado e uma conta WhatsApp Business (API oficial da Meta). O código do servidor já está pronto; faltam essas credenciais e a hospedagem. Não foi testado contra a Meta real.</p>
          </>
        )}
        <p>Ative “Mensagens” em Mais → Permissões para o JARVIS poder preparar/enviar.</p>
      </Row>

      <Row title="Pix" badge="Parcial" tone="accent">
        <p><strong>Funciona agora:</strong> “gere um Pix de R$ 30” cria uma cobrança copia-e-cola (padrão do Banco Central) para você receber. Guarde a sua chave dizendo “guarde que minha chave Pix é …”. Nenhum dinheiro é movimentado.</p>
        <p><strong>Não conectado:</strong> pagar um Pix pelo JARVIS. Isso exige um banco ou provedor de pagamentos autorizado e a sua decisão. Por segurança, pagamentos seguem bloqueados.</p>
      </Row>

      <Row title="Spotify" badge={spot ? "Conectado" : "Pronto para conectar"} tone={spot ? "success" : "accent"}>
        <p>Toca, pausa e troca de música pela API oficial. Exige conta Premium e o Spotify aberto em algum aparelho. Login oficial do Spotify; nenhuma senha passa pelo JARVIS.</p>
        {spot ? (
          <Button variant="secondary" onClick={() => { spotifyDisconnect(); setSpot(false); toast("Spotify desconectado deste aparelho.", "success"); }}>Desconectar</Button>
        ) : (
          <>
            <p>Primeiro crie um app em developer.spotify.com/dashboard (grátis), adicione este endereço em <em>Redirect URIs</em> e o seu usuário em <em>User Management</em>:</p>
            <code className="block break-all rounded-lg bg-surface-2 px-3 py-2 text-xs text-text">{typeof window !== "undefined" ? spotifyRedirectUri() : ""}</code>
            <Input label="Client ID do seu app Spotify" value={cid} onChange={(e) => setCid(e.target.value)} autoComplete="off" autoCapitalize="none" />
            <Button onClick={connectSpotify} disabled={!cid.trim()}>Conectar com o Spotify</Button>
            <p className="text-xs">Não testado contra o Spotify real: depende do seu Client ID.</p>
          </>
        )}
      </Row>

      <Row title="Gmail, Google Agenda, Outlook" badge="Não iniciado" tone="neutral">
        <p>Essa integração ainda não está conectada. O caminho previsto é o login oficial do Google/Microsoft (OAuth), com permissões mínimas, e depende de você criar o projeto no console do Google. Nada é lido nem enviado.</p>
      </Row>
    </div>
  );
}
