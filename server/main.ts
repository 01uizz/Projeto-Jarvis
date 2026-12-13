import { createJarvisServer } from "./app";

const anthropicKey = process.env.ANTHROPIC_API_KEY;
async function aiComplete(system: string, user: string): Promise<string> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": anthropicKey!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.AI_MODEL ?? "claude-haiku-4-5-20251001", max_tokens: 1024, system, messages: [{ role: "user", content: user }] }),
  });
  if (!r.ok) throw new Error(`provedor respondeu ${r.status}`);
  const j = (await r.json()) as { content?: Array<{ type: string; text?: string }> };
  return (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("");
}

const secret = process.env.JARVIS_SECRET ?? "";
if (secret.length < 16) {
  console.error("Defina JARVIS_SECRET (mínimo 16 caracteres). Ex.: openssl rand -hex 32");
  process.exit(1);
}
const waToken = process.env.WHATSAPP_TOKEN, waPhone = process.env.WHATSAPP_PHONE_ID, waVerify = process.env.WHATSAPP_VERIFY_TOKEN, waSecret = process.env.WHATSAPP_APP_SECRET;
const whatsapp = waToken && waPhone && waVerify && waSecret
  ? { token: waToken, phoneNumberId: waPhone, verifyToken: waVerify, appSecret: waSecret, autoReply: { enabled: process.env.WHATSAPP_AUTOREPLY === "1", allowed: (process.env.WHATSAPP_ALLOWED ?? "").split(",").map((s) => s.trim()).filter(Boolean), ownerName: process.env.WHATSAPP_OWNER_NAME ?? "o dono" } }
  : undefined;
const srv = createJarvisServer({ whatsapp, ownerUsername: process.env.JARVIS_OWNER, dbPath: process.env.JARVIS_DB ?? "./data/jarvis-server.db", secret, allowRegistration: process.env.JARVIS_ALLOW_REGISTRATION !== "false", adminToken: process.env.JARVIS_ADMIN_TOKEN, aiComplete: anthropicKey ? aiComplete : undefined });
const port = Number(process.env.PORT ?? 8787);
srv.listen(port, process.env.HOST ?? "0.0.0.0").then((p) => console.log(`JARVIS server em :${p}`));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => srv.close().then(() => process.exit(0)));
