import { telegram } from "./telegram.js";
import { checkTarget, executeAction } from "./moderation.js";

export function ownerRevision(m, bot) {
  if (!bot.owner_id || m.from?.id !== bot.owner_id || m.from.is_bot || m.sender_chat ||
      m.forward_origin || m.via_bot || m.sender_business_bot || m.is_automatic_forward) return null;
  return bot.revision;
}

// Match the entire command. Never infer a target from names, quotes or chat history.
function parseCommand(text) {
  const slash = text.match(/^\/(ban|mute|delete)(?:@(\w+))?(?:\s+([1-9]\d{0,15}))?$/i);
  if (slash) return { action: slash[1].toLowerCase(), bot: slash[2], id: Number(slash[3]) || null };
  const chinese = text.match(/^(?:@(\w+)[\s，,]+)?(?:请|麻烦)?(?:帮我)?(?:把(他|她|这个人|这个用户|这条消息))?(封禁|禁言|删除)(他|她|这个人|这个用户|这条消息)?[。！!]?$/);
  if (!chinese || (chinese[2] && chinese[4])) return null;
  const target = chinese[2] || chinese[4];
  const action = { 封禁: "ban", 禁言: "mute", 删除: "delete" }[chinese[3]];
  if (target && (action === "delete") !== (target === "这条消息")) return null;
  return { action, bot: chinese[1] };
}

async function reply(env, m, text) {
  await telegram(env, "sendMessage", {
    chat_id: m.chat.id, message_thread_id: m.is_topic_message ? m.message_thread_id : undefined,
    reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true }, text,
  });
  return true;
}

export async function ownerCommand(env, m, bot, revision) {
  if (!m.text || !m.from || m.from.is_bot || m.sender_chat) return false;
  const text = m.text.trim();
  if (m.chat.type === "private" && text === "/muse_id") {
    return reply(env, m, "你的 Telegram 用户 ID 为 " + m.from.id +
      (revision == null ? "，当前未获得全局指令权限。" : "，已绑定为全局最高权限账号。"));
  }
  if (revision == null || !["group", "supergroup"].includes(m.chat.type)) return false;
  const command = parseCommand(text);
  if (!command) return false;
  if (command.bot && command.bot.toLowerCase() !== bot.username) return true;
  if (m.date < Date.now() / 1000 - 600) return true;

  const { action, id } = command;
  const target = m.reply_to_message;
  const user_id = id ?? target?.from?.id;
  const chat_id = m.chat.id;
  if (id && (target || m.external_reply || action === "delete")) {
    return reply(env, m, "请只选一种方式指定目标。删除消息必须直接回复该消息。");
  }
  if (!Number.isSafeInteger(user_id) || user_id <= 0 || user_id === m.from.id ||
      (!id && (!target?.message_id || target.sender_chat || target.from.is_bot ||
        (target.chat && target.chat.id !== chat_id)))) {
    return reply(env, m, "请直接回复本群普通成员的消息，再发送 /ban、/mute 或 /delete。");
  }
  if (action === "mute" && m.chat.type !== "supergroup") return reply(env, m, "仅超级群支持禁言。");
  try {
    await checkTarget(env, { chat_id, bot_id: bot.id, type: m.chat.type }, action, user_id);
  } catch (error) {
    const messages = {
      missing_admin_right: "机器人缺少对应的群管理员权限。",
      protected_member: "只能处理普通成员，不能处理群主、管理员、机器人或已受限成员。",
    };
    return reply(env, m, messages[error.message] || "无法核实群权限或目标成员，未执行。");
  }

  // One reservation per command across all bots, conditional on the same owner binding.
  const message_id = target?.message_id ?? null;
  const reserved = await env.DB.prepare(`INSERT INTO moderation_log
    (chat_id,message_id,user_id,muse_name,action,reason,actor_id,target_message_id)
    SELECT ?,?,?,?,?, '全局账号直接指令',owner_id,? FROM bridge_settings WHERE owner_id=? AND revision=?
    ON CONFLICT(chat_id,message_id) DO NOTHING`)
    .bind(chat_id, m.message_id, user_id, "@" + bot.username, action, message_id, m.from.id, revision).run();
  if (!reserved.meta.changes) return true;
  const result = await executeAction(env, { chat_id, message_id, user_id, action, log_id: m.message_id });
  const success = { delete: "已删除目标消息。", ban: "已封禁目标成员。", mute: "已禁言目标成员 1 小时。" };
  return reply(env, m, { success: success[action], failed: "Telegram 拒绝了操作。", unknown: "结果未确认，请在群里核实。" }[result]);
}
