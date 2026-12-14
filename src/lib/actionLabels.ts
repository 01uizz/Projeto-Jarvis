import type { ActionStatus } from "@/types";
import type { IconName } from "@/components/ui/icons";

/** Nomes técnicos das ferramentas nunca aparecem na interface: aqui cada uma ganha um texto em português e um ícone que combina. */
const TOOLS: Record<string, { name: string; done: string; fail: string; icon: IconName }> = {
  calendar_read: { name: "Consultar a agenda", done: "Agenda consultada", fail: "Não consegui consultar a agenda", icon: "calendar" },
  calendar_create: { name: "Criar compromisso", done: "Compromisso criado", fail: "Não consegui criar o compromisso", icon: "calendar" },
  calendar_update: { name: "Alterar compromisso", done: "Compromisso alterado", fail: "Não consegui alterar o compromisso", icon: "calendar" },
  calendar_delete: { name: "Apagar compromisso", done: "Compromisso apagado", fail: "Não consegui apagar o compromisso", icon: "calendar" },
  device_open_app: { name: "Abrir aplicativo", done: "Aplicativo aberto", fail: "Não consegui abrir o aplicativo", icon: "external" },
  device_get_location: { name: "Ver localização", done: "Localização obtida", fail: "Não consegui obter a localização", icon: "pin" },
  device_notify: { name: "Enviar aviso", done: "Aviso enviado", fail: "Não consegui enviar o aviso", icon: "bell" },
  device_status: { name: "Ver estado do aparelho", done: "Estado do aparelho consultado", fail: "Não consegui consultar o aparelho", icon: "plug" },
  finance_summary: { name: "Resumo financeiro", done: "Resumo financeiro feito", fail: "Não consegui montar o resumo financeiro", icon: "wallet" },
  memory_save: { name: "Guardar na memória", done: "Guardado na memória", fail: "Não consegui guardar na memória", icon: "brain" },
  memory_search: { name: "Buscar na memória", done: "Memória consultada", fail: "Não consegui consultar a memória", icon: "brain" },
  message_send: { name: "Enviar mensagem", done: "Mensagem enviada", fail: "Não consegui enviar a mensagem", icon: "message" },
  notifications_read: { name: "Ler notificações", done: "Notificações lidas", fail: "Não consegui ler as notificações", icon: "bell" },
  pix_charge: { name: "Gerar cobrança Pix", done: "Cobrança Pix criada", fail: "Não consegui gerar a cobrança Pix", icon: "qr" },
  create_reminder: { name: "Criar lembrete", done: "Lembrete criado", fail: "Não consegui criar o lembrete", icon: "bell" },
  update_reminder: { name: "Alterar lembrete", done: "Lembrete alterado", fail: "Não consegui alterar o lembrete", icon: "bell" },
  delete_reminder: { name: "Apagar lembrete", done: "Lembrete apagado", fail: "Não consegui apagar o lembrete", icon: "bell" },
  spotify_play: { name: "Controlar o Spotify", done: "Spotify controlado", fail: "Não consegui controlar o Spotify", icon: "music" },
  add_expense: { name: "Registrar despesa", done: "Despesa registrada", fail: "Não consegui registrar a despesa", icon: "wallet" },
  add_income: { name: "Registrar receita", done: "Receita registrada", fail: "Não consegui registrar a receita", icon: "wallet" },
  spotify_pause: { name: "Pausar o Spotify", done: "Música pausada", fail: "Não consegui pausar a música", icon: "music" },
  spotify_next: { name: "Próxima música", done: "Música trocada", fail: "Não consegui trocar a música", icon: "music" },
  spotify_previous: { name: "Música anterior", done: "Voltei a música", fail: "Não consegui voltar a música", icon: "music" },
  spotify_now_playing: { name: "Ver o que está tocando", done: "Música atual consultada", fail: "Não consegui ver o que está tocando", icon: "music" },
  create_task: { name: "Criar tarefa", done: "Tarefa criada", fail: "Não consegui criar a tarefa", icon: "check" },
  list_tasks: { name: "Ver tarefas", done: "Tarefas consultadas", fail: "Não consegui consultar as tarefas", icon: "list" },
  update_task: { name: "Alterar tarefa", done: "Tarefa alterada", fail: "Não consegui alterar a tarefa", icon: "check" },
  delete_task: { name: "Apagar tarefa", done: "Tarefa apagada", fail: "Não consegui apagar a tarefa", icon: "check" },
  web_search: { name: "Pesquisar na internet", done: "Pesquisa feita", fail: "Não consegui pesquisar", icon: "search" },
  email_send: { name: "Enviar e-mail", done: "E-mail enviado", fail: "Não consegui enviar o e-mail", icon: "mail" },
  payment_execute: { name: "Pagar", done: "Pagamento feito", fail: "Não consegui fazer o pagamento", icon: "wallet" },
};

