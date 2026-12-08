# MANIFESTO DA ATUALIZAÇÃO COMPLETA

- Base: commit `f7f06b9` (branch `etapa-2-voz`) de `01uizz/Projeto-Jarvis`.
- Data: 2026-12-08.
- Objetivo: abandonar totalmente o Supabase (banco local SQLite + servidor próprio + sincronização), nova identidade visual, navegação adaptativa, módulos de voz/Motion/Finanças/IA/Automações.

## Como aplicar (celular, sem computador)
1. **Primeiro** substitua `.github/workflows/aplicar-zip.yml` no GitHub (branch `etapa-2-voz`) pelo arquivo de mesmo nome que está neste ZIP (o novo workflow também apaga os arquivos listados em `REMOVER.txt`; o antigo não apaga nada e deixaria código do Supabase quebrando o build).
2. Depois envie `JARVIS.zip` para a raiz da branch `etapa-2-voz`. A Action aplica, remove os obsoletos e faz o commit.
3. A Vercel faz o build. **O build ainda não foi executado por mim** (não há como rodar `next build` neste ambiente): se falhar, envie o log.
4. Variáveis: remova `NEXT_PUBLIC_SUPABASE_*`; adicione `NEXT_PUBLIC_JARVIS_SERVER_URL` quando o servidor estiver hospedado (ou informe a URL na tela de login). Servidor: ver `README.md` e `.env.example`.

## Testes executados (neste ambiente, Node 22, 2026-12-08)
`test:engine`, `test:voice` 37, `test:data` 35, `test:sync` 40 (HTTP real), `test:client` 22, `test:engine-local`, `test:motion` 32, `test:finance` 25, `test:ai` 24, `test:automations` 27, `check:structure` (115 arquivos), `verify:independencia`: todos passaram.
**Não executado:** `next build`, `tsc` real (só com stubs), interface renderizada, adaptadores SQLite do Android e do navegador, build Android, Tauri, servidor hospedado.

## Estados
| Item | Estado |
|---|---|
| Banco local, migrações, backup, repositórios | Concluído e testado |
| Servidor próprio + sync + conflitos + revogação de aparelho | Concluído e testado (localhost) |
| Action Engine sobre o banco local | Concluído e testado |
| Supabase removido (código, deps, variáveis) | Concluído e provado (`verify:independencia`) |
| Interface ligada ao banco local, login próprio | Implementado, aguardando build/teste real |
| Adaptadores SQLite Android e WASM | Implementado, aguardando teste real |
| Visual novo + navegação adaptativa | Implementado, aguardando conferência visual |
| Voz com contexto | Concluído e testado (lógica); aguardando teste em aparelho |
| Motion (lógica) / tela | Concluído e testado / aguardando build |
| Motion GPS nativo | Não iniciado |
| Finanças (registro, orçamento) | Concluído e testado; tela aguardando build |
| Pix/pagamento real | Bloqueado por dependência externa |
| IA híbrida (regras, Ollama desktop, proxy online) | Concluído e testado; IA local Android só avaliada |
| Automações | Concluído e testado; só com app aberto |
| Locais (distância em linha reta) | Implementado, aguardando build; rotas/mapas bloqueado (provedor) |
| Compras, contatos/calendário/arquivos nativos, Tauri | Não iniciado |
| Hospedagem do servidor, SMTP/recuperação de senha por e-mail | Não iniciado (decisão do usuário pendente) |
| Migração de contas/dados do Supabase | Não feita (Supabase pausado, por decisão do usuário) |

## Arquivos removidos (justificativa: Supabase abandonado)
- `migrations/001_jarvis_core.sql`
- `migrations/002_auth_profile_agent.sql`
- `src/app/api/core/message/route.ts`
- `src/app/api/core/ping/route.ts`
- `src/app/api/core/resolve/route.ts`
- `src/app/auth/callback/page.tsx`
- `src/core/server.ts`
- `src/lib/supabase/client.ts`
- `tests/fakeSupabase.ts`

Pastas inteiras apagadas via `REMOVER.txt`: migrations, src/app/api/core, src/app/auth/callback, src/core/server.ts, src/lib/supabase, tests/fakeSupabase.ts (SQL antigo preservado em docs/legado-supabase/).

