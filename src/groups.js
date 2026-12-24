import { botEnv, hookSecret } from "./security.js";
import { BridgeError, telegram } from "./telegram.js";
import { permitted, rightsOf } from "./moderation.js";

const groupChat = chat => chat?.type === "group" || chat?.type === "supergroup";
const memberStatus = m => m.status === "restricted" && !m.is_member ? "left" : m.status;
const remember = (db, chat) => db.prepare(`INSERT INTO chat_groups(chat_id,title,chat_type) VALUES(?,?,?)
  ON CONFLICT(chat_id) DO UPDATE SET title=coalesce(nullif(excluded.title,''),title),chat_type=excluded.chat_type
  WHERE (excluded.title!='' AND title!=excluded.title) OR chat_type IS NOT excluded.chat_type`)
  .bind(chat.id, chat.title || "", chat.type);

export async function observeGroup(db, update, bot) {
  const change = update.my_chat_member;
  const chat = change?.chat ?? update.message?.chat;
  if (!groupChat(chat)) return false;
  const member = change?.new_chat_member;
  const status = member ? memberStatus(member) : "unknown";
  const record = member
    ? saveRights(db, chat, bot.id, access(chat, member, false))
    : db.prepare("INSERT OR IGNORE INTO group_bots(chat_id,bot_id) VALUES(?,?)").bind(chat.id, bot.id);
  await db.batch([remember(db, chat), record]);
  return Boolean(change) || /^\/muse_scan(?:@\w+)?\s*$/i.test(update.message?.text ?? "");
}

export async function directory(db) {
  const [groups, bots] = await db.batch([
    db.prepare(`SELECT chat_id,title,turns,full_chat,chat_type,prompt,rules,moderator_id,actions FROM chat_groups
      UNION ALL SELECT DISTINCT CAST(g.value AS INTEGER),'',0,0,NULL,'','',NULL,'[]' FROM muses m,json_each(m.groups) g
      WHERE NOT EXISTS(SELECT 1 FROM chat_groups WHERE chat_id=CAST(g.value AS INTEGER))
      ORDER BY title,chat_id`),
    db.prepare("SELECT * FROM group_bots"),
  ]);
  return { groups: groups.results.map(g => ({ ...g, actions: JSON.parse(g.actions) })), memberships: bots.results };
}

function access(chat, member, privacyOff) {
  const status = memberStatus(member);
  const admin = ["creator", "administrator"].includes(status);
  const joined = admin || ["member", "restricted"].includes(status);
  const permissions = status === "restricted" ? member : chat.permissions;
  const allowed = key => Number(admin || (joined && Boolean(permissions?.[key])));
  const rights = rightsOf(chat.type, member);
  return [status, allowed("can_send_messages"), allowed("can_send_photos"),
    allowed("can_send_documents"), Number(joined && (admin || Boolean(privacyOff))),
    Number(rights.can_delete), Number(rights.can_restrict)];
}

function saveRights(db, chat, botId, rights) {
  return db.prepare(`INSERT INTO group_bots
    (chat_id,bot_id,status,can_send,can_photo,can_document,read_all,can_delete,can_restrict,checked)
    VALUES(?,?,?,?,?,?,?,?,?,unixepoch())
    ON CONFLICT(chat_id,bot_id) DO UPDATE SET status=excluded.status,can_send=excluded.can_send,
      can_photo=excluded.can_photo,can_document=excluded.can_document,read_all=excluded.read_all,
      can_delete=excluded.can_delete,can_restrict=excluded.can_restrict,checked=excluded.checked`)
    .bind(chat.id, botId, ...rights);
}

async function channel(env, id) {
  const row = await env.DB.prepare("SELECT id AS bot_id,token_box FROM channels WHERE id=? AND connected=1")
    .bind(id).first();
  if (!row) throw new BridgeError(400, "请先连接机器人");
  return botEnv(env, row);
}

// Subscribe only an existing webhook managed by this bridge. Never take over another URL.
export async function prepareScan(env, id, origin) {
  const runtime = await channel(env, id);
  const [me, hook] = await Promise.all([telegram(runtime, "getMe"), telegram(runtime, "getWebhookInfo")]);
  const url = origin + (runtime === env ? "/telegram" : "/telegram/" + id);
  if (me.id !== id || hook.url !== url) throw new BridgeError(409, "接收地址不匹配，请检查机器人绑定");
  if (hook.allowed_updates?.length && !hook.allowed_updates.includes("my_chat_member")) {
    await telegram(runtime, "setWebhook", {
      url, secret_token: runtime === env ? env.WEBHOOK_SECRET : await hookSecret(env, id),
      allowed_updates: [...hook.allowed_updates, "my_chat_member"],
      max_connections: hook.max_connections ?? 4, drop_pending_updates: false,
    });
  }
  return { ok: true };
}

