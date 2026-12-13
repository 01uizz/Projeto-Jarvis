import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { COMMON_COLUMNS, SYNC_TABLES } from "../src/data/schema";
import { checkCredentials, handleInbound, normalizePhone, parseInbound, sendText, validateSettings, verifyChallenge, verifySignature } from "./connectors/whatsapp";
import type { WhatsAppConfig } from "./connectors/whatsapp";

export interface ServerOptions {
  dbPath?: string;
  secret: string;
  accessTtlSec?: number;
  refreshTtlSec?: number;
  now?: () => number;
  /** Falhas de login por janela antes de bloquear. */
  maxLoginFailures?: number;
  allowRegistration?: boolean;
  /** Token para publicar versões do app (POST /releases). Sem ele, a publicação fica desativada. */
  adminToken?: string;
  /** Chama o provedor de IA (chave só no servidor). Sem isso, /ai/complete responde 501. */
  aiComplete?: (system: string, user: string) => Promise<string>;
  /** WhatsApp Business Cloud API (Meta). Sem isso, as rotas do WhatsApp respondem 501. */
  whatsapp?: WhatsAppConfig;
  /** Usuário dono do servidor (único que pode usar o WhatsApp). Sem isso, vale o primeiro usuário cadastrado. */
  ownerUsername?: string;
  /** Para testes: substitui o fetch usado para falar com a Meta. */
  fetchFn?: typeof fetch;
}