## Arquivos novos
- `REMOVER.txt`
- `docs/ARQUITETURA.md`
- `docs/AUDITORIA-SUPABASE.md`
- `docs/MIGRACAO.md`
- `docs/VIABILIDADE.md`
- `docs/legado-supabase/001_jarvis_core.sql`
- `docs/legado-supabase/002_auth_profile_agent.sql`
- `scripts/verify-independencia.mjs`
- `server/app.ts`
- `server/db/nodeSqlite.ts`
- `server/main.ts`
- `src/ai/ollama.ts`
- `src/ai/plan.ts`
- `src/ai/proxy.ts`
- `src/ai/router.ts`
- `src/auth/authClient.ts`
- `src/auth/serverConfig.ts`
- `src/automations/engine.ts`
- `src/data/adapters/capacitorSqlite.ts`
- `src/data/adapters/webSqlite.ts`
- `src/data/backup.ts`
- `src/data/client.ts`
- `src/data/migrate.ts`
- `src/data/migrations.ts`
- `src/data/repo.ts`
- `src/data/runtime.ts`
- `src/data/schema.ts`
- `src/data/types.ts`
- `src/features/agent/tools/finance.ts`
- `src/features/automation/AutomationPanel.tsx`
- `src/features/automation/AutomationRunner.tsx`
- `src/features/finance/FinancePanel.tsx`
- `src/features/motion/MotionPanel.tsx`
- `src/features/places/PlacesPanel.tsx`
- `src/finance/finance.ts`
- `src/motion/geo.ts`
- `src/motion/tracker.ts`
- `src/sync/engine.ts`
- `src/sync/transport.ts`
- `src/voice/context.ts`
- `tests/ai.test.ts`
- `tests/automations.test.ts`
- `tests/client.test.ts`
- `tests/data.test.ts`
- `tests/engine.local.test.ts`
- `tests/finance.test.ts`
- `tests/motion.test.ts`
- `tests/sync.test.ts`

## Arquivos modificados
- `.env.example`
- `.github/workflows/android.yml`
- `.github/workflows/aplicar-zip.yml`
- `README.md`
- `docs/PROGRESSO.md`
- `package.json`
- `public/sw.js`
- `scripts/check-structure.mjs`
- `src/android/Onboarding.tsx`
- `src/android/bridge/types.ts`
- `src/android/identity.ts`
- `src/android/registration.ts`
- `src/android/reminders.ts`
- `src/android/runtime.tsx`
- `src/app/(site)/documentacao/page.tsx`
- `src/app/(site)/download/page.tsx`
- `src/app/(site)/seguranca/page.tsx`
- `src/app/app/page.tsx`
- `src/app/layout.tsx`
- `src/app/manifest.ts`
- `src/components/Providers.tsx`
- `src/config/theme.ts`
- `src/core/coreClient.ts`
- `src/core/engine/actionHistory.ts`
- `src/core/engine/aiRouter.ts`
- `src/core/engine/confirmationManager.ts`
- `src/core/engine/permissionManager.ts`
- `src/features/agent/agent.ts`
- `src/features/agent/rulesProvider.ts`
- `src/features/agent/tools/calendar.ts`
- `src/features/agent/tools/device.ts`
- `src/features/agent/tools/find.ts`
- `src/features/agent/tools/index.ts`
- `src/features/agent/tools/memory.ts`
- `src/features/agent/tools/notifications.ts`
- `src/features/agent/tools/reminders.ts`
- `src/features/agent/tools/tasks.ts`
- `src/features/agent/types.ts`
- `src/features/calendar/AgendaView.tsx`
- `src/features/chat/useChat.ts`
- `src/features/dashboard/DashboardView.tsx`
- `src/features/devices/DevicesPanel.tsx`
- `src/features/devices/HistoryPanel.tsx`
- `src/features/memory/MemoryPanel.tsx`
- `src/features/permissions/Panels.tsx`
- `src/features/reminders/useDueReminders.ts`
- `src/features/settings/AuthScreen.tsx`
- `src/features/settings/DiagnosticsPanel.tsx`
- `src/features/settings/MoreView.tsx`
- `src/features/tasks/useTasks.ts`
- `src/lib/errors.ts`
- `src/lib/releases.ts`
- `src/lib/schema.ts`
- `src/services/audit.ts`
- `src/services/confirmations.ts`
- `src/services/conversations.ts`
- `src/services/devices.ts`
- `src/services/diagnostics.ts`
- `src/services/permissions.ts`
- `src/styles/globals.css`
- `src/types/index.ts`
- `src/voice/session.ts`
- `src/voice/text.ts`
- `src/voice/useVoiceSession.ts`
- `tests/engine.test.ts`
- `tests/voice.test.ts`
- `tsconfig.json`
