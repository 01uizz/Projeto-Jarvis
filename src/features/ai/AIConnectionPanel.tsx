"use client";

import { useState } from "react";
import { Badge, Button, Card, Input, Select, useToast } from "@/components/ui";
import { AI_MODELS, getAiKey, getAiModel, maskKey, setAiKey, setAiModel } from "@/ai/config";
import { DirectAnthropicClient } from "@/ai/direct";

/** Conexão com a IA para conversa livre: chave de API do próprio usuário, guardada só neste aparelho. */
export function AIConnectionPanel() {
  const toast = useToast();
  const [saved, setSaved] = useState(getAiKey());
  const [key, setKey] = useState("");
  const [model, setModel] = useState(getAiModel());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = () => {
    const k = key.trim();
    if (!/^sk-ant-/.test(k)) return toast("Essa não parece uma chave da Anthropic (começa com sk-ant-).", "error");
    setAiKey(k);
    setAiModel(model);
    setSaved(k);
    setKey("");
    setResult(null);
    toast("Chave salva neste aparelho.", "success");
  };
  const remove = () => {
    setAiKey("");
    setSaved("");
    setResult(null);
    toast("Chave removida deste aparelho.", "success");
  };
  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      setAiModel(model);
      const text = await new DirectAnthropicClient().complete("Responda apenas com a palavra: ok", "teste de conexão");
      setResult({ ok: true, text: `A IA respondeu: “${text.trim().slice(0, 60)}”. Conexão funcionando.` });
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : "Não consegui falar com a IA." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Conexão com a IA</h2>
        <Badge tone={saved ? "success" : "neutral"}>{saved ? "Chave salva" : "Sem IA conectada"}</Badge>
      </div>
      <p className="text-sm text-muted">
        Para conversar livremente, o JARVIS usa uma IA online com a <strong>sua própria chave de API da Anthropic</strong>. Tarefas, lembretes e anotações continuam funcionando sem IA e sem custo. A chave fica só neste aparelho e nunca vai para o repositório nem para o site. O que você conversar com a IA é enviado à Anthropic e consome o saldo da sua conta.
      </p>
      {saved ? <p className="text-sm">Chave atual: <code>{maskKey(saved)}</code></p> : null}
      <Input label={saved ? "Trocar a chave" : "Chave da API (sk-ant-…)"} type="password" autoComplete="off" autoCapitalize="none" value={key} onChange={(e) => setKey(e.target.value)} />
      <Select label="Modelo" value={model} onChange={(e) => setModel(e.target.value)}>
        {AI_MODELS.map((m) => (
          <option key={m.id} value={m.id}>{m.label}</option>
        ))}
      </Select>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!key.trim()}>Salvar chave</Button>
        <Button variant="secondary" onClick={test} loading={busy} disabled={!saved}>Testar conexão</Button>
        {saved ? <Button variant="ghost" onClick={remove}>Remover chave</Button> : null}
      </div>
      {result ? <p className={`text-sm ${result.ok ? "text-success" : "text-danger"}`} role="status">{result.text}</p> : null}
    </Card>
  );
}
