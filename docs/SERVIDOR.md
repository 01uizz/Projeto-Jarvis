# Servidor JARVIS: como hospedar

Estado: **pronto para hospedar, não hospedado**. Nada foi publicado, criado ou cobrado.

O servidor (`server/main.ts`) guarda contas, sincroniza os aparelhos, publica versões do app e serve de proxy para a IA online. Ele **não roda na Vercel**: usa SQLite em arquivo e precisa de disco persistente e de um processo sempre ligado.

## Requisitos
- Node 22 (usa `node:sqlite`) ou o `Dockerfile` deste repositório.
- Disco persistente (1 GB sobra), HTTPS na frente.
- Variáveis: `JARVIS_SECRET` (obrigatória, 32+ caracteres aleatórios), `JARVIS_DB`, `JARVIS_ADMIN_TOKEN` (opcional), `JARVIS_ALLOW_REGISTRATION` (`false` depois de criar as contas), `ANTHROPIC_API_KEY` (opcional, habilita a IA online).

## Opções (a escolher pelo Luiz)
| Opção | Observação |
|---|---|
| Fly.io (`fly.toml` pronto) | Volume + máquina pequena; costuma ser cobrado (cartão exigido). Conferir preços atuais. |
| Railway | Mesmo Dockerfile + volume; plano pago/crédito. |
| VPS (qualquer) | `docker build -t jarvis-server . && docker run -d -p 8787:8787 -v jarvis_data:/data -e JARVIS_SECRET=... jarvis-server`, com Caddy/Nginx para HTTPS. |
| PC/celular em casa | Só para teste na rede local; sem HTTPS público o app não sincroniza fora de casa. |

## Depois de hospedar
1. `GET https://SEU-SERVIDOR/health` deve responder `ok`.
2. Na Vercel, definir `NEXT_PUBLIC_JARVIS_SERVER_URL=https://SEU-SERVIDOR` (ou digitar o endereço na tela de login).
3. Criar a conta pelo app; depois `JARVIS_ALLOW_REGISTRATION=false`.
4. Backup: `GET /backup` (autenticado) ou copiar o arquivo do disco.

## Teste local (sem hospedar)
`JARVIS_SECRET=$(openssl rand -hex 32) npm run server` e abrir `http://localhost:8787/health`.

## WhatsApp (API oficial da Meta) no servidor
Opcional. Sem estas variáveis o servidor funciona normalmente e o WhatsApp do app continua só preparando a mensagem. Detalhes, estados e o que depende do Luiz: `docs/INTEGRACOES.md`.
`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `ANTHROPIC_API_KEY`, `WHATSAPP_AUTOREPLY=1`, `WHATSAPP_ALLOWED=5511988887777,…`, `WHATSAPP_OWNER_NAME`.
Webhook: `https://SEU-SERVIDOR/webhooks/whatsapp`. Rotas autenticadas: `GET /connectors/status`, `POST /connectors/whatsapp/send`.

Variáveis extras: `JARVIS_OWNER` (usuário dono do servidor; padrão: o primeiro cadastrado). Depois de ligar o WhatsApp, o restante (resposta automática, números, limite) é configurado pelo app em Mais → Integrações. Rotas novas (só dono): `GET/PUT /connectors/whatsapp/settings`, `POST /connectors/whatsapp/test`, `GET /connectors/whatsapp/log`. O CORS agora permite `PUT`.