export function toolName(tool: string | null | undefined): string {
  if (!tool) return "Ação do JARVIS";
  return TOOLS[tool]?.name ?? "Ação do JARVIS";
}
export function toolIcon(tool: string | null | undefined): IconName {
  return (tool && TOOLS[tool]?.icon) || "bolt";
}

export type Tone = "success" | "danger" | "neutral" | "accent";

/** Texto curto, em português claro, do que aconteceu com uma ação (sem nome técnico e sem selo "Erro" solto). */
export function describeAction(tool: string | null | undefined, status: ActionStatus | string | null | undefined): { text: string; tone: Tone } {
  const t = tool ? TOOLS[tool] : undefined;
  const base = t?.name ?? "Ação do JARVIS";
  switch (status) {
    case "success":
      return { text: t?.done ?? "Ação concluída", tone: "success" };
    case "error":
      return { text: t?.fail ?? "Não consegui concluir a ação", tone: "danger" };
    case "unavailable":
      return { text: `${base}: serviço ainda não conectado`, tone: "neutral" };
    case "denied":
      return { text: `${base}: bloqueado pelas suas permissões`, tone: "danger" };
    case "pending_confirmation":
      return { text: `${base}: aguardando a sua confirmação`, tone: "accent" };
    case "cancelled":
      return { text: `${base}: cancelado`, tone: "neutral" };
    default:
      return { text: base, tone: "neutral" };
  }
}

/** Texto legível para códigos internos que não têm tradução própria (ex.: "sync_pull" vira "Sync pull"): nunca aparece snake_case na tela. */
export function humanizeKey(raw: string | null | undefined): string {
  if (!raw) return "—";
  const known = TOOLS[raw]?.name;
  if (known) return known;
  const t = raw.replace(/[._-]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "—";
}

const GENERIC_STATUS: Record<string, string> = {
  pending: "Aguardando",
  queued: "Na fila",
  running: "Em andamento",
  sent: "Enviado",
  delivered: "Entregue",
  done: "Concluído",
  completed: "Concluído",
  success: "Concluído",
  failed: "Falhou",
  error: "Não concluído",
  cancelled: "Cancelado",
  expired: "Expirado",
};
export function humanizeStatus(raw: string | null | undefined): string {
  if (!raw) return "";
  return GENERIC_STATUS[raw] ?? humanizeKey(raw);
}

/** Versão curta para linhas que já mostram o nome da ação: só o resultado, sem repetir o nome. */
export function describeActionShort(tool: string | null | undefined, status: ActionStatus | string | null | undefined): { text: string; tone: Tone } {
  switch (status) {
    case "success":
    case "error":
      return describeAction(tool, status);
    case "unavailable":
      return { text: "Serviço ainda não conectado", tone: "neutral" };
    case "denied":
      return { text: "Bloqueado pelas suas permissões", tone: "danger" };
    case "pending_confirmation":
      return { text: "Aguardando a sua confirmação", tone: "accent" };
    case "cancelled":
      return { text: "Cancelado", tone: "neutral" };
    default:
      return { text: humanizeStatus(status as string), tone: "neutral" };
  }
}
