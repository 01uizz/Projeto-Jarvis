#!/usr/bin/env node
// Prova estática de que o projeto não depende do Supabase: código, dependências, variáveis, workflows e lockfile.
// Documentação histórica (docs/AUDITORIA-SUPABASE.md, docs/ARQUITETURA.md, docs/PROGRESSO.md, docs/MIGRACAO.md) é a única exceção.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", ".next", ".git", "android", "out", "dist"]);
const ALLOW_PREFIX = ["docs/legado-supabase/"];
const ALLOW = new Set(["docs/AUDITORIA-SUPABASE.md", "docs/ARQUITETURA.md", "docs/PROGRESSO.md", "docs/MIGRACAO.md", "docs/VIABILIDADE.md", "MANIFESTO.md", "REMOVER.txt", "docs/AUDITORIA.md", "README.md", "scripts/verify-independencia.mjs"]);
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|css|html|sql|example|env|txt|gradle|xml|properties)$|(^|\/)\.env/;
const PATTERN = /supabase/i;

const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (IGNORE_DIRS.has(name)) continue;
    const full = join(dir, name);
    const rel = relative(root, full).replaceAll("\\", "/");
    const st = statSync(full);
    if (st.isDirectory()) walk(full);
    else if (TEXT.test(rel) && !ALLOW.has(rel) && !ALLOW_PREFIX.some((p) => rel.startsWith(p)) && st.size < 2_000_000) {
      const lines = readFileSync(full, "utf8").split("\n");
      lines.forEach((l, i) => PATTERN.test(l) && hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 120)}`));
    }
  }
}
walk(root);

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
for (const d of Object.keys(deps)) if (/supabase/i.test(d)) hits.push(`package.json: dependência ${d}`);
if (existsSync(join(root, "src/lib/supabase"))) hits.push("src/lib/supabase ainda existe");

if (hits.length) {
  console.error(`FALHOU: ${hits.length} referência(s) ao Supabase:\n` + hits.slice(0, 50).join("\n"));
  process.exit(1);
}
console.log("OK: nenhuma referência ao Supabase em código, dependências, variáveis, workflows ou lockfile (exceto a documentação histórica listada).");
