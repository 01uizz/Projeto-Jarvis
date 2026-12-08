# Viabilidade: palavra de ativação e IA local no Android

Estado: **avaliação, nada disso está implementado**.

## Palavra de ativação ("JARVIS") com o app fechado
- Android não permite escuta contínua de microfone em segundo plano sem um serviço em primeiro plano com notificação fixa; consome bateria e exige permissão de microfone e de ignorar otimização de bateria.
- O reconhecimento de voz do navegador/WebView exige o app aberto. Para detecção offline de palavra de ativação seria preciso um motor dedicado (ex.: Porcupine, com chave de licença própria) em plugin nativo. Não existe aqui e não foi testado.
- Hoje: voz funciona com o app aberto (botão/microfone). Aviso ao usuário: nada fica escutando em segundo plano.

## IA local no Android
- Modelos pequenos (via MediaPipe LLM Inference / llama.cpp em plugin nativo) são possíveis em aparelhos recentes, mas exigem download de centenas de MB, aquecem e gastam bateria, e a qualidade em português é limitada.
- Decisão atual: no Android usar regras locais + IA online pelo proxy do servidor. Reavaliar quando houver aparelho de teste.
- No desktop, Ollama local já é suportado (usado só se estiver instalado e rodando).