const SERVER_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL, username_lower TEXT NOT NULL UNIQUE, email TEXT, email_lower TEXT UNIQUE, display_name TEXT, pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL, device_name TEXT, platform TEXT, refresh_hash TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, expires_at INTEGER NOT NULL, revoked_at TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY CHECK (id = 1), v INTEGER NOT NULL);
INSERT OR IGNORE INTO counter (id, v) VALUES (1, 0);
CREATE TABLE IF NOT EXISTS server_rows (user_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL, data TEXT NOT NULL, field_ts TEXT NOT NULL, rev INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (user_id, table_name, row_id));
CREATE INDEX IF NOT EXISTS server_rows_seq ON server_rows (user_id, seq);
CREATE TABLE IF NOT EXISTS ops_seen (user_id TEXT NOT NULL, op_id TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (user_id, op_id));
CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL, field TEXT NOT NULL, lost_value TEXT, lost_ts TEXT, kept_ts TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, version_name TEXT NOT NULL, version_code INTEGER NOT NULL UNIQUE, release_notes TEXT, min_android_version TEXT, download_url TEXT, is_required INTEGER NOT NULL DEFAULT 0, published_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS login_failures (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures (key, at);
CREATE TABLE IF NOT EXISTS wa_seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wa_replies (sender TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wa_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wa_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, sender TEXT NOT NULL, replied INTEGER NOT NULL, reason TEXT NOT NULL, reply_text TEXT);
`;

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code = "error") {
    super(message);
  }
}

const b64 = (b: Buffer) => b.toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export interface JarvisServer {
  server: Server;
  db: DatabaseSync;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createJarvisServer(opts: ServerOptions): JarvisServer {
  if (!opts.secret || opts.secret.length < 16) throw new Error("JARVIS_SECRET precisa ter ao menos 16 caracteres.");
  const clock = opts.now ?? (() => Date.now());
  const accessTtl = opts.accessTtlSec ?? 900;
  const refreshTtl = opts.refreshTtlSec ?? 60 * 60 * 24 * 90;
  const maxFail = opts.maxLoginFailures ?? 5;
  const db = new DatabaseSync(opts.dbPath ?? ":memory:");
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(SERVER_SCHEMA);
  const iso = () => new Date(clock()).toISOString();
  const listeners = new Map<string, Set<ServerResponse>>();

  const tx = <T,>(fn: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const nextSeq = () => {
    db.prepare("UPDATE counter SET v = v + 1 WHERE id = 1").run();
    return Number((db.prepare("SELECT v FROM counter WHERE id = 1").get() as { v: number }).v);
  };

  // ---------- tokens e senhas ----------
  const sign = (payload: object) => {
    const body = b64(Buffer.from(JSON.stringify(payload)));
    return `${body}.${b64(createHmac("sha256", opts.secret).update(body).digest())}`;
  };
  const verifyToken = (token: string): { uid: string; sid: string; did: string; exp: number } => {
    const [body, sig] = token.split(".");
    if (!body || !sig) throw new HttpError(401, "Sessão inválida.", "bad_token");
    const good = createHmac("sha256", opts.secret).update(body).digest();
    const got = Buffer.from(sig, "base64url");
    if (got.length !== good.length || !timingSafeEqual(got, good)) throw new HttpError(401, "Sessão inválida.", "bad_token");
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.exp * 1000 < clock()) throw new HttpError(401, "Sessão expirada.", "expired");
    return p;
  };
  const hashPassword = (pw: string, salt: string) => scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  const checkPassword = (pw: string, salt: string, hash: string) => {
    const a = Buffer.from(hashPassword(pw, salt), "hex");
    const b = Buffer.from(hash, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  };

  interface Device { id: string; name?: string; platform?: string }
  const issueSession = (uid: string, device: Device) => {
    const sid = randomUUID();
    const refresh = b64(randomBytes(32));
    db.prepare("INSERT INTO sessions (id, user_id, device_id, device_name, platform, refresh_hash, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)").run(sid, uid, device.id, device.name ?? null, device.platform ?? null, sha(refresh), iso(), iso(), clock() + refreshTtl * 1000);
    return tokens(uid, sid, device.id, refresh);
  };
  const tokens = (uid: string, sid: string, did: string, refresh: string) => ({
    access_token: sign({ uid, sid, did, exp: Math.floor(clock() / 1000) + accessTtl }),
    refresh_token: refresh,
    expires_in: accessTtl,
    session_id: sid,
  });
  const requireAuth = (req: IncomingMessage) => {
    const h = req.headers.authorization ?? "";
    if (!h.startsWith("Bearer ")) throw new HttpError(401, "Entre na sua conta.", "no_token");
    const p = verifyToken(h.slice(7));
    const s = db.prepare("SELECT revoked_at, expires_at FROM sessions WHERE id = ? AND user_id = ?").get(p.sid, p.uid) as { revoked_at: string | null; expires_at: number } | undefined;
    if (!s || s.revoked_at) throw new HttpError(401, "Este aparelho foi desconectado da conta.", "revoked");
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(iso(), p.sid);
    return p;
  };

  const userPublic = (u: any) => ({ id: u.id, username: u.username, email: u.email, display_name: u.display_name });

  // ---------- sincronização ----------
  const cleanData = (table: string, data: Record<string, unknown>) => {
    const spec = SYNC_TABLES[table];
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(data)) {
      if (k === "_changed") continue;
      if ((COMMON_COLUMNS as readonly string[]).includes(k) || k in spec.columns) out[k] = data[k];
    }
    return out;
  };

  function applyOp(uid: string, op: any) {
    const seen = db.prepare("SELECT result FROM ops_seen WHERE user_id = ? AND op_id = ?").get(uid, op.op_id) as { result: string } | undefined;
    if (seen) return { ...JSON.parse(seen.result), duplicate: true };
    const table = String(op.table);
    const spec = SYNC_TABLES[table];
    if (!spec || spec.global) throw new HttpError(400, `Tabela não sincronizável: ${table}`, "bad_table");
    if (!op.row_id || typeof op.data !== "object" || op.data === null) throw new HttpError(400, "Operação inválida.", "bad_op");
    const incoming = cleanData(table, op.data);
    const changed: string[] = Array.isArray(op.data._changed) ? op.data._changed.map(String) : Object.keys(incoming);
    const ts = String(incoming.updated_at ?? iso());
    const cur = db.prepare("SELECT data, field_ts, rev FROM server_rows WHERE user_id = ? AND table_name = ? AND row_id = ?").get(uid, table, op.row_id) as { data: string; field_ts: string; rev: number } | undefined;
    const row: Record<string, unknown> = cur ? JSON.parse(cur.data) : { id: op.row_id, user_id: uid, created_at: incoming.created_at ?? ts, deleted_at: null };
    const fts: Record<string, string> = cur ? JSON.parse(cur.field_ts) : {};
    const lost: string[] = [];
    const fields = op.op === "delete" ? ["deleted_at"] : changed;
    for (const f of fields) {
      if (f in { id: 1, user_id: 1, rev: 1, created_at: 1, updated_at: 1, origin_device_id: 1 }) continue;
      if (!(f in spec.columns) && f !== "deleted_at") continue;
      const prev = fts[f];
      if (prev && prev > ts) {
        lost.push(f);
        db.prepare("INSERT INTO conflicts (id, user_id, table_name, row_id, field, lost_value, lost_ts, kept_ts, created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(randomUUID(), uid, table, op.row_id, f, JSON.stringify(incoming[f] ?? null), ts, prev, iso());
        continue;
      }
      row[f] = incoming[f] ?? null;
      fts[f] = ts;
    }
    const seq = nextSeq();
    row.user_id = uid;
    row.id = op.row_id;
    row.updated_at = ts > String(row.updated_at ?? "") ? ts : row.updated_at;
    row.origin_device_id = incoming.origin_device_id ?? row.origin_device_id ?? null;
    const rev = (cur?.rev ?? 0) + 1;
    row.rev = rev;
    db.prepare("INSERT INTO server_rows (user_id, table_name, row_id, data, field_ts, rev, seq) VALUES (?,?,?,?,?,?,?) ON CONFLICT (user_id, table_name, row_id) DO UPDATE SET data = excluded.data, field_ts = excluded.field_ts, rev = excluded.rev, seq = excluded.seq").run(uid, table, op.row_id, JSON.stringify(row), JSON.stringify(fts), rev, seq);
    const result = { op_id: op.op_id, status: lost.length ? "merged_with_conflicts" : "applied", lost_fields: lost, seq, row };
    db.prepare("INSERT INTO ops_seen (user_id, op_id, result) VALUES (?,?,?)").run(uid, op.op_id, JSON.stringify(result));
    return result;
  }

  const notify = (uid: string, seq: number) => {
    for (const res of listeners.get(uid) ?? []) res.write(`event: change\ndata: ${seq}\n\n`);
  };

  // ---------- HTTP ----------
  const readJson = (req: IncomingMessage, limit = 5_000_000): Promise<any> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > limit) { reject(new HttpError(413, "Requisição grande demais.", "too_big")); req.destroy(); }
        else chunks.push(c);
      });
      req.on("end", () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(new HttpError(400, "JSON inválido.", "bad_json")); }
      });
      req.on("error", reject);
    });
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS" });
    res.end(JSON.stringify(body));
  };

  const failuresKey = (id: string) => `login:${id.toLowerCase()}`;
  const recentFailures = (key: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?").get(key, clock() - 15 * 60_000) as { n: number }).n);

  /** O WhatsApp pertence a UMA pessoa: o dono do servidor. Outros usuários cadastrados não enviam nem mudam nada. */
  const isOwner = (uid: string) => {
    if (opts.ownerUsername) return !!db.prepare("SELECT 1 FROM users WHERE id = ? AND username_lower = ?").get(uid, opts.ownerUsername.toLowerCase());
    const first = db.prepare("SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1").get() as { id: string } | undefined;
    return first?.id === uid;
  };
  const requireOwner = (uid: string) => {
    if (!isOwner(uid)) throw new HttpError(403, "Só o dono do servidor pode usar o WhatsApp.", "not_owner");
  };
  /** Configuração efetiva: o que o dono salvou pelo app vale mais que as variáveis de ambiente. */
  const effectiveWa = (): WhatsAppConfig | undefined => {
    const base = opts.whatsapp;
    if (!base) return undefined;
    const row = db.prepare("SELECT v FROM wa_settings WHERE k = 'auto_reply'").get() as { v: string } | undefined;
    if (!row) return base;
    try {
      const s = JSON.parse(row.v) as { enabled: boolean; allowed: string[]; ownerName: string; maxPerHour: number };
      return { ...base, autoReply: { enabled: s.enabled, allowed: s.allowed, ownerName: s.ownerName, maxPerHour: s.maxPerHour } };
    } catch {
      return base;
    }
  };
  const recentAi = (key: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?").get(key, clock() - 60_000) as { n: number }).n);

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const m = req.method ?? "GET";
    const path = url.pathname;
    if (m === "OPTIONS") return send(res, 204, {});
    if (path === "/health") return send(res, 200, { ok: true, service: "jarvis-server", time: iso() });

    if (path === "/releases" && m === "GET") {
      const rows = db.prepare("SELECT * FROM releases ORDER BY version_code DESC LIMIT ?").all(Math.min(Number(url.searchParams.get("limit") ?? 10) || 10, 50)) as any[];
      return send(res, 200, { releases: rows.map((r) => ({ ...r, is_required: !!r.is_required })) });
    }
    if (path === "/releases" && m === "POST") {
      const tok = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (!opts.adminToken || tok.length !== opts.adminToken.length || !timingSafeEqual(Buffer.from(tok), Buffer.from(opts.adminToken))) throw new HttpError(403, "Não autorizado.", "forbidden");
      const b = await readJson(req);
      if (!b.version_name || !Number.isInteger(b.version_code)) throw new HttpError(400, "Informe version_name e version_code.", "bad_release");
      db.prepare("INSERT INTO releases (id, version_name, version_code, release_notes, min_android_version, download_url, is_required, published_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (version_code) DO UPDATE SET version_name = excluded.version_name, release_notes = excluded.release_notes, min_android_version = excluded.min_android_version, download_url = excluded.download_url, is_required = excluded.is_required").run(randomUUID(), String(b.version_name), b.version_code, b.release_notes ?? null, b.min_android_version ?? null, b.download_url ?? null, b.is_required ? 1 : 0, iso());
      return send(res, 201, { ok: true });
    }
    // ---- WhatsApp (webhook público, verificado pela Meta com token e assinatura HMAC) ----
    if (path === "/webhooks/whatsapp" && m === "GET") {
      const wa = opts.whatsapp;
      if (!wa) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      const ch = verifyChallenge(url.searchParams, wa.verifyToken);
      if (ch === null) throw new HttpError(403, "Token de verificação inválido.", "forbidden");
      res.writeHead(200, { "content-type": "text/plain" });
      return void res.end(ch);
    }
    if (path === "/webhooks/whatsapp" && m === "POST") {
      const wa = effectiveWa();
      if (!wa) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > 1_000_000) throw new HttpError(413, "Pedido grande demais.", "too_large");
        chunks.push(c as Buffer);
      }
      const raw = Buffer.concat(chunks);
      if (!verifySignature(raw, req.headers["x-hub-signature-256"] as string | undefined, wa.appSecret)) throw new HttpError(403, "Assinatura inválida.", "bad_signature");
      let payload: unknown;
      try { payload = JSON.parse(raw.toString("utf8")); } catch { throw new HttpError(400, "JSON inválido.", "bad_json"); }
      const fetchFn = opts.fetchFn ?? fetch;
      const results: Array<{ id: string; replied: boolean; reason: string }> = [];
      for (const msg of parseInbound(payload)) {
        try {
          const r = await handleInbound(wa, msg, {
            aiComplete: opts.aiComplete,
            send: (to, body) => sendText(wa, to, body, fetchFn),
            seen: (id) => {
              const had = db.prepare("SELECT 1 FROM wa_seen WHERE id = ?").get(id);
              if (!had) db.prepare("INSERT INTO wa_seen (id, at) VALUES (?,?)").run(id, clock());
              return !!had;
            },
            repliesLastHour: (from) => Number((db.prepare("SELECT COUNT(*) AS n FROM wa_replies WHERE sender = ? AND at > ?").get(from, clock() - 3_600_000) as { n: number }).n),
            logReply: (from) => void db.prepare("INSERT INTO wa_replies (sender, at) VALUES (?,?)").run(from, clock()),
          });
          results.push({ id: msg.id, replied: r.replied, reason: r.reason });
          if (r.reason !== "auto_reply_off" && r.reason !== "duplicate") {
            db.prepare("INSERT INTO wa_log (at, sender, replied, reason, reply_text) VALUES (?,?,?,?,?)").run(clock(), normalizePhone(msg.from) ?? msg.from, r.replied ? 1 : 0, r.reason, r.text ?? null);
            db.prepare("DELETE FROM wa_log WHERE id <= (SELECT MAX(id) FROM wa_log) - 500").run();
          }
        } catch (e) {
          console.error("whatsapp: falha ao tratar mensagem", e);
          results.push({ id: msg.id, replied: false, reason: "error" });
        }
      }
      return send(res, 200, { ok: true, results });
    }
    if (path === "/auth/username-available" && m === "GET") {
      const u = (url.searchParams.get("u") ?? "").trim().toLowerCase();
      const taken = !u || !!db.prepare("SELECT 1 FROM users WHERE username_lower = ?").get(u);
      return send(res, 200, { available: !taken });
    }
    if (path === "/auth/register" && m === "POST") {
      if (opts.allowRegistration === false) throw new HttpError(403, "Cadastro desativado neste servidor.", "closed");
      const b = await readJson(req);
      const username = String(b.username ?? "").trim();
      const email = b.email ? String(b.email).trim() : null;
      const password = String(b.password ?? "");
      if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) throw new HttpError(400, "Nome de usuário: 3 a 32 letras, números, ponto, hífen ou _.", "bad_username");
      if (password.length < 8) throw new HttpError(400, "A senha precisa ter ao menos 8 caracteres.", "weak_password");
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "E-mail inválido.", "bad_email");
      if (db.prepare("SELECT 1 FROM users WHERE username_lower = ?").get(username.toLowerCase())) throw new HttpError(409, "Este nome de usuário já está em uso.", "username_taken");
      if (email && db.prepare("SELECT 1 FROM users WHERE email_lower = ?").get(email.toLowerCase())) throw new HttpError(409, "Este e-mail já está cadastrado.", "email_taken");
      const salt = b64(randomBytes(16));
      const user = { id: b.id && /^[0-9a-f-]{36}$/i.test(String(b.id)) ? String(b.id) : randomUUID(), username, email, display_name: String(b.display_name ?? username) };
      db.prepare("INSERT INTO users (id, username, username_lower, email, email_lower, display_name, pw_salt, pw_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(user.id, username, username.toLowerCase(), email, email ? email.toLowerCase() : null, user.display_name, salt, hashPassword(password, salt), iso());
      const device: Device = { id: String(b.device?.id ?? randomUUID()), name: b.device?.name, platform: b.device?.platform };
      return send(res, 201, { user: userPublic(user), ...issueSession(user.id, device) });
    }
    if (path === "/auth/login" && m === "POST") {
      const b = await readJson(req);
      const ident = String(b.identifier ?? "").trim();
      const key = failuresKey(ident);
      if (recentFailures(key) >= maxFail) throw new HttpError(429, "Muitas tentativas. Tente de novo em alguns minutos.", "rate_limited");
      const u = db.prepare("SELECT * FROM users WHERE username_lower = ? OR email_lower = ?").get(ident.toLowerCase(), ident.toLowerCase()) as any;
      const good = u ? checkPassword(String(b.password ?? ""), u.pw_salt, u.pw_hash) : (hashPassword("x", "y"), false);
      if (!good) {
        db.prepare("INSERT INTO login_failures (key, at) VALUES (?,?)").run(key, clock());
        throw new HttpError(401, "Usuário ou senha incorretos.", "bad_credentials");
      }
      db.prepare("DELETE FROM login_failures WHERE key = ?").run(key);
      const device: Device = { id: String(b.device?.id ?? randomUUID()), name: b.device?.name, platform: b.device?.platform };
      return send(res, 200, { user: userPublic(u), ...issueSession(u.id, device) });
    }
    if (path === "/auth/refresh" && m === "POST") {
      const b = await readJson(req);
      const s = db.prepare("SELECT * FROM sessions WHERE refresh_hash = ?").get(sha(String(b.refresh_token ?? ""))) as any;
      if (!s || s.revoked_at || s.expires_at < clock()) throw new HttpError(401, "Sessão expirada. Entre novamente.", "bad_refresh");
      const refresh = b64(randomBytes(32));
      db.prepare("UPDATE sessions SET refresh_hash = ?, last_seen_at = ? WHERE id = ?").run(sha(refresh), iso(), s.id);
      return send(res, 200, tokens(s.user_id, s.id, s.device_id, refresh));
    }

    // --- rotas autenticadas ---
    const auth = requireAuth(req);
    if (path === "/auth/logout" && m === "POST") {
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").run(iso(), auth.sid);
      return send(res, 200, { ok: true });
    }
    if (path === "/auth/me" && m === "GET") return send(res, 200, { user: userPublic(db.prepare("SELECT * FROM users WHERE id = ?").get(auth.uid)) });
    if (path === "/auth/password" && m === "POST") {
      const b = await readJson(req);
      const u = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.uid) as any;
      if (!checkPassword(String(b.current_password ?? ""), u.pw_salt, u.pw_hash)) throw new HttpError(401, "Senha atual incorreta.", "bad_credentials");
      if (String(b.new_password ?? "").length < 8) throw new HttpError(400, "A senha precisa ter ao menos 8 caracteres.", "weak_password");
      const salt = b64(randomBytes(16));
      db.prepare("UPDATE users SET pw_salt = ?, pw_hash = ? WHERE id = ?").run(salt, hashPassword(String(b.new_password), salt), auth.uid);
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL").run(iso(), auth.uid, auth.sid);
      return send(res, 200, { ok: true });
    }
    if (path === "/devices" && m === "GET") {
      const rows = db.prepare("SELECT id, device_id, device_name, platform, created_at, last_seen_at, revoked_at FROM sessions WHERE user_id = ? ORDER BY created_at").all(auth.uid);
      return send(res, 200, { devices: rows.map((r: any) => ({ ...r, current: r.id === auth.sid })) });
    }
    const dm = path.match(/^\/devices\/([^/]+)$/);
    if (dm && m === "DELETE") {
      const r = db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").run(iso(), dm[1], auth.uid);
      if (!r.changes) throw new HttpError(404, "Aparelho não encontrado.", "not_found");
      return send(res, 200, { ok: true });
    }
    if (path === "/sync/push" && m === "POST") {
      const b = await readJson(req);
      const ops: any[] = Array.isArray(b.ops) ? b.ops : [];
      if (ops.length > 500) throw new HttpError(400, "Lote grande demais (máx. 500).", "too_many");
      const results: any[] = [];
      let last = 0;
      for (const op of ops) {
        try {
          const r = tx(() => applyOp(auth.uid, op));
          results.push(r);
          if (!r.duplicate && r.seq > last) last = r.seq;
        } catch (e) {
          if (e instanceof HttpError) results.push({ op_id: op?.op_id, status: "rejected", error: e.message, code: e.code });
          else throw e;
        }
      }
      if (last) notify(auth.uid, last);
      return send(res, 200, { results });
    }
    if (path === "/sync/pull" && m === "GET") {
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 500) || 500, 1000);
      const rows = db.prepare("SELECT table_name, data, seq FROM server_rows WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(auth.uid, since, limit) as any[];
      const changes = rows.map((r) => ({ table: r.table_name, seq: Number(r.seq), row: JSON.parse(r.data) }));
      const head = Number((db.prepare("SELECT v FROM counter WHERE id = 1").get() as any).v);
      return send(res, 200, { changes, next: changes.length ? changes[changes.length - 1].seq : since, has_more: changes.length === limit, head });
    }
    if (path === "/sync/conflicts" && m === "GET") return send(res, 200, { conflicts: db.prepare("SELECT * FROM conflicts WHERE user_id = ? ORDER BY created_at DESC LIMIT 200").all(auth.uid) });
    if (path === "/sync/events" && m === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "access-control-allow-origin": "*" });
      res.write("event: hello\ndata: ok\n\n");
      const set = listeners.get(auth.uid) ?? new Set();
      set.add(res);
      listeners.set(auth.uid, set);
      req.on("close", () => set.delete(res));
      return;
    }
    if (path === "/connectors/status" && m === "GET") {
      const wa = effectiveWa();
      const owner = isOwner(auth.uid);
      return send(res, 200, { ai: !!opts.aiComplete, whatsapp: { configured: !!wa && owner, owner, autoReply: !!wa?.autoReply?.enabled && owner } });
    }
    if (path === "/connectors/whatsapp/settings" && m === "GET") {
      requireOwner(auth.uid);
      const wa = effectiveWa();
      if (!wa) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      const ar = wa.autoReply;
      return send(res, 200, { settings: { enabled: !!ar?.enabled, allowed: ar?.allowed ?? [], ownerName: ar?.ownerName ?? "", maxPerHour: ar?.maxPerHour ?? 6 }, aiAvailable: !!opts.aiComplete, webhookPath: "/webhooks/whatsapp" });
    }
    if (path === "/connectors/whatsapp/settings" && m === "PUT") {
      requireOwner(auth.uid);
      if (!opts.whatsapp) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      const b = await readJson(req, 20_000);
      let settings;
      try { settings = validateSettings(b); } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : "Configuração inválida.", "bad_settings"); }
      if (settings.enabled && !opts.aiComplete) throw new HttpError(409, "A resposta automática precisa da IA no servidor (variável ANTHROPIC_API_KEY).", "no_ai");
      db.prepare("INSERT INTO wa_settings (k, v) VALUES ('auto_reply', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(settings));
      return send(res, 200, { settings });
    }
    if (path === "/connectors/whatsapp/test" && m === "POST") {
      requireOwner(auth.uid);
      const wa = effectiveWa();
      if (!wa) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      return send(res, 200, await checkCredentials(wa, opts.fetchFn ?? fetch));
    }
    if (path === "/connectors/whatsapp/log" && m === "GET") {
      requireOwner(auth.uid);
      return send(res, 200, { log: db.prepare("SELECT at, sender, replied, reason, reply_text FROM wa_log ORDER BY id DESC LIMIT 40").all() });
    }
    if (path === "/connectors/whatsapp/send" && m === "POST") {
      requireOwner(auth.uid);
      const wa = effectiveWa();
      if (!wa) throw new HttpError(501, "WhatsApp não configurado neste servidor.", "wa_not_configured");
      const b = await readJson(req, 20_000);
      const to = normalizePhone(String(b.to ?? ""));
      const text = String(b.text ?? "").trim();
      if (!to || !text || text.length > 4000) throw new HttpError(400, "Informe um número válido e o texto da mensagem.", "bad_message");
      const key = `wasend:${auth.uid}`;
      db.prepare("DELETE FROM login_failures WHERE key = ? AND at < ?").run(key, clock() - 60_000);
      if (recentAi(key) >= 20) throw new HttpError(429, "Muitos envios. Aguarde um minuto.", "rate_limited");
      db.prepare("INSERT INTO login_failures (key, at) VALUES (?,?)").run(key, clock());
      try {
        return send(res, 200, await sendText(wa, to, text, opts.fetchFn ?? fetch));
      } catch (e) {
        throw new HttpError(502, e instanceof Error ? e.message : "O WhatsApp recusou o envio.", "wa_failed");
      }
    }
    if (path === "/ai/status" && m === "GET") return send(res, 200, { configured: !!opts.aiComplete });
    if (path === "/ai/complete" && m === "POST") {
      if (!opts.aiComplete) throw new HttpError(501, "IA online não configurada neste servidor.", "ai_not_configured");
      const b = await readJson(req, 200_000);
      if (typeof b.system !== "string" || typeof b.user !== "string" || b.user.length > 8000 || b.system.length > 40000) throw new HttpError(400, "Pedido de IA inválido.", "bad_ai_request");
      const key = `ai:${auth.uid}`;
      db.prepare("DELETE FROM login_failures WHERE key = ? AND at < ?").run(key, clock() - 60_000);
      if (recentAi(key) >= 30) throw new HttpError(429, "Muitos pedidos de IA. Aguarde um minuto.", "rate_limited");
      db.prepare("INSERT INTO login_failures (key, at) VALUES (?,?)").run(key, clock());
      try {
        return send(res, 200, { text: await opts.aiComplete(b.system, b.user) });
      } catch (e) {
        console.error("aiComplete falhou:", e);
        throw new HttpError(502, "O provedor de IA falhou.", "ai_failed");
      }
    }
    if (path === "/backup" && m === "GET") {
      const rows = db.prepare("SELECT table_name, data FROM server_rows WHERE user_id = ? ORDER BY seq").all(auth.uid) as any[];
      return send(res, 200, { format: 1, created_at: iso(), rows: rows.map((r) => ({ table: r.table_name, row: JSON.parse(r.data) })) });
    }
    throw new HttpError(404, "Rota não encontrada.", "not_found");
  }

  const server = createServer((req, res) => {
    route(req, res).catch((e) => {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code });
      console.error("erro interno:", e);
      send(res, 500, { error: "Erro interno do servidor.", code: "internal" });
    });
  });

  return {
    server,
    db,
    listen: (port, host = "127.0.0.1") => new Promise((resolve) => server.listen(port, host, () => resolve((server.address() as any).port))),
    close: () => new Promise((resolve) => { for (const s of listeners.values()) for (const r of s) r.end(); server.close(() => { db.close(); resolve(); }); server.closeAllConnections?.(); }),
  };
}
