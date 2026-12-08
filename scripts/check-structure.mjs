// Verificação estrutural (sem npm install): imports resolvem, nenhum arquivo-fonte é ignorado pelo git,
// módulos nativos só em bridge/native.ts, sem service_role/chaves no código.  Uso: node scripts/check-structure.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const src = join(root, "src");
const errors = [];
const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) && files.push(p);
  }
})(src);

const EXT = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];
const resolves = (base) => EXT.some((e) => existsSync(base + e) && statSync(base + e).isFile());
const re = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

for (const f of files) {
  const text = readFileSync(f, "utf8");
  const rel = relative(root, f);
  for (const m of text.matchAll(re)) {
    const spec = m[1];
    if (spec.startsWith("@/")) {
      if (!resolves(join(src, spec.slice(2)))) errors.push(`${rel}: import não resolve: ${spec}`);
    } else if (spec.startsWith(".")) {
      if (!resolves(resolve(dirname(f), spec))) errors.push(`${rel}: import relativo não resolve: ${spec}`);
    } else if (/^@capacitor/.test(spec) && rel !== join("src", "android", "bridge", "native.ts") && rel !== join("src", "data", "adapters", "capacitorSqlite.ts")) {
      errors.push(`${rel}: módulo nativo ${spec} fora de src/android/bridge/native.ts e de src/data/adapters/capacitorSqlite.ts`);
    }
  }
  if (/service_role/.test(text) && !/\.test\(|\* .*service_role|\/\/.*service_role/.test(text)) errors.push(`${rel}: menciona service_role`);
  // O JARVIS não concede permissão a si mesmo: ferramentas e provedores de IA nunca importam as funções que alteram permissões/autonomia
  if (/features[\\/]agent[\\/]/.test(rel) && /\b(setPermission|setAutonomy)\b/.test(text)) errors.push(`${rel}: agente/ferramentas não podem alterar permissões nem autonomia`);
  if (/eyJ[A-Za-z0-9_-]{30,}|sb_secret_[A-Za-z0-9]/.test(text)) errors.push(`${rel}: possível segredo no código`);
}

// Nenhum arquivo de src/ pode estar no .gitignore (causa do erro "Can't resolve '@/android/...' na Vercel")
try {
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  const rels = files.map((f) => relative(root, f));
  for (const extra of ["public/sw.js", "scripts/android/make-config.mjs", ".github/workflows/android.yml"]) if (existsSync(join(root, extra))) rels.push(extra);
  let out = "";
  try {
    out = execFileSync("git", ["check-ignore", ...rels], { cwd: root, encoding: "utf8" });
  } catch (e) {
    out = e.status === 1 ? "" : String(e.stdout ?? "");
  }
  for (const line of out.split("\n").filter(Boolean)) errors.push(`ignorado pelo .gitignore (não iria para o GitHub): ${line}`);
} catch {
  console.log("git indisponível: checagem de .gitignore ignorada");
}

console.log(`${files.length} arquivos TS/TSX verificados`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("OK: imports resolvem, nada em src/ é ignorado pelo git, módulos nativos isolados, sem segredos.");
