import { BridgeError } from "./telegram.js";

const utf8 = new TextEncoder();
const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
function base64(data) {
  // A full multilingual reply can exceed the runtime's argument limit.
  const bytes = new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}
export const newKey = () => base64(crypto.getRandomValues(new Uint8Array(32)))
  .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export const digest = async s => base64(await crypto.subtle.digest("SHA-256", utf8.encode(s)));

async function cipher(env) {
  const raw = await crypto.subtle.digest("SHA-256", utf8.encode("token:" + env.BRIDGE_KEY));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(env, id, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(String(id)) }, await cipher(env), utf8.encode(token));
  return base64(iv) + "." + base64(encrypted);
}

export async function unseal(env, id, box) {
  const [iv, data] = box.split(".");
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(iv), additionalData: utf8.encode(String(id)) },
    await cipher(env), bytes(data));
  return new TextDecoder().decode(raw);
}

export async function botEnv(env, row) {
  if (!row.token_box) {
    if (!env.BOT_TOKEN?.startsWith(row.bot_id + ":")) throw new BridgeError(503, "原机器人 Token 与绑定不符");
    return env;
  }
  return { DB: env.DB, BRIDGE_KEY: env.BRIDGE_KEY, BOT_TOKEN: await unseal(env, row.bot_id, row.token_box) };
}

export async function saveLegacyKey(env, id, hash, key) {
  const box = await seal(env, "muse:" + id, key);
  // A concurrent rotation must never be overwritten by a late request.
  await env.DB.prepare("UPDATE muses SET key_box=? WHERE id=? AND key_hash=? AND key_box IS NULL")
    .bind(box, id, hash).run();
}

async function sign(key, text) {
  const k = await crypto.subtle.importKey("raw", utf8.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64(await crypto.subtle.sign("HMAC", k, utf8.encode(text)))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export const hookSecret = (env, id) => sign(env.BRIDGE_KEY, "webhook:" + id);
const session = (env, exp) => sign(env.BRIDGE_KEY, "admin:" + exp + ":" + env.ADMIN_PASSWORD);
const cookie = (value, seconds) => ({
  "Set-Cookie": `__Host-muse=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`,
  "Cache-Control": "no-store",
});

export async function adminAuth(req, env, path, readJson) {
  if (!env.ADMIN_PASSWORD || !env.BRIDGE_KEY) throw new BridgeError(503, "请配置 ADMIN_PASSWORD 和 BRIDGE_KEY");
  if (req.method === "POST" && (req.headers.get("Origin") !== new URL(req.url).origin ||
      !req.headers.get("Content-Type")?.startsWith("application/json"))) throw new BridgeError(403, "来源无效");
  const now = Math.floor(Date.now() / 1000);
  if (path === "/api/logout" && req.method === "POST") {
    return Response.json({ ok: true }, { headers: cookie("", 0) });
  }
  if (path === "/api/login" && req.method === "POST") {
    const ip = await digest(req.headers.get("CF-Connecting-IP") || "local");
    const row = await env.DB.prepare("SELECT * FROM login_limits WHERE ip_hash=?").bind(ip).first();
    if (row?.expires > now && row.fails >= 8) throw new BridgeError(429, "尝试过多，请稍后再试", row.expires - now);
    const { password } = await readJson(req);
    if (typeof password !== "string" || await digest(password) !== await digest(env.ADMIN_PASSWORD)) {
      await env.DB.prepare(`INSERT INTO login_limits VALUES(?,1,unixepoch()+300)
        ON CONFLICT(ip_hash) DO UPDATE SET fails=CASE WHEN expires<=unixepoch() THEN 1 ELSE fails+1 END,
        expires=CASE WHEN expires<=unixepoch() THEN excluded.expires ELSE expires END`).bind(ip).run();
      throw new BridgeError(401, "管理密码不正确");
    }
    if (row) await env.DB.prepare("DELETE FROM login_limits WHERE ip_hash=?").bind(ip).run();
    const exp = now + 43200;
    return Response.json({ ok: true }, { headers: cookie(exp + "." + await session(env, exp), 43200) });
  }
  const match = req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-muse=(\d+)\.([\w-]+)(?:;|$)/);
  if (!match || Number(match[1]) <= now || match[2] !== await session(env, match[1])) {
    throw new BridgeError(401, "请重新登录");
  }
}
