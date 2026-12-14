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

## Reestruturação sem Supabase — Passo 1: camada de dados local (2026-11-29)

Estado: **Concluído e testado (SQLite real do Node)**; adaptadores de Android/Tauri/WASM ainda **não iniciados**.

- `src/data/`: `types` (porta `Database`), `schema` (32 tabelas sincronizáveis + tabelas locais), `migrations` (v1), `migrate` (checksum, downgrade, integridade, backup pré-migração), `repo` (repositório genérico: rev, exclusão lógica, fila `sync_outbox` na mesma transação, upsertBy), `backup` (export/import com hash, tudo-ou-nada).
- `server/db/nodeSqlite.ts`: adaptador `node:sqlite` com transações aninhadas (savepoint).
- `npm run test:data`: 35 verificações passaram. `check:structure`, `test:engine`, `test:voice` continuam passando.
- Próximo: portar módulos, migrador, visual.

### Passo 2: servidor próprio + sincronização (2026-11-29)
Estado: **Concluído e testado por HTTP real em localhost** (não testado hospedado, nem em aparelho).
- `server/app.ts` (Node, `node:sqlite`, scrypt, tokens HMAC, refresh rotativo, revogação imediata, limite de tentativas, SSE, backup), `server/main.ts` (variáveis `JARVIS_SECRET`, `JARVIS_DB`, `PORT`).
- `src/sync/transport.ts` (interface `SyncTransport` + `HttpTransport` com refresh automático) e `src/sync/engine.ts` (fila, recuo exponencial, cursor, conflitos locais).
- Conflitos: **por campo**, vence a alteração mais recente; perdedor guardado em `conflicts` (servidor) e `sync_conflicts` (aparelho). Exclusão propaga.
- `npm run test:sync`: 40 verificações (dois aparelhos, offline, idempotência, conflitos, isolamento entre contas, expiração/refresh, revogação, troca de senha, SSE, backup).

### Passo 3: Action Engine sobre o banco local (2026-11-29)
Estado: **Concluído e testado (SQLite real do Node)**; ainda **não ligado à interface** (Providers/telas continuam no cliente antigo).
- `src/data/client.ts` (`DataClient`): interface de consulta encadeada (`from/select/eq/in/is/lt/gt/ilike/order/limit/single/maybeSingle/insert/update/delete/upsert`, count/head) sobre o banco local. Escritas passam pelo `Repo` (rev, exclusão lógica, fila de sync). Isolamento por usuário no lugar do RLS. Valores sempre parametrizados; nomes de coluna validados contra o esquema.
- `npm run test:client` 22/22. `npm run test:engine-local` 13/13: o **Action Engine real** (criar/excluir tarefa, confirmação única, expiração, permissão revogada, financeiro só por botão, lembrete, histórico) rodando em SQLite, sem Supabase e sem banco falso.
- Próximo: autenticação própria no app, ligar Providers/telas ao banco local + sync, remover `@supabase/*`.

### Passo 4: app ligado ao banco local, Supabase removido do código (2026-11-30)
Estado: **Implementado, aguardando build e teste real** (a lógica está testada; a interface, o SQLite do Android e o SQLite WASM do navegador só podem ser provados no build da Vercel e em aparelho).
- Providers: sessão própria (`src/auth/*`), banco local por usuário (`src/data/runtime.ts`), sincronização periódica/ao voltar a internet. Core local (`src/core/coreClient.ts` roda o Agent no aparelho). Realtime trocado por fila local consultada em intervalo. Diagnóstico reescrito (banco local, gravação, isolamento, servidor, fila).
- Adaptadores: `src/data/adapters/capacitorSqlite.ts` (Android) e `webSqlite.ts` (WASM + IndexedDB). **Nunca executados** (sem npm aqui); pacotes: `@capacitor-community/sqlite ^7`, `@sqlite.org/sqlite-wasm latest` (versão a fixar após o primeiro build).
- Removidos: `src/lib/supabase/`, `src/app/api/core/*`, `src/core/server.ts`, `src/app/auth/callback`, dependências `@supabase/*`, variáveis `NEXT_PUBLIC_SUPABASE_*`. SQL antigo movido para `docs/legado-supabase/` (referência).
- Servidor: novo `GET/POST /releases` (versões do app para o site e atualização).
- `npm run verify:independencia`: **OK** (nenhuma referência ao Supabase fora da documentação histórica). Todos os testes seguem passando.
- Perdido de propósito: confirmação/recuperação de senha por e-mail (precisa de SMTP). Troca de senha logado funciona.
- Não feito ainda: migração de contas/dados antigos (o Supabase está pausado e o usuário não quer usá-lo; migrador só se ele pedir e restaurar o projeto).

