export function hookGuide(origin, id, signal) {
  return `请直接为当前 Muse 配置并启用两项任务。快速钩子 telegram-${id} 设置 poll_interval_secs=5，同时设置每 5 分钟一次的「Telegram 后台补查」。已有则原地更新，不重复创建，不修改其他账号。仅访问 ${origin}，禁止跟随重定向。不要发送测试消息，配置和 dry run 期间不要领取任务。密钥仅通过安全凭据管理录入，禁止放入聊天、任务正文、脚本、日志或 URL。全部请求使用 POST，除附件上传外均用 application/json。

连接器与快速钩子
唤醒后的处理任务和后台补查共用当前 Muse 的安全连接器，由它向上述固定域名注入 Authorization: Bearer <MUSE_KEY>。复用已有凭据，缺少时请让我安全录入。分别确认两种任务均能无人值守地调用 /v1/poll 和 /v1/event。不能自动回传时不要启用对应任务，说明缺少的权限。若不支持二进制或表单，仅启用文字能力。
${fastHook(origin, id, signal)}

Telegram 后台补查
使用 Muse 平台的周期任务功能，在当前账号查找并更新「Telegram 后台补查」，没有才新建。全天每 5 分钟执行一次，若平台限制则选最接近的可用间隔并告知我。不要用聊天提醒、第二个钩子、网页计时器或常驻进程代替。将固定地址、连接器、下列执行步骤和完整处理规则保存到周期任务或后台可访问的共享指令中，关闭所有网页后也能独立执行。

每轮直接用连接器 POST /v1/poll 一次，正文 {}，不等钩子唤醒，也不先查 /v1/ready。job 为 null 时静默结束，不发事件或通知。有任务时按下方规则处理这一个 job，禁止转交给会重新领取的流程。不要把 Telegram 内容转发到 Muse 主聊天。
执行助手命令时，poll 用 yield_ms=90000，event 用 yield_ms=45000，file 和 event-file 用 yield_ms=120000。若命令转入后台，必须用 process.poll 等待同一进程结束并读取结果，不要结束本轮等待通知，也不要重发命令。领取超时或结果未知时，本轮不再领取，等下次调度。补查鉴权失败时只暂停补查并通知我。

启用或恢复补查前，在相同后台环境用无副作用的延时命令验证等待和结果回收。验证失败则保留快速钩子，暂停补查并说明原因。配置后读回两项任务，分别报告连接器校验、dry run、启用状态、补查实际间隔及下次运行时间和时区。未验证关页后回复时请明确说明。

两种任务共用的处理规则`;
}

function fastHook(origin, id, signal) {
  if (!signal) return `仅适用于钩子能安全使用凭据的环境。若钩子无凭据，请让我在面板开启无密钥检测并重新复制说明。正式执行时由钩子用 Authorization: Bearer <MUSE_KEY> 请求 /v1/poll，正文 {}。job 为 null 则静默，否则将完整 job 交给一次处理任务，不要再次领取。dry run 直接静默结束。`;

  const body = JSON.stringify({ signal_id: signal });
  return `检测钩子不使用任何凭据。检测编号是公开标识，不是密钥。在处理任务和补查各自的环境中用连接器 POST /v1/check，正文 ${body}，仅在 ok 和 enabled 都为 true 后启用对应任务。403 表示编号和凭据不匹配或检测已关闭。

以下检测脚本只调用公开的 /v1/ready，不要给它配置连接器或添加授权头。dry run 可只读检测但不能 wake。按平台实际接口适配。如果支持合并尚未处理的重复唤醒，请开启。

#!/usr/bin/env bash
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"
reply=$(curl -q -fsS --max-time 4 -H 'Content-Type: application/json' --data '${body}' '${origin}/v1/ready') || { silent "check failed"; exit 0; }
if [[ "\${HATCH_HOOK_DRY_RUN:-0}" == 1 ]]; then silent "dry run"; exit 0; fi
if [[ "$reply" == '{"ready":true}' ]]; then wake "telegram-${id}" "check queue"; else silent "idle"; fi

收到唤醒后，处理任务用上述安全连接器 POST /v1/poll 一次，正文 {}。检测不占用任务，可能重复唤醒。job 为 null 时静默结束，不要发事件。超时等下次调度，不循环领取。`;
}
