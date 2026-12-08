# Auditoria: dependência do Supabase (2026-11-29)

Base auditada: branch `etapa-2-voz`, commit `f7f06b9` (Etapas 0–2). Números obtidos do código, não estimados.

## 1. Onde o Supabase aparece

- **58 arquivos** citam Supabase (src, scripts, workflows, testes, README, migrations, `public/sw.js`).
- **Um único ponto de criação do cliente:** `src/lib/supabase/client.ts` (+ `src/core/server.ts` no servidor, com o token do usuário). Isso torna a troca viável: o resto do código recebe o cliente por injeção (`SupabaseClient` nos serviços).
- **Variáveis de ambiente exclusivas:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (a de site `NEXT_PUBLIC_SITE_URL` não é do Supabase).
- **SDK:** `@supabase/supabase-js` (package.json).

## 2. Consultas por tabela (chamadas `.from(...)` no código)

| Tabela | Chamadas | Módulos principais |
|---|---:|---|
| tasks | 17 | agente, tarefas, painel |
| reminders | 14 | agente, lembretes, Android |
| device_commands | 11 | Core, runtime Android |
| profiles | 9 | cadastro, configurações |
| devices | 9 | registro, painel de dispositivos |
| calendar_events | 9 | agenda, agente |
| memories | 7 | memória, agente |
| action_confirmations | 7 | Confirmation Manager |
| notifications | 6 | notificações |
| messages / conversations | 6 / 6 | chat, voz |
| audit_logs | 6 | Action History |
| theme_preferences | 4 | tema |
| device_capabilities | 4 | capacidades |
| device_onboarding / device_installations | 3 / 3 | Android |
| user_settings / user_permissions / device_events / device_command_results | 2 cada | autonomia, permissões, eventos |
| integrations / app_releases | 1 / 1 | integrações, site de download |

22 tabelas no total. Todas passam por `supabase.from(...)` (consultas encadeadas: `select/insert/update/delete/eq/in/order/limit/ilike/maybeSingle`).

## 3. Autenticação (`supabase.auth.*`)

`signUp`, `signInWithPassword`, `signOut`, `getSession` (4x), `getUser` (2x), `updateUser` (2x), `verifyOtp`, `resend`, `resetPasswordForEmail`, `onAuthStateChange`. Mais a rota `/auth/callback` (confirmação por e-mail) e o RPC `username_available`.
O Core (`/api/core/*`) autentica pelo cabeçalho `Authorization: Bearer <token Supabase>` e usa o cliente do usuário (RLS).

## 4. Tempo real, funções e armazenamento

- **Realtime:** 1 uso: `postgres_changes` em `device_commands` (`src/android/runtime.tsx`), para o Android receber comandos do Core.
- **RPC:** 1 (`username_available`).
- **Storage / Edge Functions:** nenhum uso no código.

## 5. Estrutura do banco (migrations 001 e 002, 208 linhas)

14 tabelas criadas por essas migrations; as 9 tabelas Android (devices etc.) foram criadas por você direto no Supabase e **não estão versionadas no repositório**, só descritas em `src/lib/schema.ts` (colunas assumidas). Há 9 políticas RLS versionadas; as demais não foram vistas. Função `username_available` e índice único de `lower(username)`. Triggers do Supabase Auth (criação de perfil) **não estão no repositório**: precisam ser conferidos no painel.

## 6. Pontos críticos para a migração

1. **Contas e senhas.** O hash de senha vive em `auth.users` e não pode ser lido pelo app. Há duas saídas: exportar o hash com acesso de administrador (você não tem computador) ou **migrar no login**: na primeira entrada, o app autentica no Supabase com e-mail e senha digitados, lê os dados do próprio usuário (RLS permite) e recria a conta no servidor novo com a mesma senha. É o caminho adotado (ver `ARQUITETURA.md` §6).
2. **Estado do projeto Supabase.** O cadastro na prévia respondeu "failed to fetch". Se o projeto estiver **pausado**, a migração precisa dele restaurado. Projetos gratuitos pausados só podem ser restaurados por tempo limitado; depois disso restam apenas backups. **Não apague nem deixe expirar o projeto antes da migração validada.**
3. **Tabelas Android fora do versionamento.** O esquema novo será definido por `src/lib/schema.ts` + migrações SQLite versionadas; a equivalência real só se confirma lendo o Supabase (bloqueio de acesso).
4. **E-mail.** O envio de confirmação e recuperação de senha é feito pelo Supabase Auth. Sem ele, é preciso outro serviço de e-mail (SMTP) ou abrir mão da confirmação por e-mail.

## 7. Estado dos módulos (classificação do prompt)

| Módulo | Estado |
|---|---|
| Action Engine, Capability Registry, Permission/Confirmation Manager, Action History, AI Router, Error Handler | Implementado, testado só com banco falso (Supabase simulado em memória) |
| Voz (STT/TTS/sessão) | Implementado, testado só com portas falsas; compilou na Vercel; sem teste em Android real |
| Ponte Android (Capacitor) | Implementado; APK foi gerado antes (builds #2 e #3 do workflow), sem teste desta versão |
| Autenticação | Implementada sobre Supabase; **substituição total necessária** |
| Conversas, memória, tarefas, lembretes, agenda, notificações, permissões, histórico | Implementados sobre Supabase; precisam migrar para a camada local |
| Automações, pesquisa, integrações | Interface/estrutura sem integração real (`automations`, `web_searches` nunca tiveram esquema definido) |
| Localização, mapas, Motion, compras, finanças | Não implementados |
| Banco local, sincronização, servidor próprio, desktop (Tauri), IA híbrida real | Não implementados |
| Identidade visual nova | Não implementada (a atual é preto/cinza/vermelho) |