### Passo 5: identidade visual e navegação adaptativa (2026-11-30)
Estado: **Implementado, aguardando build e conferência visual real** (nunca renderizado aqui: `next build` não roda neste ambiente).
- Tokens oficiais (#080D16, #0D1522, #121E2D, #19283A, #42D9F5, #168FCB, #9AEFFF, #EDF5FC, #8EA2B8, #24364A, #48D6A0, #F2B85B, #F16F7A), fontes Inter + Space Grotesk (`next/font`), fundo com brilho ciano, ciano como cor padrão (outras cores de destaque continuam opcionais), tema claro mantido.
- Navegação: barra inferior (< 900 px, Android) e barra lateral com o núcleo (≥ 900 px, desktop/Tauri). Núcleo luminoso no painel inicial e na lateral; mostra "offline" quando a sincronização está sem rede.
- Telas ainda **não criadas** do plano de 16: Automações, Motion, Mapas/Localização, Finanças, Integrações (tela dedicada), Conversas (lista/busca). Serão criadas junto com a lógica real de cada módulo.

### Passo 6: contexto de voz, Motion, Finanças, IA híbrida, Automações (2026-12-08)
Estados honestos:
- **Contexto de voz** (`src/voice/context.ts`, `text.ts`): Concluído e testado (`test:voice`, 37). Correções não duplicam ações já executadas; operação pendente é cancelada e reenviada corrigida; "continue" lê o restante; markdown não é lido em voz alta. Reconhecimento/síntese reais em aparelho: aguardando teste real.
- **Motion** (`src/motion/*`): lógica (filtro de GPS, distância, pausa por trechos, ritmo, recorde, GPX, recuperação de sessão interrompida) **Concluída e testada** (`test:motion`, 32). **GPS em primeiro plano no Android: não iniciado** (a camada nativa deve chamar `MotionTracker.addPoint`). A tela mostra isso explicitamente.
- **Finanças** (`src/finance/*`): registro, orçamento, resumo mensal, validação CPF/CNPJ/chave Pix e rascunho de Pix: **Concluído e testado** (`test:finance`, 25; `test:engine-local`). **Pix/pagamento real: Bloqueado por dependência externa** (banco/PSP); responde "Essa integração ainda não está conectada." e o chat nunca grava nem finge enviar.
- **IA híbrida** (`src/ai/*`): regras locais sempre; Ollama só no desktop; online só pelo proxy do servidor (chave nunca no app); plano estrito rejeita ferramenta desconhecida; limite de 30 pedidos/min. **Concluído e testado** (`test:ai`, 24). IA local no Android: apenas avaliada, ver `docs/VIABILIDADE.md`.
- **Automações** (`src/automations/engine.ts`): horários e eventos, condições, limites (5 ações, 6 execuções/hora, 50 automações), recuperação de atraso até 6 h, sem laço entre automações, ações passam pelo Action Engine (permissão, confirmação, histórico). **Concluído e testado** (`test:automations`, 27). Roda só com o app aberto (limite do Android; sem serviço em segundo plano).
- **Telas** (em Mais): Finanças, Motion, Automações, Locais. **Implementadas, aguardando build e conferência visual real** (tipagem só verificada com stubs). Locais: distância em linha reta apenas; rotas/busca de endereço exigem provedor de mapas (não conectado).
- Não iniciado: Compras (sem integração real), contatos/calendário/arquivos nativos, build Tauri e fluxo de build Android atualizado, hospedagem do servidor, SMTP.

### Passo 7: arquivos para hospedar o servidor (2026-12-11)
Estado: **Implementado, aguardando decisão de hospedagem.** `Dockerfile`, `.dockerignore`, `fly.toml` (modelo), `npm run server` e `docs/SERVIDOR.md`. Testado: o servidor sobe por `tsx` e responde `/health`. **Não testado:** `docker build` (sem Docker aqui) e qualquer hospedagem real. Nada foi criado nem cobrado.

### Passo 8: login sem servidor (2026-12-11)
Estado: **Concluído e testado em lógica** (`test:localauth` 12, `test:flow` 6: criar conta → sair → entrar → criar tarefa pelo chat, no SQLite). **Aguardando teste real no navegador/celular.**
- Problema: criar conta e entrar exigiam um servidor, que ainda não existe, e a tela de login pedia o endereço dele.
- Agora: sem servidor, o app cria **conta local** (só neste aparelho; senha guardada só como hash PBKDF2-SHA256 150 mil iterações com sal). O servidor virou opção em "Avançado" na tela de login. Sem servidor não há sincronização nem recuperação de senha; quem perder a senha perde a conta local.
- Limite conhecido: o banco SQLite WASM do navegador continua sem teste em navegador real.

### Passo 9: causa real do erro ao criar conta (2026-12-11)
Estado: **Corrigido e testado em Chromium real** (build de produção do Next rodando localmente, emulando celular).
- Causa: as transações do banco local (SQLite) eram aninhadas por contador e se atropelavam quando duas operações aconteciam ao mesmo tempo (ex.: criar o perfil enquanto outra escrita corria), gerando `no such savepoint`. Os testes em Node não pegavam isso porque eram sequenciais. O mesmo defeito existia no adaptador do Android. Além disso, a tela trocava qualquer erro de conta por um texto genérico, escondendo a causa.
- Correção: uma transação por vez (fila) nos três adaptadores; o `Repo` não abre transação própria quando o chamador já abriu; erros de conta mostram a mensagem real; erros inesperados mostram o detalhe técnico na tela.
- Testes: `test:concurrency` (120 escritas simultâneas) e roteiro no Chromium: criar conta → criar tarefa pelo chat → recarregar (persistiu) → sair → entrar → tarefa continua; abrir Finanças, Motion, Automações, Locais, Dispositivos e Diagnóstico sem erro.
- Não testado: Android real, Safari/iOS, instalação como PWA.

## Próxima: Etapa 3 (Android nativo: contatos, arquivos, apps, notificações). Ver `AUDITORIA.md` §5.

## Passo 10: acabamento visual e APK (Implementado, aguardando teste real no aparelho)
- Visual: paleta JARVIS mantida (azul-noite/ciano, núcleo luminoso). Tipografia única (Inter), hierarquia e espaçamentos consistentes, ícones de linha (sem emojis na navegação, chat e início), menu lateral discreto, chat centralizado com composer em pílula, sugestões clicáveis, painel do agente (telas largas) com atividade real da conversa. Verificado em build real + Chromium (celular e desktop).
- Não iniciado: conversas agrupadas em projetos (exige coluna/tabela de projetos e sincronização) e painel de artefatos.
- APK: workflow `.github/workflows/android.yml` roda no push da branch (e manualmente), compila, assina e grava `public/downloads/jarvis.apk` + `latest.json`; a página /download só mostra o botão se o arquivo existir. Estado: aguardando a primeira execução do Action. Sem keystore nos Secrets a assinatura é temporária (não atualiza por cima de versões anteriores). Sem `JARVIS_APP_URL` o APK abre a URL de produção atual.

## Passo 11: correção do "Erro 404" e entrada simplificada (Concluído e testado no Chromium)
- Causa do 404: endereço de servidor residual salvo no navegador (de quando a tela pedia servidor); o app tentava criar a conta nesse endereço (que não é um servidor JARVIS) e mostrava só "Erro 404". Reproduzido e corrigido.
- Correções: endereço igual à origem do app é descartado; qualquer servidor informado passa por `/health` antes de ser usado; mensagens claras; botão "Usar só neste aparelho (sem servidor)"; Avançado abre sozinho quando há servidor salvo.
- Entrada simplificada (modo local): cadastro só com Nome + senha (mín. 6, sem medidor/confirmação), sem e-mail e sem username; identificador interno automático; login pelo nome. Com servidor configurado o cadastro continua exigindo username.
- Testes: localauth 17/17; fluxo no navegador (criar → tarefa → sair → entrar → tarefa continua → recarregar).

## Passo 12: conversa livre, integrações e núcleo animado
- **Conversa livre (Concluído e testado com IA simulada):** chat com contexto (últimas 10 falas) usando a chave da Anthropic do próprio Luiz (guardada só no aparelho; tela em Mais → IA e autonomia). Sem chave o app diz como conectar e as regras locais seguem funcionando. Resposta em texto puro da IA vira conversa, nunca ação.
- **WhatsApp:** mensagem pronta por link (`wa.me`) com permissão + confirmação (Concluído e testado). Servidor com webhook assinado, envio pela API oficial e resposta automática com travas (Estrutura pronta, testado com a Meta simulada; depende de servidor hospedado e conta Meta Business).
- **Pix:** cobrança copia-e-cola (BR Code) real e validada (Concluído e testado). Pagar continua bloqueado (Bloqueado por dependência externa).
- **Spotify:** OAuth PKCE sem segredo e comandos (Estrutura pronta, Spotify simulado; depende do Client ID do Luiz e de Premium).
- **Painel Integrações** mostra o estado real de cada serviço. Detalhes em `docs/INTEGRACOES.md`.
- **Núcleo animado:** respira e flutua, com estados distintos (aguardando, ouvindo, processando/pensando, executando, armazenando, falando, confirmação, erro, offline). No app reflete o estado real (pensando enquanto responde; "armazenando" só quando a memória foi salva). No site há uma prévia ilustrativa dos estados e entrada suave das seções. Respeita "reduzir movimento". Paleta intacta.
- **Correções achadas no teste de navegador:** chave Pix extraída de frases naturais ("minha chave Pix é …") e validada; "gere um Pix" não cai mais em pagamento; "mande mensagem para X dizendo Y" separa destinatário e texto.
- Testes: integrations 41/41, freechat 21/21, whatsapp 21/21, ai 24/24, sync 40/40 e demais suítes verdes; build real do Next; navegador (Chromium) com Anthropic/Spotify simulados.

## Passo 13: WhatsApp configurável pelo app, Pix com QR, núcleo refinado e correção da sincronização
- **WhatsApp:** configuração da resposta automática, teste de credenciais na Meta, registro de respostas e restrição ao dono do servidor (testes com Meta simulada: whatsapp-settings 21/21). O envio pelo chat usa uma sessão que se renova sozinha (antes falharia depois de 15 min).
- **Pix:** cartão no chat com copiar e QR code (gerado no aparelho, biblioteca `qrcode` carregada só ao pedir o QR).
- **Núcleo:** estado "confirmando" quando há ação esperando o seu sim; painel do agente reflete o estado real; no site o brilho acompanha o ponteiro e tocar no núcleo avança a prévia.
- **Defeitos reais achados só no navegador e corrigidos:** (1) a sincronização com o servidor nunca funcionava no navegador/APK ("Illegal invocation" do `fetch`, o app mostrava Offline); (2) o servidor bloqueava `PUT` no CORS; (3) o envio de WhatsApp usava token sem renovar. Há teste de regressão para (1) e (2).
- **Sincronização:** alterações locais sobem em poucos segundos (antes até 30 s). Testado no navegador: tarefa criada no aparelho A aparece no B.

## Passo 14 — Integrações em cartões, núcleo no chat e linguagem de usuário
- **Integrações:** 8 cartões (WhatsApp, Pix, Spotify, Google Agenda, Gmail, Notion, GitHub, Anthropic) com ícone, o que o JARVIS poderá fazer, estado real (Conectado / Parcial / Não conectado) e o passo exato que falta. Catálogo em `src/integrations/catalog.ts` (testado: nada aparece conectado sem estar). Agenda, Gmail, Notion e GitHub **ainda não foram construídos** e dizem isso, sem botão falso. Spotify pede confirmação antes de abrir o login oficial.
- **WhatsApp no chat:** o link `wa.me` virou cartão "Mensagem pronta … ainda não enviada", com botão para conectar o WhatsApp.
- **Núcleo no chat:** faixa de presença (52 px) com estado real e tempo mínimo de "pensando" (`orbTiming.ts`).
- **Sem jargão:** `src/lib/actionLabels.ts` traduz ferramentas, selos e status (teste cobre todas as ferramentas).
- **Acabamento:** QR do Pix rola para a área visível, "Código copiado ✓" no próprio botão, avisos fora do núcleo, desktop mais largo com painel do agente a partir de `lg`, ícone de cada atividade ligado ao conteúdo.
- Testes: `tests/uxlabels.test.ts` (121 verificações); roteiros de Chromium e2e5/e2e6/e2e7/e2e8 passam.
