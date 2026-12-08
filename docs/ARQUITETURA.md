# Arquitetura definitiva (sem Supabase)

Estado: **proposta técnica**, a ser implementada em etapas e entregue de uma vez. Base: `etapa-2-voz` @ `f7f06b9`.

## 1. Visão geral

```
 Android (Capacitor)          Desktop (Tauri)             Servidor JARVIS (próprio)
 ┌──────────────────┐        ┌──────────────────┐        ┌───────────────────────────┐
 │ UI React/TS      │        │ UI React/TS      │        │ API HTTP: /auth /sync     │
 │ Action Engine    │        │ Action Engine    │  HTTPS │ /devices /health /backup  │
 │ Repositórios     │◄──────►│ Repositórios     │◄──────►│ SQLite (arquivo)          │
 │ SQLite local     │  sync  │ SQLite local     │  sync  │ log de alterações (seq)   │
 │ Fila de sync     │        │ Fila de sync     │        │ contas, sessões, aparelhos│
 └──────────────────┘        └──────────────────┘        └───────────────────────────┘
        ▲ voz, GPS, notificações (nativo)        ▲ Ollama (IA local, HTTP localhost)
```

- **O banco local é a fonte operacional.** Toda leitura e escrita do app vai para os repositórios locais; a rede só aparece na sincronização e nas funções que são online por natureza (IA online, busca, mapas).
- O Action Engine passa a rodar **no próprio aparelho**, sobre o banco local (hoje roda em rotas da Vercel sobre o Supabase). A Vercel fica só com o site público e um proxy de IA online (para não expor chaves).

## 2. Camada de dados

- **Porta `Database`** (consulta SQL parametrizada, transação, migração). Adaptadores:
  - Android: `@capacitor-community/sqlite` (com criptografia SQLCipher; chave guardada no Android Keystore, pendente de validação nativa).
  - Navegador/PWA: SQLite WASM com armazenamento OPFS (modo de reserva, para a web e para o site).
  - Desktop: SQLite via Tauri.
  - Node (servidor e testes): `node:sqlite` embutido no Node 22 (**validado aqui: funciona**).
- **Repositórios** por entidade (tarefas, lembretes, agenda, memórias, conversas, mensagens, permissões, confirmações, histórico, dispositivos, configurações, integrações, localização, Motion, finanças, compras, erros). Os módulos deixam de importar `SupabaseClient`.
- **Migrações versionadas** (`schema_migrations`), em transação, com backup automático do arquivo antes de migrar e verificação de integridade (`PRAGMA integrity_check`) depois.
- **Colunas de sincronização** em toda tabela sincronizável: `id` (UUID), `user_id`, `created_at`, `updated_at`, `deleted_at` (exclusão lógica), `rev` (revisão), `origin_device_id`.
- **Tabelas de controle:** `sync_outbox` (fila de operações), `sync_state` (cursor por tabela e por servidor), `sync_conflicts`, `device_identity`, `error_log`.
- **Backup/restauração:** exportar para arquivo JSON versionado (com hash), importar com validação, restaurar a partir do backup automático pré-migração.

## 3. Servidor e sincronização

### Escolha do servidor (validação técnica do PocketBase)
- O PocketBase é viável em teoria, mas **não pude baixá-lo nem compilá-lo neste ambiente** (GitHub releases e proxy do Go bloqueados), então não conseguiria **testá-lo de verdade** aqui.
- O contrato de sincronização que o prompt exige (cursor incremental, fila offline, regras de conflito por tabela, revogação de aparelho) exigiria código próprio no PocketBase de qualquer forma.
- **Proposta:** servidor próprio em TypeScript/Node, sem dependências de execução (SQLite embutido, `scrypt` e HMAC do próprio Node), que eu consigo **rodar e testar de ponta a ponta aqui**. O cliente fala com ele por uma interface `SyncTransport`, então um adaptador PocketBase pode ser adicionado depois sem mexer no resto. (Decisão pendente do usuário.)

### Protocolo
- `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`: senha com `scrypt` + sal; token de acesso curto (HMAC) + token de renovação rotativo guardado só como hash; limite de tentativas.
- `POST /sync/push` (lote de operações idempotentes: `op_id`, tabela, id, ação, dados, `base_rev`) e `GET /sync/pull?since=<seq>` (alterações em ordem de `seq` monotônico do servidor).
- `GET/DELETE /devices`: registrar, listar e **revogar** aparelhos (token do aparelho revogado deixa de valer na hora).
- Canal de aviso (SSE) para o aparelho saber que há algo novo; se o canal cair, o app faz pull periódico. Comandos remotos para o celular são linhas sincronizadas (`device_commands`), nada de acesso direto.
- Retentativas com recuo exponencial; operações idempotentes por `op_id` (reenviar não duplica).

