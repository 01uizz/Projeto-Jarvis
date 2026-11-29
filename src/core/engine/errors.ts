import { friendlyError } from "@/lib/errors";

/** Códigos estáveis de falha do Action Engine. A interface mostra `userMessage`; o detalhe técnico vai só ao log. */
export type ActionErrorCode =
  | "unknown_tool"
  | "denied_autonomy"
  | "denied_permission"
  | "unavailable"
  | "unsupported_platform"
  | "confirmation_missing"
  | "confirmation_expired"
  | "confirmation_channel"
  | "invalid_params"
  | "execution_failed";

export class ActionError extends Error {
  constructor(
    public code: ActionErrorCode,
    public userMessage: string,
    public cause?: unknown,
  ) {
    super(userMessage);
  }
}

/** Qualquer erro vira ActionError com mensagem clara (nunca "deu certo" por engano). */
export function toActionError(e: unknown): ActionError {
  if (e instanceof ActionError) return e;
  return new ActionError("execution_failed", friendlyError(e), e);
}
