const $ = id => document.getElementById(id);
const node = (tag, text, className = "") => {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = className;
  return item;
};
const roles = {
  creator: "群主", administrator: "管理员", member: "普通成员", restricted: "受限成员",
  left: "已退出", kicked: "已移除", unknown: "待探测", unavailable: "无法访问",
};
const actions = { delete:"删除当前消息", mute:"禁言 1 小时", ban:"封禁发言人" };
export const groupName = g => g.title || "群聊 " + g.chat_id;

export function choice(value, name, checked, detail) {
  const label = node("label", "", "choice");
  const input = node("input", "");
  input.type = "checkbox";
  input.value = value;
  input.checked = Boolean(checked);
  const title = node("span", name);
  title.append(node("small", detail));
  label.append(input, title);
  return label;
}

export function groupPanel({ api, action, notice, canLeave, show, markDirty, access, revealSelection }) {
  let state, group, mode, scanning = false;
  const selected = () => Array.from($("speakers").querySelectorAll("input:checked"), el => el.value);
  const membership = bot => state.memberships.find(b => b.chat_id === group.chat_id && b.bot_id === bot);
  const participates = (m, g) => m.shared_groups.includes(String(g.chat_id));
  const currentMode = g => g.turns ? "auto" : state.muses.some(m => participates(m, g)) ? "context" : "solo";
  const checkedActions = () => Array.from($("guardActions").querySelectorAll("input:checked"), el => el.value);

  function view(name) {
    for (const tab of $("groupTabs").children) tab.setAttribute("aria-pressed", String(tab.dataset.view === name));
    for (const section of document.querySelectorAll("[data-group]")) section.hidden = section.dataset.group !== name;
    if (name === "guard") loadLog();
  }
  for (const tab of $("groupTabs").children) tab.onclick = () => view(tab.dataset.view);
  $("editRules").onclick = () => { view("rules"); $("groupRules").focus(); };
  $("groupPrompt").oninput = $("groupRules").oninput = markDirty;
  $("ruleTemplate").onclick = () => {
    if ($("groupRules").value && !confirm("替换当前群规？")) return;
    $("groupRules").value = "允许正常讨论和分享相关链接。明确的刷单、博彩推广可删除。不要因发言包含链接、引用广告或举报他人而处罚。无法确认时交由人工判断。";
    markDirty();
  };

  async function loadLog() {
    const log = $("modLog");
    const loading = node("p", "正在读取近期操作…");
    log.replaceChildren(loading);
    $("loadLog").disabled = true;
    let entries;
    try {
      const result = await api("moderation-log", { chat_id: group.chat_id });
      entries = result.entries;
    } catch (error) {
      loading.className = "error";
      loading.textContent = "记录加载失败，请刷新重试。" + error.message;
      return;
    } finally {
      if (loading.isConnected) $("loadLog").disabled = false;
    }
    if (!loading.isConnected) return;
    const statuses = { success:"已执行", failed:"执行失败", unknown:"结果未确认" };
    log.replaceChildren(...entries.map(item => {
      const line = node("article", "");
      line.append(node("b", [item.muse_name, actions[item.action], statuses[item.outcome]].join(" · ")),
        node("small", [new Date(item.created*1000).toLocaleString("zh-CN"), "目标用户 " + item.user_id,
          item.actor_id && "发令者 " + item.actor_id, (item.actor_id ? "指令 " : "消息 ") + item.message_id,
          item.target_message_id && "目标消息 " + item.target_message_id].filter(Boolean).join(" · ")),
        node("p", item.reason));
      return line;
    }));
    if (!entries.length) log.append(node("p", "本群暂无操作记录。"));
  }
  $("loadLog").onclick = loadLog;

  function renderActions(active) {
    const muse = state.muses.find(m => m.id === $("moderator").value);
    $("guardOptions").hidden = !muse;
    $("guardActions").replaceChildren();
    if (!muse) { $("banWarning").hidden = true; return; }
    const rights = membership(muse.bot_id);
    for (const [key, name] of Object.entries(actions)) {
      const missing = key === "delete" ? !rights?.can_delete && "需要删除消息权限" :
        key === "mute" && group.chat_type !== "supergroup" ? "仅超级群支持" :
        !rights?.can_restrict && "需要限制成员权限";
      const label = choice(key, name, !missing && active.includes(key), missing || "已获得 Telegram 权限");
      label.querySelector("input").disabled = Boolean(missing);
      $("guardActions").append(label);
    }
    $("banWarning").hidden = !checkedActions().includes("ban");
  }
  function renderGuard(id, active) {
    const full = mode !== "solo" && $("reading").value === "all";
    const select = $("moderator");
    select.replaceChildren(new Option("关闭智能群管", ""));
    const ids = selected();
    for (const m of state.muses) {
      const info = membership(m.bot_id);
      const reason = !full ? "未开启全部群消息" : !ids.includes(m.id) ? "未参与本群" :
        !info?.can_send || !info.read_all || !(info.can_delete || info.can_restrict) ? "缺少管理权限" : "";
      const bot = state.channels.find(c => c.id === m.bot_id);
      const option = new Option(m.name + " · @" + bot.username + (reason ? " · " + reason : ""), m.id);
      option.disabled = Boolean(reason);
      select.add(option);
    }
    select.value = id || "";
    $("guardHint").textContent = !full ? "请先在「接话与权限」选择自由接话或自动讨论，并开启全部群消息。" :
      "请选择已参与本群的管理员。授权后请刷新权限，并在「提示词与群规」写明处理条件。";
    renderActions(active);
  }
  $("moderator").onchange = () => { renderActions([]); markDirty(); };
  $("guardActions").onchange = () => { $("banWarning").hidden = !checkedActions().includes("ban"); markDirty(); };

  function preview() {
    const ids = selected();
    const members = state.muses.filter(m => ids.includes(m.id));
    $("participants").hidden = mode === "solo";
    $("discussion").hidden = mode !== "auto";
    const full = $("reading").value === "all";
    $("readInfo").textContent = full
      ? "需至少一位机器人是管理员，或已关闭隐私模式并重新入群。保留同话题最近 20 条获准读取的群消息作为上下文，最多回看 6 小时。普通消息也会唤醒助手，可选择不发言。桥外机器人还需 Telegram 投递其消息。"
      : "只有提及或回复机器人时才会触发。其他成员的日常聊天不会加入上下文。";
    for (const button of $("modes").children) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    $("sequence").replaceChildren();
    if (mode === "auto" && members.length >= 2) {
      for (let i = 0; i < Number($("turns").value); i++) {
        if (i) $("sequence").append(node("span", "→"));
        $("sequence").append(node("b", members[i % members.length].name));
      }
    }
    let hint = "群内仍需用户 @ 或回复机器人。";
    if (mode !== "solo" && members.length < (mode === "auto" ? 2 : 1)) hint = mode === "auto" ? "请选择至少两位助手。" : "请选择参与助手。";
    else if (mode !== "solo" && full && !members.some(m => membership(m.bot_id)?.read_all && membership(m.bot_id)?.can_send)) hint = "尚无参与者能读取普通群消息并发言，请授权后刷新权限。";
    else if (mode === "auto" && members.some(m => !membership(m.bot_id)?.can_send)) hint = "先刷新权限，确认每位参与者都可发言。";
    else if (mode !== "solo" && full) hint = "无需 @，普通消息也会消耗 Muse 额度。";
    if (group.turns || group.full_chat) hint += " 保存会取消尚未发出的接话任务。";
    $("groupHint").textContent = hint;
    renderGuard($("moderator").value, checkedActions());
  }

  function renderRights() {
    $("botRights").replaceChildren();
    for (const bot of state.channels) {
      const info = membership(bot.id);
      const row = node("div", "", "rightRow");
      const title = node("b", "@" + bot.username);
      title.append(node("small", roles[info?.status] || "未确认入群"));
      const tags = node("div", "", "tags");
      if (info?.can_send != null && !["left", "kicked"].includes(info.status)) {
        for (const [key, yes, no] of [["can_send","可发言","禁言"],["can_photo","图片","禁图片"],
          ["can_document","文档","禁文档"],["read_all","可读普通群消息","隐私模式"]]) {
          tags.append(node("span", info[key] ? yes : no, info[key] ? "allowed" : ""));
        }
        if (info.can_delete) tags.append(node("span", "可删消息", "allowed"));
        if (info.can_restrict) tags.append(node("span", "可限制成员", "allowed"));
      } else tags.append(node("small", info?.status === "unavailable" ? "请核对成员身份" : "暂无权限数据"));
      row.append(title, tags, node("small", info?.checked ? new Date(info.checked * 1000).toLocaleString("zh-CN",
        { month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit" }) : "待刷新"));
      $("botRights").append(row);
    }
    if (!state.channels.length) $("botRights").textContent = "请先连接 Telegram 机器人。";
  }

  function renderMembers() {
    $("speakers").replaceChildren();
    for (const m of state.muses) {
      const bot = state.channels.find(c => c.id === m.bot_id);
      const unavailable = !m.enabled ? "已暂停" : m.groups_mode === "off" ? "群聊关闭" :
        m.groups.length && !m.groups.includes(String(group.chat_id)) ? "未开放本群" : "";
      const label = choice(m.id, m.name, !unavailable && participates(m, group),
        "@" + bot.username + " · " + (unavailable || (m.groups_mode === "list" ? "仅白名单" : "全群可用")));
      label.querySelector("input").disabled = Boolean(unavailable);
      const row = node("div", "", "member");
      row.append(label);
      if (unavailable) {
        const link = node("button", "调整访问", "link");
        link.onclick = () => access(m);
        row.append(link);
      }
      $("speakers").append(row);
    }
    if (!state.muses.length) $("speakers").textContent = "请先创建 Muse。";
  }

  function open(g) {
    const hadFocus = $("chatList").contains(document.activeElement);
    group = g;
    show(state);
    $("chatCount").textContent = state.groups.length;
    $("chatList").replaceChildren(...state.groups.map(item => {
      const button = node("button", "");
      const title = node("span", groupName(item));
      const summary = { solo:"独立回复", context:item.full_chat ? "自由接话" : "互看回复", auto:"自动讨论" }[currentMode(item)];
      title.append(node("small", summary + (item.moderator_id ? " · 已设群管" : "")));
      button.append(title);
      button.setAttribute("aria-current", String(item === g));
      button.onclick = () => { if (!scanning && item !== group && canLeave()) open(item); };
      return button;
    }));
    revealSelection($("chatList"), hadFocus);
    $("emptyGroups").hidden = Boolean(g);
    $("groupDetail").hidden = $("saveGroup").hidden = !g;
    $("findHelp").open = !g;
    $("scanCommands").replaceChildren(...state.channels.filter(c => c.connected).map(c => {
      const command = "/muse_scan@" + c.username;
      const button = node("button", command);
      button.onclick = async () => {
        try { await navigator.clipboard.writeText(command); notice("命令已复制"); }
        catch { notice("请手动复制命令"); }
      };
      return button;
    }));
    if (!g) return;
    $("chatTitle").textContent = groupName(g);
    $("chatId").textContent = (g.chat_type === "supergroup" ? "超级群" : "群聊") + " · ID " + g.chat_id;
    $("groupPrompt").value = g.prompt || "";
    $("groupRules").value = g.rules || "";
    $("modLog").replaceChildren();
    $("turns").value = g.turns || 3;
    mode = currentMode(g);
    $("reading").value = g.full_chat || mode === "solo" ? "all" : "direct";
    renderRights();
    renderMembers();
    preview();
    renderGuard(g.moderator_id, g.actions || []);
    if (!$("guard").hidden) loadLog();
  }

  async function reload(id) {
    state = await api("state");
    open(state.groups.find(g => g.chat_id === id) || state.groups[0]);
  }
  action("myGroups", async () => {
    if (!$("groupPage").hidden || !canLeave()) return;
    await reload(group?.chat_id);
  });
  for (const button of $("modes").children) button.onclick = () => {
    if (mode === button.dataset.mode) return;
    mode = button.dataset.mode;
    markDirty();
    preview();
  };
  $("speakers").onchange = $("turns").onchange = $("reading").onchange = () => { markDirty(); preview(); };

  async function scan(id) {
    if (scanning || !canLeave()) return;
    scanning = true;
    const status = $("scanStatus");
    status.hidden = false;
    status.textContent = "正在检查已连接的机器人…";
    const locked = ["groupDetail","manualGroup","myMuses","bots","scan","startScan"];
    for (const key of locked) $(key).inert = true;
    try {
      const latest = await api("state");
      const bots = latest.channels.filter(c => c.connected);
      if (!bots.length) { status.textContent = "请先连接 Telegram 机器人。"; return; }
      const ids = id ? [id] : latest.groups.map(g => g.chat_id);
      let done = 0, failures = 0;
      const found = new Set();
      await Promise.all(bots.map(async bot => {
        if (!id) {
          try { await api("scan", { bot_id: bot.id }); }
          catch { failures++; }
        }
        for (const chat_id of ids) {
          try {
            const result = await api("probe", { chat_id, bot_id: bot.id });
            if (result.found) found.add(chat_id);
          } catch { failures++; }
          status.textContent = "正在核对机器人权限 · " + (++done) + " / " + (bots.length * ids.length);
        }
      }));
      await reload(id ?? group?.chat_id);
      status.textContent = (ids.length ? "已确认加入 " + found.size + " 个群聊。" : "还没有群聊记录，请在群里发送下方识别命令。") +
        (failures ? "有 " + failures + " 项检查失败，请核对机器人绑定后重试。" : "");
    } catch (error) {
      status.textContent = "群聊探测未完成，请重新探测。";
      throw error;
    } finally {
      for (const key of locked) $(key).inert = false;
      scanning = false;
    }
  }
  action("scan", () => scan());
  action("startScan", () => scan());
  action("refreshGroup", () => scan(group.chat_id));
  action("manualGroup", () => scan(Number($("manualId").value)), "submit");

  action("saveGroup", async () => {
    const participants = mode === "solo" ? [] : selected();
    if (mode !== "solo" && participants.length < (mode === "auto" ? 2 : 1)) {
      view("chat");
      const next = $("speakers").querySelector("input:enabled:not(:checked),button");
      (next || $("reading")).focus();
      throw new Error(participants.length ? "讨论需要至少两位助手" : "请选择参与助手");
    }
    const turns = mode === "auto" ? Number($("turns").value) : 0;
    const full_chat = mode !== "solo" && $("reading").value === "all";
    const prompt = $("groupPrompt").value, rules = $("groupRules").value;
    const moderator_id = $("moderator").value || null;
    const actions = checkedActions();
    if (moderator_id && (!full_chat || !participants.includes(moderator_id))) {
      view("guard");
      $("moderator").focus();
      throw new Error("值班助手需要参与全部群消息，请调整参与者或关闭智能群管");
    }
    if (moderator_id && !rules.trim()) {
      $("editRules").click();
      throw new Error("请先写明群规与处理方式");
    }
    if (moderator_id && !actions.length) {
      view("guard");
      ($("guardActions").querySelector("input:enabled") || $("moderator")).focus();
      throw new Error("请选择群管操作或关闭智能群管");
    }
    if (actions.includes("ban") && (moderator_id !== group.moderator_id || !group.actions.includes("ban")) &&
        !confirm("允许这位 Muse 自主封禁发言人？超级群会同时清除该成员的历史消息，无法恢复。")) return;
    await api("group", { chat_id: group.chat_id, turns, participants, full_chat, prompt, rules, moderator_id, actions });
    await reload(group.chat_id);
    notice("群聊设置已保存");
  });
  $("applyGroup").onclick = () => $("saveGroup").click();
}
