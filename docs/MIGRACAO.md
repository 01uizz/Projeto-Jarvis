# Migração de dados do Supabase (opcional)

O Supabase está pausado e o usuário decidiu não usá-lo. **Nenhum migrador foi escrito**, e contas antigas **não** foram migradas: é necessário criar a conta nova no servidor JARVIS.
Se um dia for necessário: restaurar o projeto, exportar as tabelas (esquema em `docs/legado-supabase/`) e importar via `/sync/push` com a conta nova. Senhas antigas não são portáveis (hash diferente).
