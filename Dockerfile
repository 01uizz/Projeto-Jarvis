# Servidor JARVIS (contas, sincronização, versões, proxy de IA). NÃO é o site da Vercel.
# Precisa do Node 22 (usa node:sqlite) e de um DISCO PERSISTENTE montado em /data.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY server ./server
COPY src ./src
ENV NODE_ENV=production JARVIS_DB=/data/jarvis-server.db PORT=8787 HOST=0.0.0.0
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "--tsconfig", "tsconfig.json", "server/main.ts"]
