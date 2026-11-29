import { BridgeError, getBridge } from "./bridge";
import type { NativeBridge } from "./bridge";

/** Erro de comando com código estável, gravado em device_command_results.error_code. */
export class CommandError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CommandRow {
  id: string;
  command_type: string;
  payload: Record<string, unknown> | null;
  status: string;
  requires_confirmation?: boolean | null;
  expires_at?: string | null;
}

type Handler = (payload: Record<string, unknown>, bridge: NativeBridge) => Promise<unknown>;

/** Converte erros da ponte em erros de comando com código estável. */
function fromBridge(e: unknown, fallback: string): CommandError {
  if (e instanceof CommandError) return e;
  if (e instanceof BridgeError) return new CommandError(e.code === "unavailable" ? "not_android" : e.code, e.message);
  return new CommandError("execution_error", e instanceof Error ? e.message : fallback);
}

const handlers: Record<string, Handler> = {
  async open_app(payload, bridge) {
    const pkg = typeof payload.package === "string" ? payload.package : "";
    if (!/^[a-z][\w]*(\.[\w]+)+$/i.test(pkg)) throw new CommandError("invalid_payload", "Pacote do aplicativo inválido.");
    if (!(await bridge.apps.canOpen(pkg))) throw new CommandError("app_not_found", `O aplicativo ${pkg} não está instalado ou não pode ser aberto.`);
    if (!(await bridge.apps.open(pkg))) throw new CommandError("open_failed", "O Android não abriu o aplicativo.");
    return { opened: pkg };
  },

  async get_location(_payload, bridge) {
    const c = await bridge.location.getCurrent();
    return { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy };
  },

  async show_notification(payload, bridge) {
    const body = typeof payload.body === "string" ? payload.body.slice(0, 500) : "";
    if (!body) throw new CommandError("invalid_payload", "Notificação sem texto.");
    const title = typeof payload.title === "string" && payload.title ? payload.title.slice(0, 80) : "JARVIS";
    const id = Math.floor(Date.now() % 2_000_000_000);
    await bridge.notifications.schedule([{ id, title, body, at: new Date(Date.now() + 1000) }]);
    return { notification_id: id };
  },
};

export function supportedCommandTypes(): string[] {
  return Object.keys(handlers);
}

/** Executa um comando pela ponte. No navegador, a ponte web recusa tudo: nenhum comando "funciona" fora do Android. */
export async function executeCommand(cmd: CommandRow): Promise<unknown> {
  const handler = handlers[cmd.command_type];
  if (!handler) throw new CommandError("unsupported_command", `Este aplicativo não sabe executar "${cmd.command_type}".`);
  const bridge = await getBridge();
  if (bridge.platform !== "android") throw new CommandError("not_android", "Este aparelho não está rodando o aplicativo Android.");
  try {
    return await handler(cmd.payload ?? {}, bridge);
  } catch (e) {
    throw fromBridge(e, "Falha ao executar.");
  }
}