### Conflitos
- Mensagens e histórico: só acrescentam (sem conflito).
- Tarefas, lembretes, agenda, memórias, configurações: **por campo, vence a alteração mais recente** (`updated_at` do cliente, desempate pelo `seq` do servidor); exclusão lógica posterior vence edição anterior; a versão perdedora vai para `sync_conflicts` e fica visível ao usuário.
- Todo conflito é registrado; nada é descartado em silêncio.

## 4. Autenticação e dispositivos
- Contas no servidor (username único sem diferenciar maiúsculas, e-mail, nome de exibição). Sessões e aparelhos revogáveis. O app guarda o token no armazenamento seguro do Android.
- **Confirmação e recuperação por e-mail dependem de um serviço de e-mail (SMTP).** Sem ele, a recuperação de senha ficaria limitada. Decisão pendente.

## 5. IA híbrida
- `AIProvider` (porta) com roteador por disponibilidade, privacidade, custo e complexidade (já existe a base em `src/core/engine/aiRouter.ts`).
- Online: provedores atrás de um proxy no servidor/Vercel (chave nunca no app).
- Desktop: Ollama por HTTP local. Android: **avaliação documentada**, sem implementação de modelo local nesta versão.

## 6. Migração do Supabase (sem perder contas nem dados)
1. O servidor novo sobe vazio.
2. Página/ferramenta de migração (`tools/migrar-supabase`, **sem SDK**: usa `fetch` direto nos endpoints do Supabase) pede e-mail e senha, entra no Supabase **como o próprio usuário**, lê as linhas dele (RLS permite), cria a conta no servidor novo **com a mesma senha**, grava os dados com os mesmos UUIDs e confere contagens por tabela.
3. Só depois da conferência o usuário marca a migração como concluída. **O Supabase não é apagado.**
4. Passo final: remover o código de migração e as variáveis; `scripts/verify-no-supabase.mjs` falha se houver qualquer referência a Supabase em `src`, `package.json`, workflows, `.env.example` (documentação histórica é a única exceção).

## 7. Plataformas
- **Android:** Capacitor continua. Plugins nativos: SQLite, voz, notificações, localização com serviço em primeiro plano. Contatos, calendário e arquivos exigem código nativo ainda não escrito.
- **Desktop:** Tauri 2. O Rust está instalado aqui, mas o registro de crates está bloqueado; o build desktop só pode ser feito no GitHub Actions. Resultado esperado: "implementado, aguardando build real".
- **Navegação:** inferior no Android; barra lateral no desktop; telas montadas por plataforma, não só redimensionadas.

## 8. Identidade visual
Paleta e fontes oficiais do prompt (fundo `#080D16`, ciano `#42D9F5`…; Inter + Space Grotesk). O núcleo (`CoreOrb`) já existe com os nove estados e passa a ser o elemento central da tela inicial. Respeita redução de movimento.

## 9. Ordem de execução (dependências)
1. Camada de dados + migrações + repositórios (testes com SQLite real).
2. Servidor próprio + autenticação + sincronização (testes HTTP reais, dois aparelhos simulados, offline, conflitos).
3. Cliente de sincronização e fila.
4. Portar todos os módulos do Supabase para os repositórios; Action Engine local; remover o SDK.
5. Migrador de contas/dados (fetch, sem SDK) e verificação de ausência de Supabase.
6. Visual novo e navegação por plataforma.
7. Voz contextual (contexto, correções).
8. Localização, mapas, Motion, compras, finanças (dados, lógica e testes; GPS e serviços nativos aguardam Android real).
9. IA híbrida (provedores e Ollama), memória contextual, automações.
10. Tauri e Android: workflows de build.
11. Documentação, manifesto, ZIP.

## 10. O que **não** posso provar neste ambiente
Execução em Android real, voz real, GPS em segundo plano, build Tauri, PocketBase, servidor hospedado, envio de e-mail, e a migração com os seus dados reais (o Supabase é inacessível daqui). Tudo isso será entregue com o estado "implementado, aguardando teste real".