export async function probe(env, { bot_id, chat_id }) {
  if (!Number.isSafeInteger(chat_id) || chat_id >= 0) throw new BridgeError(400, "群 ID 应为负整数");
  const runtime = await channel(env, bot_id);
  const db = env.DB;
  let chat, rights;
  try {
    chat = await telegram(runtime, "getChat", { chat_id });
    if (!groupChat(chat) || chat.id !== chat_id) throw new BridgeError(400, "仅支持群聊");
    const member = await telegram(runtime, "getChatMember", { chat_id, user_id: bot_id });
    const me = await telegram(runtime, "getMe");
    rights = access(chat, member, me.can_read_all_group_messages);
  } catch (error) {
    if (!/^telegram_getChat(Member)?_(400|403)$/.test(error.message)) throw error;
    await db.prepare(`UPDATE group_bots SET status='unavailable',can_send=NULL,can_photo=NULL,
      can_document=NULL,read_all=NULL,can_delete=NULL,can_restrict=NULL,checked=unixepoch()
      WHERE chat_id=? AND bot_id=?`).bind(chat_id, bot_id).run();
    return { found: false };
  }
  await db.batch([remember(db, chat), saveRights(db, chat, bot_id, rights)]);
  return { found: Boolean(rights[1] || ["member","restricted"].includes(rights[0])) };
}

export async function saveGroup(db, { chat_id, turns, participants, full_chat = false,
  prompt = "", rules = "", moderator_id = null, actions = [] }) {
  if (!Number.isSafeInteger(chat_id) || chat_id >= 0 || !Array.isArray(participants) ||
      typeof full_chat !== "boolean" || (full_chat && !participants.length) ||
      ![0, 2, 3, 4, 5, 6].includes(turns) || (turns && new Set(participants).size < 2)) {
    throw new BridgeError(400, "自动讨论需要至少两位助手，总发言次数为 2 至 6 次");
  }
  if ([prompt,rules].some(s => typeof s !== "string" || s.length > 6000)) {
    throw new BridgeError(400, "群提示词和群规各限 6000 字");
  }
  const { results } = await db.prepare(`SELECT m.id,m.enabled,m.groups_mode,m.groups,b.can_send,b.read_all,
    b.can_delete,b.can_restrict,g.chat_type FROM muses m LEFT JOIN group_bots b ON b.bot_id=m.bot_id AND b.chat_id=?
    LEFT JOIN chat_groups g ON g.chat_id=b.chat_id`).bind(chat_id).all();
  const key = String(chat_id);
  if (full_chat && !results.some(m => participants.includes(m.id) && m.read_all && m.can_send)) {
    throw new BridgeError(400, "至少一位参与者需能读取普通群消息并发言，请授权后刷新权限");
  }
  for (const id of participants) {
    const m = results.find(row => row.id === id);
    if (!m?.enabled || m.groups_mode === "off" || (m.groups !== "[]" && !JSON.parse(m.groups).includes(key))) {
      throw new BridgeError(400, "请先在助手的访问设置中允许此群");
    }
    if (turns && !m.can_send) throw new BridgeError(400, "请先探测群聊，确认参与者可发言");
  }
  const selection = JSON.stringify(participants);
  const mod = results.find(m => m.id === moderator_id);
  if (!Array.isArray(actions) || (moderator_id === null ? actions.length :
      !full_chat || !mod?.can_send || !mod.read_all || !participants.includes(moderator_id) ||
      !rules.trim() || !actions.length || actions.some(a => !permitted(mod.chat_type, mod, a)))) {
    throw new BridgeError(400, "请填写群规，开启全部群消息，并为参与助手选择已获授权的群管操作");
  }
  await db.batch([
    db.prepare(`INSERT INTO chat_groups(chat_id,turns,full_chat,revision,prompt,rules,moderator_id,actions)
      VALUES(?,?,?,1,?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET turns=excluded.turns,
      full_chat=excluded.full_chat,revision=revision+1,prompt=excluded.prompt,rules=excluded.rules,
      moderator_id=excluded.moderator_id,actions=excluded.actions`)
      .bind(chat_id, turns, Number(full_chat), prompt.trim(), rules.trim(), moderator_id, JSON.stringify(actions)),
    db.prepare(`UPDATE muses SET shared_groups=json_insert(shared_groups,'$[#]',?)
      WHERE id IN (SELECT value FROM json_each(?)) AND ? NOT IN (SELECT value FROM json_each(shared_groups))`)
      .bind(key, selection, key),
    db.prepare(`UPDATE muses SET shared_groups=(SELECT json_group_array(value) FROM json_each(shared_groups) WHERE value!=?)
      WHERE id NOT IN (SELECT value FROM json_each(?)) AND ? IN (SELECT value FROM json_each(shared_groups))`)
      .bind(key, selection, key),
    db.prepare(`UPDATE jobs SET done=unixepoch(),payload=NULL,lease=NULL WHERE chat_id=? AND (discussion_turn>0 OR ambient=1)
      AND done IS NULL AND busy_until<=unixepoch()`).bind(chat_id),
    db.prepare("DELETE FROM group_messages WHERE chat_id=? AND ?=0").bind(chat_id, Number(full_chat)),
  ]);
  return { ok: true };
}
