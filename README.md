# JARVIS

Assistente pessoal de IA, **local-first**: os dados ficam num banco SQLite no próprio aparelho e sincronizam com um servidor JARVIS próprio. Não depende de Supabase nem de qualquer banco de terceiros.

Partes do projeto:

- **Site oficial** (`/`, `/download`, `/instalacao`, `/documentacao`, …): páginas públicas. `/download` e `/atualizacoes` leem as versões do servidor JARVIS (`GET /releases`).
- **Aplicativo** (`/app`): roda no Android (Capacitor, APK) e no navegador/PWA. O **Action Engine roda no aparelho**, sobre o banco local.
- **Servidor JARVIS** (`server/`): contas, sessões por aparelho (revogáveis), sincronização incremental e versões do app. Node + SQLite embutido, sem dependências de execução.

Arquitetura completa em `docs/ARQUITETURA.md`; estado e testes por passo em `docs/PROGRESSO.md`.

## Estado real desta versão

| Parte | Estado |
|---|---|
| Camada de dados (esquema, migrações com checksum, repositórios, backup com hash) | Concluído e testado (SQLite real, `npm run test:data`) |
| Servidor, contas, sincronização, conflitos por campo, revogação de aparelho | Concluído e testado por HTTP em localhost (`npm run test:sync`) |
| Action Engine sobre o banco local | Concluído e testado (`npm run test:engine-local`, `test:client`) |
| Interface ligada ao banco local + sincronização, login próprio | Implementado, aguardando build e teste real |
| Banco no Android (`@capacitor-community/sqlite`) e no navegador (SQLite WASM + IndexedDB) | Implementado, **aguardando teste em aparelho/navegador real** |
| Hospedagem do servidor, e-mail (SMTP), recuperação de senha | Não iniciado (precisam de decisão externa) |
| Voz com contexto, Motion (lógica), Finanças (registro/orçamento), IA híbrida, Automações | Concluído e testado em lógica; telas aguardando build real |
| GPS nativo do Motion, Pix real, mapas/rotas, compras, Tauri | Não iniciado / bloqueado por dependência externa (ver `docs/PROGRESSO.md`) |
| Demais itens do plano (visual novo, Motion, mapas, finanças, Tauri…) | Ver `docs/PROGRESSO.md` |

Não foi possível, no ambiente de desenvolvimento: `next build`, APK, Tauri, teste em Android real, voz real, GPS. Nada disso é declarado como testado.

## Servidor JARVIS

```
export JARVIS_SECRET=$(openssl rand -hex 32)   # obrigatório
export JARVIS_DB=./data/jarvis-server.db        # precisa de disco que persiste
npx tsx server/main.ts                          # Node 22+ (node:sqlite)
```

Variáveis em `.env.example`. Use HTTPS em produção. No app, informe o endereço do servidor na tela de entrada (ou defina `NEXT_PUBLIC_JARVIS_SERVER_URL` no build).

Publicar uma versão do app: `POST /releases` com `Authorization: Bearer $JARVIS_ADMIN_TOKEN` (o workflow do APK mostra o comando pronto).

## Segurança

Senhas com scrypt + sal; tokens de acesso curtos (HMAC) e de renovação rotativos guardados só como hash; limite de tentativas de login; cada aparelho tem sessão própria e pode ser desconectado na hora; cada conta só enxerga os próprios dados. Nenhum segredo no repositório. O token da sessão fica no armazenamento do app (sem Keystore do Android nesta versão: pendente).

## Testes

```
npm run test:engine        # lógica do Action Engine (confirmação, política, roteador)
npm run test:voice         # sessão de voz (portas falsas)
npm run test:data          # banco local, migrações, repositório, backup
npm run test:client        # interface de consulta sobre o banco local
npm run test:engine-local  # Action Engine real sobre SQLite
npm run test:sync          # servidor + dois aparelhos (offline, conflitos, revogação)
npm run check:structure    # imports, módulos nativos isolados, sem segredos
npm run verify:independencia  # prova estática: nenhuma referência ao Supabase fora da documentação histórica
```

## Android

O APK carrega `JARVIS_APP_URL` (Capacitor em modo URL remota) e usa a ponte nativa para microfone, notificações, localização e abertura de apps; o banco local é o SQLite nativo do plugin. Veja `.github/workflows/android.yml` (assinatura, versão, publicação).

## Histórico

`docs/legado-supabase/` guarda o SQL da versão anterior (somente referência para a migração de contas antigas). O projeto Supabase antigo está pausado e não é usado.
