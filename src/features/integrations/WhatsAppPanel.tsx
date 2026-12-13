"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Input, Switch, Textarea, useToast } from "@/components/ui";
import { getServerUrl } from "@/auth/serverConfig";
import { serverCall } from "@/integrations/serverApi";

export type WaState = "checking" | "noserver" | "unconfigured" | "notowner" | "ready";

const copy = async (text: string, toast: (m: string, t?: "success" | "error") => void) => {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copiado.", "success");
  } catch {
    toast("Não consegui copiar. Selecione o texto e copie manualmente.", "error");
  }
};

const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Passo a passo + gerador de segredos, para quando o servidor existe mas ainda não tem as credenciais da Meta. */
function Setup({ state }: { state: "noserver" | "unconfigured" | "notowner" }) {
  const toast = useToast();
  const [gen, setGen] = useState("");
  if (state === "notowner") return <p>Só o dono do servidor (o primeiro usuário cadastrado, ou o definido em <code>JARVIS_OWNER</code>) pode usar o WhatsApp. Esta conta não tem esse acesso.</p>;
  return (
    <div className="space-y-2">
      {state === "noserver" ? <p><strong>Antes:</strong> hospedar o servidor JARVIS e entrar nele (Mais → Segurança → servidor, em Avançado no login). Veja <code>docs/SERVIDOR.md</code>.</p> : null}
      <p><strong>Passo a passo (API oficial da Meta, sem usar a senha do seu WhatsApp):</strong></p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Em developers.facebook.com, crie um app do tipo Empresa e adicione o produto WhatsApp.</li>
        <li>Anote o <em>Phone number ID</em> do número de teste (ou do seu número Business) e crie um token de acesso permanente (usuário do sistema).</li>
        <li>Em Configurações do app → Básico, copie o <em>App Secret</em>.</li>
        <li>No servidor, defina as variáveis <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_ID</code>, <code>WHATSAPP_APP_SECRET</code>, <code>WHATSAPP_VERIFY_TOKEN</code> e <code>ANTHROPIC_API_KEY</code>, e reinicie.</li>
        <li>Na Meta, em WhatsApp → Configuração, informe o endereço do webhook e o mesmo token de verificação, e assine o campo <em>messages</em>.</li>
        <li>Volte aqui: esta tela vai mostrar as configurações da resposta automática.</li>
      </ol>
      <Button variant="secondary" onClick={() => setGen(`WHATSAPP_VERIFY_TOKEN=${hex(16)}\nJARVIS_SECRET=${hex(32)}`)}>Gerar token de verificação e segredo</Button>
      {gen ? (
        <>
          <pre className="whitespace-pre-wrap break-all rounded-lg bg-surface-2 px-3 py-2 text-xs text-text">{gen}</pre>
          <Button variant="ghost" onClick={() => copy(gen, toast)}>Copiar</Button>
          <p className="text-xs">Gerado aqui no seu aparelho e não é enviado a lugar nenhum. Guarde nas variáveis do servidor; o JARVIS_SECRET só é necessário se você ainda não tiver um.</p>
        </>
      ) : null}
    </div>
  );
}

interface Settings { enabled: boolean; allowed: string[]; ownerName: string; maxPerHour: number }
interface LogRow { at: number; sender: string; replied: number; reason: string; reply_text: string | null }
const REASON: Record<string, string> = { ok: "Respondido", not_allowed: "Barrado (número fora da lista)", rate_limited: "Barrado (limite por hora)", no_ai: "Sem IA no servidor", ai_failed: "A IA falhou", empty: "Resposta vazia", error: "Erro" };

