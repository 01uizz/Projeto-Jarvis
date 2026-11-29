# JARVIS: Registro de progresso

Atualize ao fim de cada etapa. Mantém o contexto entre conversas.

## Etapa 0: Auditoria: concluída
Ver `docs/AUDITORIA.md`.

## Etapa 1: Fundação (Action Engine): concluída (testada só com banco falso)

Código: `src/core/engine/` + `src/features/agent/agent.ts` (usa todos os módulos).

| Componente | Arquivo | O que garante |
|---|---|---|
| Capability Registry | `capabilityRegistry.ts` | lista oficial de capacidades: risco, permissão, plataforma (`any`/`android`), financeiro, integração real ou não |
| Permission Manager | `permissionManager.ts` | política pura `evaluatePolicy` (autonomia 0 nega · sem integração = indisponível · sem permissão nega · financeiro/exclusão/alto risco sempre confirmam). Só **lê** permissões; reavalia na hora do "sim" |
| Confirmation Manager | `confirmationManager.ts` | confirmação presa a uma ação, **validade 10 min**, **uso único**; `parseConfirmationReply` (texto e voz; na dúvida = ambíguo); **financeiro só pelo botão** |
| Action History | `actionHistory.ts` | grava e lista `audit_logs` (origem, resultado, erro) |
| AI Action Router | `aiRouter.ts` | escolhe provedor por disponibilidade, complexidade, privacidade (`localOnly`), custo e offline, com fallback. Hoje só o provedor local de regras |
| Error Handler | `errors.ts` | `ActionError` com códigos estáveis e mensagem ao usuário |

Mudanças relacionadas: `/api/core/resolve` e `coreClient.resolve` aceitam `channel` (`button|text|voice`); o chat usa `parseConfirmationReply`; ferramentas ganharam `module`, `platform`, `financial`; `scripts/check-structure.mjs` agora também proíbe o agente de importar `setPermission`/`setAutonomy`.

Testes (automatizados, banco FAKE em memória, **não** provam nada sobre o Supabase real): `npm run test:engine`: 29 verificações (parser de confirmação, política, registry, router com fallback/offline/localOnly, execução ponta a ponta, uso único, expiração, permissão revogada, financeiro por voz/texto recusado e por botão aceito). Resultado: todas passaram.

Pendente da Etapa 1: nenhum item do escopo. Observações: o AI Router ainda não tem provedor online/IA local (Etapa 8); "executing" não é um estado persistido (a execução é síncrona no Core).

## Etapa 2: Voice-First (base): concluída no código, NÃO validada em aparelho

Código: `src/voice/` (lógica) e `src/features/voice/` (tela). Botão 🎙 no app abre a tela de voz.

- `session.ts` (`VoiceSession`): ouvir → processando → pensando → falar. Usa o **mesmo Core/Action Engine** do chat; as falas ficam no histórico da conversa.
- Portas `SttPort`/`TtsPort`/`CorePort` (trocar provedor = implementar a porta). Adaptadores em `engines.ts`: STT nativo Android (plugin via ponte), Web Speech no navegador; TTS por `speechSynthesis`.
- O estado do núcleo (`CoreOrb`) vem do que acontece de fato; "Ouvindo" e o selo "Microfone ativo" só aparecem com o STT aberto. Não há escuta enquanto o JARVIS fala. Nenhum áudio é guardado.
- Comandos locais (funcionam sem Core): parar, repetir, mais devagar/rápido, cancelar, encerrar.
- Confirmação por voz ("sim, confirmar"/"cancelar") para operações comuns; 2 respostas ambíguas → só botão. **Financeiro: só botão.**
- Ajustes: respostas faladas, "Jarvis" obrigatório, palavra de ativação, velocidade, volume, voz, limite de silêncio (localStorage `jarvis.voice_settings`, só preferências).
- Corrigido: `toSpeech` lia símbolos de markdown em voz alta.

Testes (lógica com portas falsas; **não** é teste em aparelho): `npm run test:voice`: 24 verificações, todas passaram. `test:engine` (29) e `check:structure` continuam passando. Typecheck com stubs: sem erros de importação/membros nos arquivos novos (restam só erros causados pelos stubs de React).

Limites honestos: a palavra "Jarvis" só vale com a tela de voz aberta (ou como prefixo); sem escuta permanente, sem interrupção falando por cima, sem contexto entre frases ("E amanhã?") e sem correção "não, eu quis dizer…"; atalho/widget/serviço em primeiro plano exigem código nativo (não feito); o STT do navegador/Android costuma usar serviço do Google (internet); `npm run build` e teste em aparelho real **não foram executados**.

## Próxima: Etapa 3 (Android nativo: contatos, arquivos, apps, notificações). Ver `AUDITORIA.md` §5.
