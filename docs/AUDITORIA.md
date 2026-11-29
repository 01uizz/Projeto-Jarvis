# JARVIS: Auditoria (Etapa 0)

Data: 2026-11-27. Base auditada: repositório `01uizz/projeto-jarvis` (commit `ab35095`) + o ZIP mais recente (que acrescenta a camada de adaptadores web/Android, ainda **não** enviada ao GitHub).

**Regra desta auditoria:** "existe um arquivo/tela" não conta como funcionando. Os estados abaixo separam o que foi **verificado** do que só está **escrito**.

Legenda de verificação: ✔ verificado automaticamente (lógica, banco falso em memória) · ◐ checado só estaticamente (tipos/imports) · ✘ nunca executado. **Nada foi testado em celular Android real, em emulador, nem contra o seu Supabase** (rede bloqueada neste ambiente). `npm run build` nunca rodou aqui.

## 1. Estrutura e tecnologias

Next.js 15 (App Router) + React 19 + TypeScript + Tailwind 4 · Supabase (Auth, Postgres, Realtime) · Vercel · Capacitor 7 (APK em modo URL remota, construído no GitHub Actions). Pastas: `src/app` (site, app, API do Core), `src/core` (Core + Action Engine), `src/features/agent` (agente e ferramentas), `src/android` (ponte Android), `src/services`, `migrations/`, `.github/workflows/android.yml`.

## 2. Diagnóstico por área

| Área | Estado | Observações |
|---|---|---|
| Deploy Vercel | **Quebrado no GitHub atual** | `.gitignore` com `android/` ignorava `src/android/`; o commit `ab35095` versionou os arquivos mas o GitHub ainda tem importações diretas de `@capacitor/*` fora da ponte. O ZIP novo corrige (adaptadores + `/android/`). `npm run build` ✘ |
| Autenticação | Parcial (◐ ✔ lógica de senha/usuário) | cadastro, login, recuperação, `/auth/callback`. Nunca exercitado contra o Supabase real. MFA ausente |
| Conversas | Parcial (✔ via banco falso) | histórico persistido. **Faltam**: busca, organização, renomear/excluir conversas, continuidade de contexto entre mensagens (cada mensagem é interpretada isoladamente) |
| Memória | Parcial (✔) | salvar/buscar/editar/desativar/excluir. Faltam: consulta contextual automática nas respostas, controles de privacidade por item |
| Tarefas | Funcionando (✔ lógica) | criar/editar/concluir/excluir/prioridade/prazo/categoria. Falta "cancelar" como estado e recorrência |
| Lembretes | Parcial (✔) | linguagem natural em PT-BR por regras; **sem repetição**; no Android viram alarmes locais na abertura do app |
| Agenda | Parcial (✔) | CRUD de eventos. **Sem detecção de conflitos**, sem calendário externo |
| Automações | **Ausente** | tabelas existem mas as colunas nunca foram definidas; sem motor |
| Pesquisa web | **Ausente** | ferramenta registrada como "não conectada" |
| E-mail / mensagens / pagamentos / compras | **Ausentes** | registrados como indisponíveis (nunca fingem) |
| Voz | Parcial (✘) | STT: Web Speech (navegador) e plugin nativo (Android); TTS: síntese do navegador/WebView. **Faltam**: ativação por "Jarvis", conversa contínua, fim de fala, fila/velocidade/voz, confirmação por voz integrada à UI, núcleo visual |
| Android | Parcial (◐ ✘) | registro de aparelho, capacidades, comandos (abrir app, localização, notificação), Realtime, onboarding, atualização por `app_releases`. APK **nunca compilado**; workflow nunca executado. Contatos, arquivos, calendário, leitura de notificações, áudio, serviços em segundo plano: **ausentes** |
| Permissões | Funcionando (✔ lógica) | permissões por recurso + autonomia 0–3; agora centralizadas no Permission Manager |
| Confirmações | Funcionando (✔) | agora com validade (10 min), uso único, vínculo à ação guardada e canal (financeiro só por botão) |
| Histórico de ações | Funcionando (✔) | `audit_logs` + tela Histórico |
| Sincronização | **Ausente** | só existe Supabase direto (sem fila offline, sem conflitos) |
| Banco local (SQLite) | **Ausente** | tudo vai direto ao Supabase; sem funcionamento offline |
| IA | Parcial | só provedor de regras (local, determinístico). **Sem LLM**, sem IA local |
| Localização / mapas / rotas | **Ausente** (existe só "ler coordenadas" via comando) | |
| JARVIS Motion, Finanças, Compras | **Ausentes** | |
| Desktop (Tauri) | **Ausente** | |
| Interface | Parcial | tema escuro/claro + 5 acentos (padrão **vermelho**): **não segue a identidade oficial nova** (ciano, núcleo esférico, Inter/Space Grotesk, sidebar no desktop) |
| Diagnóstico | Funcionando como ferramenta (✘ contra o banco real) | |

