import { BridgeError, receive } from "./telegram.js";
import { adminAuth, botEnv, digest, hookSecret, saveLegacyKey } from "./security.js";
import { admin } from "./admin.js";
import { jobFile, poll, ready, report } from "./queue.js";
import { observeGroup } from "./groups.js";
import { ownerCommand, ownerRevision } from "./owner.js";
import { expireHistory } from "./private-context.js";

function json(data, status = 200, retryAfter) {
  const headers = { "Cache-Control": "no-store" };
  if (retryAfter) headers["Retry-After"] = String(retryAfter);
  return Response.json(data, { status, headers });
}

async function readJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new BridgeError(400, "invalid_json");
  }
}

async function readUpload(request) {
  const limit = 8 * 1024 * 1024;
  const length = request.headers.get("Content-Length");
  if (!length) throw new BridgeError(411, "content_length_required");
  if (Number(length) > limit + 256 * 1024) throw new BridgeError(413, "file_too_large");
  let form, event;
  try {
    form = await request.formData();
    event = JSON.parse(form.get("event"));
  } catch {
    throw new BridgeError(400, "invalid_multipart");
  }
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || form.getAll("file").length !== 1) {
    throw new BridgeError(400, "invalid_attachment");
  }
  if (file.size > limit) throw new BridgeError(413, "file_too_large");
  return { event, file };
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path.startsWith("/api/")) {
    const auth = await adminAuth(request, env, path, readJson);
    if (auth) return auth;
    if (path === "/api/state" && request.method === "GET") return json(await admin(env, path));
    if (request.method !== "POST") throw new BridgeError(405, "method_not_allowed");
    return json(await admin(env, path, await readJson(request), url.origin));
  }
  if (request.method === "GET" || request.method === "HEAD") {
    if (path === "/admin" || path === "/admin/") return Response.redirect(url.origin + "/", 302);
    const asset = await env.ASSETS.fetch(request);
    const res = new Response(asset.body, asset);
    res.headers.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("Cache-Control", "no-cache");
    return res;
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const hook = path.match(/^\/telegram(?:\/(\d+))?$/);
  if (hook) {
    const secret = hook[1] ? await hookSecret(env, hook[1]) : env.WEBHOOK_SECRET;
    if (!secret || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) throw new BridgeError(403, "forbidden");
    const bot = await env.DB.prepare(`SELECT id,id AS bot_id,username,token_box,owner_id,revision
      FROM channels CROSS JOIN bridge_settings WHERE id=?`)
      .bind(Number(hook[1] || env.BOT_TOKEN?.split(":")[0] || 0)).first();
    if (!bot || Boolean(hook[1]) !== Boolean(bot.token_box)) throw new BridgeError(503, "bot_unavailable");
    const update = await readJson(request);
    if (!await observeGroup(env.DB, update, bot) && update.message) {
      const runtime = await botEnv(env, bot);
      const revision = ownerRevision(update.message, bot);
      if (!await ownerCommand(runtime, update.message, bot, revision)) {
        await receive(update, runtime, ctx, bot, revision);
      }
    }
    return json({ ok: true });
  }
  if (path === "/v1/ready") {
    const { signal_id } = await readJson(request);
    return json(await ready(env.DB, signal_id));
  }
  if (!["/v1/check", "/v1/poll", "/v1/event", "/v1/file"].includes(path)) return json({ error: "not_found" }, 404);
  const key = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!key) throw new BridgeError(401, "unauthorized");
  const hash = await digest(key);
  const muse = await env.DB.prepare(`SELECT m.id,m.bot_id,m.enabled,m.prompt,m.last_poll,m.signal_id,c.token_box,
    (m.key_hash IS NOT NULL AND m.key_box IS NULL) AS needs_box,
    m.groups_mode,m.shared_groups,m.attachments,m.users
    FROM muses m JOIN channels c ON c.id=m.bot_id
    WHERE m.key_hash=? OR (m.id='main' AND m.key_hash IS NULL AND ?=1)`)
    .bind(hash, Number(key === env.MUSE_KEY)).first();
  if (!muse) throw new BridgeError(401, "unauthorized");
  if (muse.needs_box) ctx.waitUntil(saveLegacyKey(env, muse.id, hash, key));
  if (path === "/v1/check") {
    const { signal_id } = await readJson(request);
    if (!muse.signal_id || signal_id !== muse.signal_id) throw new BridgeError(403, "signal_mismatch");
    return json({ ok: true, enabled: Boolean(muse.enabled) });
  }
  const runtime = await botEnv(env, muse);
  if (path === "/v1/poll") return json(await poll(runtime, ctx, muse));
  if (path === "/v1/file") return jobFile(runtime, await readJson(request), muse);
  if (request.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
    if (!muse.attachments) throw new BridgeError(403, "attachments_disabled");
    const { event, file } = await readUpload(request);
    return json(await report(runtime, event, muse, file));
  }
  return json(await report(runtime, await readJson(request), muse));
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (error instanceof BridgeError) {
        return json({ error: error.message, retry_after: error.retryAfter }, error.status, error.retryAfter);
      }
      // Never log Telegram URLs, message bodies or authorization headers.
      return json({ error: "temporarily_unavailable" }, 503, 3);
    }
  },
  async scheduled(event, env) {
    await expireHistory(env.DB).run();
    // Share one trigger with the daily maintenance run at 02:17 UTC.
    const scheduled = new Date(event.scheduledTime);
    if (scheduled.getUTCHours() !== 2 || scheduled.getUTCMinutes() !== 17) return;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM login_limits WHERE expires<=unixepoch()"),
      env.DB.prepare("DELETE FROM moderation_log WHERE created<=unixepoch()-2592000"),
      env.DB.prepare("DELETE FROM group_messages WHERE created<=unixepoch()-21600"),
      env.DB.prepare("DELETE FROM jobs WHERE done < unixepoch()-172800"),
      env.DB.prepare("UPDATE jobs SET shared_reply=NULL WHERE shared_reply IS NOT NULL AND done<=unixepoch()-21600"),
      env.DB.prepare("DELETE FROM jobs WHERE done IS NULL AND created < unixepoch()-604800 AND until_ts<=unixepoch()"),
    ]);
  },
};