function Ready({ onChanged }: { onChanged: (autoReply: boolean) => void }) {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [numbers, setNumbers] = useState("");
  const [aiAvailable, setAi] = useState(true);
  const [log, setLog] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const hook = `${getServerUrl().replace(/\/$/, "")}/webhooks/whatsapp`;

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([serverCall<{ settings: Settings; aiAvailable: boolean }>("GET", "/connectors/whatsapp/settings"), serverCall<{ log: LogRow[] }>("GET", "/connectors/whatsapp/log")]);
    if (a?.ok) {
      setS(a.json.settings);
      setNumbers(a.json.settings.allowed.join("\n"));
      setAi(a.json.aiAvailable);
    }
    if (b?.ok) setLog(b.json.log);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!s) return <p>Carregando configurações…</p>;
  const save = async (next: Settings) => {
    setBusy(true);
    const r = await serverCall<{ settings?: Settings; error?: string }>("PUT", "/connectors/whatsapp/settings", next);
    setBusy(false);
    if (r?.ok && r.json.settings) {
      setS(r.json.settings);
      setNumbers(r.json.settings.allowed.join("\n"));
      onChanged(r.json.settings.enabled);
      toast(r.json.settings.enabled ? "Resposta automática ligada." : "Configurações salvas.", "success");
    } else toast(r?.json.error ?? "Não consegui salvar. O servidor não respondeu.", "error");
  };
  const parse = () => numbers.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  const runTest = async () => {
    setBusy(true);
    const r = await serverCall<{ ok: boolean; message?: string; displayPhone?: string; verifiedName?: string }>("POST", "/connectors/whatsapp/test");
    setBusy(false);
    if (!r) return setTest({ ok: false, text: "Não consegui falar com o servidor." });
    setTest(r.json.ok ? { ok: true, text: `Conectado à Meta: ${r.json.displayPhone ?? "número"}${r.json.verifiedName ? ` (${r.json.verifiedName})` : ""}. Nada foi enviado.` } : { ok: false, text: r.json.message ?? "A Meta recusou as credenciais." });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium text-text">Resposta automática</p>
          <p className="text-xs">Desligada por padrão. Só responde aos números da lista, com limite por hora, e se identifica como assistente.</p>
        </div>
        <Switch checked={s.enabled} disabled={busy} label="Resposta automática do WhatsApp" onChange={(v) => save({ ...s, enabled: v, allowed: parse() })} />
      </div>
      {!aiAvailable ? <p className="text-xs text-danger">O servidor está sem IA (<code>ANTHROPIC_API_KEY</code>): a resposta automática não pode ser ligada.</p> : null}
      <Input label="Seu nome (rodapé das respostas)" value={s.ownerName} onChange={(e) => setS({ ...s, ownerName: e.target.value })} />
      <Textarea label="Números autorizados (um por linha, com DDD)" rows={3} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="11 98888-7777" />
      <Input label="Máximo de respostas por hora, por número" type="number" min={1} max={30} value={s.maxPerHour} onChange={(e) => setS({ ...s, maxPerHour: Number(e.target.value) })} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => save({ ...s, allowed: parse() })}>Salvar</Button>
        <Button variant="secondary" disabled={busy} onClick={runTest}>Testar conexão com a Meta</Button>
      </div>
      {test ? <p className={test.ok ? "text-success" : "text-danger"}>{test.text}</p> : null}
      <div className="space-y-1">
        <p className="text-xs">Endereço do webhook (cole na Meta):</p>
        <code className="block break-all rounded-lg bg-surface-2 px-3 py-2 text-xs text-text">{hook}</code>
        <Button variant="ghost" onClick={() => copy(hook, toast)}>Copiar endereço</Button>
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <p className="font-medium text-text">Últimas respostas</p>
          <Button variant="ghost" onClick={() => void load()}>Atualizar</Button>
        </div>
        {log.length === 0 ? <p className="text-xs">Nada ainda. O registro guarda quem escreveu e o que o JARVIS respondeu, nunca o texto que a pessoa enviou.</p> : (
          <ul className="space-y-1.5">
            {log.slice(0, 10).map((e, i) => (
              <li key={i} className="rounded-lg bg-surface-2 px-3 py-2 text-xs">
                <span className="text-text">{e.sender}</span> · {new Date(e.at).toLocaleString("pt-BR")} · <Badge tone={e.replied ? "success" : "neutral"}>{REASON[e.reason] ?? e.reason}</Badge>
                {e.reply_text ? <p className="mt-1">“{e.reply_text}”</p> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function WhatsAppBody({ state, onChanged }: { state: WaState; onChanged: (autoReply: boolean) => void }) {
  if (state === "checking") return <p>Verificando o servidor…</p>;
  if (state === "ready") return <Ready onChanged={onChanged} />;
  return <Setup state={state} />;
}
