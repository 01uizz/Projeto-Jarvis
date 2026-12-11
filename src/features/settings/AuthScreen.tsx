"use client";

import { CoreOrb } from "@/features/voice/CoreOrb";
import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Card, Input } from "@/components/ui";
import { useAuth } from "@/components/Providers";
import { friendlyError } from "@/lib/errors";
import { evaluatePassword, isValidUsername, normalizeUsername, USERNAME_RULES } from "@/lib/password";
import { getServerUrl, isValidServerUrl, setServerUrl } from "@/auth/serverConfig";
import { usernameAvailable } from "@/auth/authClient";

type Mode = "login" | "signup";

const BAR_COLORS = ["bg-danger", "bg-orange-500", "bg-yellow-500", "bg-success"];

export function PasswordMeter({ password }: { password: string }) {
  const s = evaluatePassword(password);
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${password && i <= s.level ? BAR_COLORS[s.level] : "bg-surface-2"}`} />
          ))}
        </div>
        <span className="w-24 text-right text-xs text-muted">{password ? `Senha ${s.label}` : "Senha"}</span>
      </div>
      <ul className="space-y-0.5 text-xs">
        {s.requirements.map((r) => (
          <li key={r.id} className={r.met ? "text-success" : "text-muted"}>
            {r.met ? "✓" : "○"} {r.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const [server, setServer] = useState(() => getServerUrl());
  const [mode, setMode] = useState<Mode>("login");
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const strength = evaluatePassword(password);

  const switchMode = (m: Mode) => {
    setMode(m);
    setMessage(null);
  };

  const validateSignup = (): string | null => {
    const u = normalizeUsername(username);
    if (!isValidUsername(u)) return `Username inválido. ${USERNAME_RULES}`;
    if (u.includes("@")) return "O username não é o e-mail. Escolha um nome de usuário curto, como joao.silva.";
    if (!strength.acceptable) return "Escolha uma senha mais forte: no mínimo 8 caracteres e nível \"média\" ou superior.";
    if (password !== confirm) return "A confirmação não é igual à senha.";
    return null;
  };

  const usernameTaken = async (u: string): Promise<boolean | null> => {
    const free = await usernameAvailable(u);
    return free === null ? null : !free;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      // Servidor é opcional (Avançado). Em branco = conta local, só neste aparelho.
      if (server.trim() && !isValidServerUrl(server)) {
        setMessage({ text: "O endereço do servidor em Avançado não é válido (use https://...). Deixe em branco para usar sem servidor.", error: true });
        return;
      }
      setServerUrl(server);
      if (mode === "login") {
        await signIn(identifier.trim(), password);
        try {
          window.sessionStorage.setItem("jarvis.just_logged_in", "1"); // consumido pelo registro do aparelho (evento login)
        } catch {
          /* sem sessionStorage: o evento de login não é registrado */
        }
      } else {
        const problem = validateSignup();
        if (problem) {
          setMessage({ text: problem, error: true });
          return;
        }
        const u = normalizeUsername(username);
        if ((await usernameTaken(u)) === true) {
          setMessage({ text: "Esse username já está em uso. Escolha outro.", error: true });
          return;
        }
        await signUp({ username: u, email: email.trim() || undefined, password, display_name: displayName.trim() || undefined });
      }
    } catch (err) {
      const text = friendlyError(err);
      const detail = err instanceof Error ? err.message : String(err);
      // Erro inesperado: mostra o detalhe técnico para ser possível diagnosticar pelo celular.
      setMessage({ text: text === friendlyError(null) ? `${text} (detalhe: ${detail.slice(0, 200)})` : text, error: true });
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "login" ? "Entrar" : "Criar conta";

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-8">
      <div className="anim-in w-full max-w-sm space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-4 flex justify-center" aria-hidden><span className="pointer-events-none"><CoreOrb state="idle" size={56} /></span></div>
          <h1 className="text-2xl font-semibold">JARVIS</h1>
          <p className="mt-1 text-sm text-muted">Seu assistente pessoal</p>
        </div>
        <Card>
          <form onSubmit={submit} className="space-y-4" noValidate={mode === "signup"}>
            <h2 className="font-medium">{title}</h2>
            {mode === "login" ? (
              <Input label="Usuário ou e-mail" autoComplete="username" autoCapitalize="none" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
            ) : null}
            {mode === "signup" ? (
              <>
                <Input label="E-mail (opcional)" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input
                  label="Username"
                  autoComplete="username"
                  autoCapitalize="none"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="joao.silva"
                />
                <p className="-mt-2 text-xs text-muted">{USERNAME_RULES} Não é o seu e-mail.</p>
                <Input label="Nome de exibição (opcional)" autoComplete="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </>
            ) : null}
            {(
              <Input
                label="Senha"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={mode === "signup" ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
            {mode === "signup" ? (
              <>
                <PasswordMeter password={password} />
                <Input label="Confirmar senha" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                {confirm && password !== confirm ? <p className="-mt-2 text-xs text-danger">As senhas não são iguais.</p> : null}
              </>
            ) : null}
            {message ? (
              <p className={`text-sm ${message.error ? "text-danger" : "text-success"}`} role="alert">
                {message.text}
              </p>
            ) : null}
            <Button type="submit" className="w-full" loading={busy}>
              {title}
            </Button>
            <details className="text-sm">
              <summary className="min-h-9 cursor-pointer text-muted">Avançado</summary>
              <div className="space-y-2 pt-2">
                <Input label="Servidor JARVIS (opcional)" type="url" autoCapitalize="none" inputMode="url" value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://jarvis.seudominio.com" />
                <p className="text-xs text-muted">Em branco, a conta fica só neste aparelho e não sincroniza. Com um servidor, as contas e a sincronização entre aparelhos passam por ele.</p>
              </div>
            </details>
          </form>
        </Card>
        <div className="flex flex-col items-center gap-1 text-sm text-muted">
          {mode !== "login" ? (
            <button className="min-h-9 underline" onClick={() => switchMode("login")}>
              Já tenho conta
            </button>
          ) : (
            <>
              <button className="min-h-9 underline" onClick={() => switchMode("signup")}>
                Criar uma conta
              </button>
              <p className="max-w-xs text-center text-xs">Sem servidor, a conta fica só neste aparelho. Não há recuperação de senha: anote a sua. Dentro do app, em Segurança, você troca a senha estando conectado.</p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