## 3. Conflito de decisões que precisa da sua palavra

Na atualização anterior você pediu **sem SQLite/localStorage como banco principal**; a atualização geral pede **local-first com SQLite + sincronização própria**. Estou tratando a mais recente como a vigente, com a migração **gradual**:

1. **Agora:** Supabase continua sendo a única fonte de verdade (nada muda para os seus dados).
2. **Etapa 7/8:** camada de dados com repositórios (interface única). SQLite local passa a ser a fonte de verdade **por aparelho**, e o servidor (rotas da Vercel + Postgres do Supabase) vira o serviço de sincronização (fila de operações, versões por registro, resolução de conflitos, sincronização incremental).
3. Sem duas fontes concorrentes: o dado só é lido da camada local; o Supabase é réplica sincronizada. Migração reversível (exportar/importar).

**Decisão necessária:** o "serviço próprio de sincronização" pode ser **rotas de API na Vercel + Supabase como armazenamento** (recomendo: não exige servidor próprio nem computador) ou um servidor separado (exige hospedagem). Se não responder, sigo com a primeira.

## 4. Riscos técnicos (honestos)

- **Build nunca executado.** Cada etapa só é "compilável" de fato depois do deploy da Vercel. Mantenho validação estática (`npm run check:structure`, tipos com stubs, `npm run test:engine`).
- **Sem teste em aparelho.** Voz, GPS, serviços em primeiro plano e permissões dependem de você testar no Android.
- **Ativação por "Jarvis":** o Android não oferece palavra-chave contínua a apps comuns de forma confiável. Opções reais: (a) botão/atalho/widget; (b) serviço em primeiro plano com notificação persistente que escuta em ciclos (consome bateria, exige plugin nativo próprio em Kotlin, ainda não existe). Vou implementar (a) primeiro e avaliar (b) depois, sem prometer escuta permanente.
- **GPS em segundo plano (Motion):** exige serviço em primeiro plano nativo. Existem plugins da comunidade, mas **ainda não verifiquei a compatibilidade com o Capacitor 7** (npm bloqueado aqui). Escolherei o plugin só após conferir.
- **IA local no Android:** não será assumida. O Router já trata a ausência; modelos locais (Ollama) só no desktop.
- **Tauri (desktop):** compilar exige runners Windows/Mac/Linux; é possível no GitHub Actions (sem o seu computador), mas o app web atual usa Next.js com rotas de API, então o desktop carregará a URL hospedada ou um build estático: decisão técnica da Etapa 8.
- **Identidade visual:** trocar o acento padrão de vermelho para ciano muda o app inteiro; será feito na Etapa 9 (ou antes, se você preferir).
- **Pix/bancos:** não afirmo que exista API de terceiros; a Etapa 6 começa por organização financeira manual e prepara o Pix só até a confirmação, sem executar sem integração oficial.

## 5. Plano por etapas (ordem ajustada)

0. Auditoria ✔ (este documento)
1. Fundação ✔ (ver `PROGRESSO.md`)
2. Voice-First base (núcleo de estados, STT/TTS com provedores trocáveis, confirmação por voz, fila de fala, botão/atalho de ativação): **prioridade do produto**
3. Android: contatos, arquivos, abrir apps, notificações
4. Localização e mapas
5. JARVIS Motion
6. Compras
7. Finanças
8. Inteligência e produtividade (conversas, memória, tarefas, agenda, automações, IA híbrida, camada de dados local-first)
9. Multiplataforma (SQLite, sincronização, desktop)
10. Identidade visual e acabamento

Cada etapa termina com ZIP, documentação e relatório (concluído / pendente / testes e tipo de teste).
