import { localChangePassword, localLogin, localRegister, localUsernameAvailable } from "../src/auth/localAuth";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

let pass = 0, fail = 0;
const ok = (c: boolean, n: string) => { c ? pass++ : fail++; console.log(`${c ? "ok  " : "FAIL"} ${n}`); };
const rejects = async (f: () => Promise<unknown>, code: string) => { try { await f(); return false; } catch (e: any) { return e.code === code; } };

(async () => {
  const u = await localRegister({ username: "Luiz.Teste", password: "Senha#Forte123", display_name: "Luiz" });
  ok(u.username === "luiz.teste" && !!u.id, "cria conta local (username normalizado)");
  ok(!JSON.stringify([...store.values()]).includes("Senha#Forte123"), "senha nunca fica em texto puro");
  ok(!localUsernameAvailable("LUIZ.teste"), "username ocupado detectado");
  ok(await rejects(() => localRegister({ username: "luiz.teste", password: "outra1234!" }), "username_taken"), "bloqueia username repetido");
  ok((await localLogin("luiz.teste", "Senha#Forte123")).id === u.id, "login por username");
  await localRegister({ username: "maria", email: "Maria@x.com", password: "Maria#Forte1" });
  ok((await localLogin("MARIA@x.com", "Maria#Forte1")).username === "maria", "login por e-mail");
  ok(await rejects(() => localLogin("luiz.teste", "errada"), "invalid_credentials"), "senha errada recusada");
  ok(await rejects(() => localLogin("naoexiste", "qualquer"), "invalid_credentials"), "usuário inexistente: mesma mensagem");
  ok(await rejects(() => localRegister({ username: "m2", email: "maria@x.com", password: "Maria#Forte1" }), "email_taken"), "bloqueia e-mail repetido");
  ok(await rejects(() => localChangePassword(u.id, "errada", "Nova#Senha123"), "invalid_credentials"), "troca de senha exige a atual");
  await localChangePassword(u.id, "Senha#Forte123", "Nova#Senha123");
  ok(await rejects(() => localLogin("luiz.teste", "Senha#Forte123"), "invalid_credentials"), "senha antiga deixa de valer");
  ok((await localLogin("luiz.teste", "Nova#Senha123")).id === u.id, "senha nova vale e o id é o mesmo");
  // Conta só com nome (sem username/e-mail): identificador interno automático, login pelo nome.
  const n1 = await localRegister({ password: "abc123", display_name: "Luiz Antônio" });
  ok(/^luizantonio-[0-9a-f]{6}$/.test(n1.username) && n1.email === null, "conta só com nome: username interno automático");
  ok((await localLogin("luiz antônio", "abc123")).id === n1.id, "login pelo nome (sem diferenciar maiúsculas)");
  const n2 = await localRegister({ password: "outra99", display_name: "Luiz Antônio" });
  ok(n2.id !== n1.id && n2.username !== n1.username, "mesmo nome em outra conta: identificadores distintos");
  ok((await localLogin("Luiz Antônio", "outra99")).id === n2.id && (await localLogin("Luiz Antônio", "abc123")).id === n1.id, "nomes iguais: vale quem tem a senha");
  ok(await rejects(() => localLogin("Luiz Antônio", "errada"), "invalid_credentials"), "nome certo e senha errada recusados");
  console.log(`\n${pass}/${pass + fail} verificações passaram`);
  process.exit(fail ? 1 : 0);
})();
