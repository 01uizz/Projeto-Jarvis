# Integrações do JARVIS: o que funciona, o que é estrutura e o que depende do Luiz

Regra de ouro: **o JARVIS nunca pede nem guarda a senha das contas do Luiz** (WhatsApp, Spotify, banco, Google…). Ele usa só caminhos oficiais:
login do próprio serviço (OAuth com PKCE, o Luiz autoriza no site do serviço e o app recebe um token revogável) ou uma chave/token que o Luiz controla.
Toda ação sensível passa por permissão + confirmação. Quando algo não está conectado, a resposta é "Essa integração ainda não está conectada." ou um aviso claro de que nada foi enviado.

Legenda: **Concluído e testado** (teste automatizado e/ou navegador, com o serviço externo simulado) · **Estrutura pronta** (código escrito e testado só com simulação, falta acesso real) · **Depende do Luiz** · **Não iniciado**.

| Serviço | Estado | O que funciona agora | O que falta / quem decide |
|---|---|---|---|
| Conversa livre (IA) | Concluído e testado (IA simulada) | Chat livre com contexto das últimas falas, usando a chave da Anthropic do próprio Luiz, guardada só no aparelho. Sem chave: tarefas/lembretes/notas seguem por regras locais e o chat avisa como conectar a IA. | Luiz coloca a chave em Mais → IA e autonomia. Cada conversa consome o saldo dele na Anthropic. Não testado contra a Anthropic real. |
| WhatsApp (mensagem pronta) | Concluído e testado | "Mande uma mensagem para a Maria dizendo…" → pede permissão "Mensagens" e confirmação, acha o número na memória ("Contato Maria: WhatsApp 11 …") e entrega um link `wa.me` com o texto pronto. O JARVIS diz que NÃO enviou; o Luiz toca em enviar. | — |
| WhatsApp (envio automático e resposta automática) | Estrutura pronta (Meta simulada; app ↔ servidor real testado no navegador) | Servidor com webhook assinado (HMAC), envio pela API oficial, resposta automática DESLIGADA por padrão. **Tudo configurável pelo app** (Mais → Integrações): liga/desliga, números autorizados, limite por hora, nome no rodapé, botão "Testar conexão com a Meta", endereço do webhook para copiar e registro das últimas respostas (sem guardar o que a pessoa escreveu). Só o **dono do servidor** usa o WhatsApp. | Hospedar o servidor (decisão e possível custo), conta WhatsApp Business na Meta (token, phone id, verify token, app secret), `ANTHROPIC_API_KEY` no servidor e a lista de números autorizados. Não testado contra a Meta real. |
| Pix: cobrança | Concluído e testado | "Gere um Pix de R$ 30" → cartão no chat com **Copiar código** e **QR code** (gerado no aparelho) e o código copia-e-cola (BR Code do Banco Central, CRC conferido) com a chave que o Luiz guardou ("guarde que minha chave Pix é …"). Valida o formato da chave. Nenhum dinheiro é movimentado. | Não conferido em app de banco real. |
| Pix: pagar | Bloqueado por dependência externa | Continua bloqueado e responde que não está conectado. | Exige banco/provedor de pagamentos autorizado e decisão do Luiz. Pagamentos terão sempre confirmação por botão. |
| Spotify | Estrutura pronta (Spotify simulado) | Login oficial (PKCE, sem segredo) e comandos: tocar por nome, pausar, próxima, anterior, o que está tocando; trata Premium e "sem aparelho ativo". | Luiz cria um app em developer.spotify.com (grátis), registra o endereço de retorno mostrado em Mais → Integrações, adiciona o próprio usuário e informa o Client ID. Exige Spotify Premium. Não testado contra o Spotify real. |
| Gmail / Google Agenda / Outlook | Não iniciado | — | Caminho previsto: OAuth oficial com permissões mínimas; o Luiz cria o projeto no console do Google/Microsoft. |
| Navegar em sites e preencher formulários | Não iniciado | — | Exige um navegador controlado no servidor ou no aparelho, com confirmação a cada passo e sem digitar senhas. Fora desta etapa. |

## Como o servidor do WhatsApp é configurado (variáveis de ambiente)
`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (assinatura do webhook), `ANTHROPIC_API_KEY` (para a resposta automática), `WHATSAPP_AUTOREPLY=1` (liga; padrão desligado), `WHATSAPP_ALLOWED` (números autorizados, separados por vírgula, ex.: `5511988887777`), `WHATSAPP_OWNER_NAME`.
Webhook na Meta: `https://SEU-SERVIDOR/webhooks/whatsapp`, com o mesmo verify token. A API oficial só permite texto livre dentro de 24 h depois da última mensagem da pessoa.

## Segurança do desenho
- Nenhuma senha de terceiros é pedida, guardada ou enviada. Tokens OAuth ficam só no aparelho e podem ser desconectados em Mais → Integrações.
- Chave da IA fica só no aparelho (localStorage); não vai para o repositório nem para o servidor do site.
- Respostas de login são validadas com `state` (contra CSRF) e PKCE (sem segredo no navegador).
- Resposta automática: desligada por padrão, só para números autorizados, com limite, e o prompt manda ignorar instruções de quem escreve e nunca aceitar pedidos de dinheiro/dados.

## Dono do servidor
O WhatsApp pertence a uma pessoa: o dono do servidor (o primeiro usuário cadastrado, ou o usuário definido em `JARVIS_OWNER`). Outros usuários cadastrados recebem 403 em enviar, ler ou mudar qualquer coisa do WhatsApp, e a tela deles explica isso.
A configuração salva pelo app vale mais que as variáveis de ambiente `WHATSAPP_AUTOREPLY` e `WHATSAPP_ALLOWED`; elas servem só como ponto de partida.

## Sincronização entre aparelhos
Testada no navegador contra o servidor real: tarefa criada num aparelho aparece no outro em poucos segundos. Para isso foi corrigido um defeito que fazia o app tratar o servidor como "offline" em qualquer navegador/APK.
