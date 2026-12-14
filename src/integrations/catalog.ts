import type { IconName } from "@/components/ui/icons";

/** Catálogo das integrações com o ESTADO REAL de cada uma. Nada aparece como conectado sem estar. Nenhuma senha de conta é pedida ou guardada. */
export type IntegrationId = "whatsapp" | "pix" | "spotify" | "agenda" | "gmail" | "notion" | "github" | "anthropic";
export type IntegrationStatus = "connected" | "partial" | "disconnected";
export type WaStateLite = "checking" | "noserver" | "unconfigured" | "notowner" | "ready";

export interface CatalogInput {
  aiKey: boolean;
  wa: WaStateLite;
  waAutoReply: boolean;
  spotifyConnected: boolean;
}

export interface IntegrationCard {
  id: IntegrationId;
  name: string;
  icon: IconName;
  /** o que o JARVIS passa a poder fazer */
  can: string[];
  status: IntegrationStatus;
  statusText: string;
  /** o passo exato que falta, em linguagem simples (null quando nada falta) */
  missing: string | null;
  /** rótulo do botão principal */
  action: string;
  /** como a conexão acontece (mostrado no cartão) */
  how: string;
  /** false quando o JARVIS ainda não tem esse serviço construído */
  built: boolean;
}

export const STATUS_LABEL: Record<IntegrationStatus, string> = { connected: "Conectado", partial: "Parcial", disconnected: "Não conectado" };

export function buildCatalog(i: CatalogInput): IntegrationCard[] {
  const waReady = i.wa === "ready";
  const waMissing =
    i.wa === "noserver"
      ? "Falta um servidor do JARVIS no ar. Ele é quem fala com a API oficial do WhatsApp. Depois falta criar a conta WhatsApp Business na Meta e colar o token e o número aqui."
      : i.wa === "notowner"
        ? "Só o dono do servidor pode ligar o WhatsApp. Entre com a conta dele."
        : i.wa === "unconfigured"
          ? "O servidor está no ar, mas falta conectar a conta WhatsApp Business da Meta (token e ID do número)."
          : i.wa === "checking"
            ? "Verificando o servidor…"
            : null;
  return [
    {
      id: "whatsapp",
      name: "WhatsApp",
      icon: "message",
      can: ["Enviar mensagens por você, sempre depois do seu “sim”", "Responder sozinho só aos números que você autorizar", "Mostrar o registro das respostas enviadas"],
      status: waReady ? "connected" : "partial",
      statusText: waReady ? (i.waAutoReply ? "Conectado · resposta automática ligada" : "Conectado") : "Parcial",
      missing: waMissing,
      action: waReady ? "Gerenciar" : "Conectar",
      how: "API oficial do WhatsApp Business (Meta), pelo servidor do JARVIS. Sem senha.",
      built: true,
    },
    {
      id: "pix",
      name: "Pix",
      icon: "qr",
      can: ["Criar cobranças Pix com copia e cola e QR code para você receber", "Guardar a sua chave Pix para as próximas cobranças"],
      status: "partial",
      statusText: "Parcial",
      missing: "Criar cobranças já funciona. Pagar pelo JARVIS depende de um banco ou provedor de pagamentos autorizado, e essa decisão é sua. Por segurança, pagamentos seguem bloqueados.",
      action: "Ver detalhes",
      how: "Padrão oficial do Banco Central. Nenhum dinheiro é movimentado pelo JARVIS.",
      built: true,
    },
    {
      id: "spotify",
      name: "Spotify",
      icon: "music",
      can: ["Tocar uma música, álbum ou artista", "Pausar, pular e voltar", "Dizer o que está tocando"],
      status: i.spotifyConnected ? "connected" : "disconnected",
      statusText: i.spotifyConnected ? "Conectado" : "Não conectado",
      missing: i.spotifyConnected ? null : "Falta o Client ID de um app seu no Spotify (grátis, em developer.spotify.com). Precisa de conta Premium e do Spotify aberto em algum aparelho.",
      action: i.spotifyConnected ? "Gerenciar" : "Conectar",
      how: "Login oficial do Spotify (OAuth). A senha nunca passa pelo JARVIS.",
      built: true,
    },
    {
      id: "agenda",
      name: "Google Agenda",
      icon: "calendar",
      can: ["Ler os seus compromissos do Google", "Criar e mudar eventos depois do seu “sim”"],
      status: "disconnected",
      statusText: "Não conectado",
      missing: "Ainda não foi construído no JARVIS. O caminho será o login oficial do Google (OAuth), pelo servidor do JARVIS, e vai exigir que você crie um projeto no Google Cloud. A agenda interna do JARVIS já funciona.",
      action: "Ver o que falta",
      how: "Login oficial do Google (OAuth) com permissões mínimas.",
      built: false,
    },
    {
      id: "gmail",
      name: "Gmail",
      icon: "mail",
      can: ["Ler e resumir e-mails importantes", "Preparar respostas e só enviar depois do seu “sim”"],
      status: "disconnected",
      statusText: "Não conectado",
      missing: "Ainda não foi construído no JARVIS. Usa o mesmo login oficial do Google da Agenda, pelo servidor, e exige o projeto no Google Cloud. Nada é lido nem enviado.",
      action: "Ver o que falta",
      how: "Login oficial do Google (OAuth) com permissões mínimas.",
      built: false,
    },
    {
      id: "notion",
      name: "Notion",
      icon: "book",
      can: ["Anotar e buscar nas suas páginas", "Criar itens em uma lista que você escolher"],
      status: "disconnected",
      statusText: "Não conectado",
      missing: "Ainda não foi construído no JARVIS. O caminho é a integração oficial do Notion, pelo servidor, e exige que você crie a integração no Notion e escolha quais páginas compartilhar.",
      action: "Ver o que falta",
      how: "Integração oficial do Notion (OAuth), só nas páginas que você compartilhar.",
      built: false,
    },
    {
      id: "github",
      name: "GitHub",
      icon: "branch",
      can: ["Ver seus repositórios e pedidos de alteração", "Abrir uma tarefa ou comentar depois do seu “sim”"],
      status: "disconnected",
      statusText: "Não conectado",
      missing: "Ainda não foi construído no JARVIS. O caminho é o login oficial do GitHub, pelo servidor, e exige que você registre um app no GitHub.",
      action: "Ver o que falta",
      how: "Login oficial do GitHub (OAuth) com permissões mínimas.",
      built: false,
    },
    {
      id: "anthropic",
      name: "Anthropic (IA)",
      icon: "sparkle",
      can: ["Conversar livremente e entender pedidos em linguagem natural", "Escolher a ação certa para cada pedido"],
      status: i.aiKey ? "connected" : "disconnected",
      statusText: i.aiKey ? "Conectado" : "Não conectado",
      missing: i.aiKey ? null : "Falta a sua chave de API da Anthropic (começa com sk-ant-). Ela fica só neste aparelho e cada conversa consome o seu saldo lá. Sem ela, tarefas, lembretes e anotações continuam funcionando.",
      action: i.aiKey ? "Gerenciar" : "Conectar",
      how: "Chave de API sua, guardada só neste aparelho e revogável a qualquer hora.",
      built: true,
    },
  ];
}
