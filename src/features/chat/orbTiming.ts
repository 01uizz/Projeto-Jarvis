/** Respostas locais são instantâneas e o núcleo quase não aparecia. Este plano garante um tempo mínimo de "pensando" e um instante de "executando" quando houve ação, para a pessoa ver o que o JARVIS está fazendo. Com redução de movimento ligada, não há espera artificial. */
export const MIN_THINK_MS = 1200;
export const EXECUTE_MS = 800;

export function dwellPlan(elapsedMs: number, acted: boolean, reduceMotion: boolean): { thinkMs: number; executeMs: number } {
  if (reduceMotion) return { thinkMs: 0, executeMs: 0 };
  return { thinkMs: Math.max(0, MIN_THINK_MS - Math.max(0, elapsedMs)), executeMs: acted ? EXECUTE_MS : 0 };
}
