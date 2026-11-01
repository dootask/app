# D5 Grounding：AI 机器人会话现状（只读调研）

> 对象：会话窗口里的 AI 机器人（`ai-*@bot.system`）相关链路——运行时间线、流式输出、停止 / 确认 / 卡片动作、模型切换、会话历史、输入区 AI 生成，以及 App 原生契约缺口。
> 对照规格：`resources/app/docs/shared-webview-dialog.md` §1.6 / §3.3 / §4.2 / §6 D5 行。行号以当前 `feat/ai-agent` 工作区为准。本文只回答“现在是什么”，不包含实现代码。

## 0. 先分清两套 AI

- **浮窗 AI 助手**：全局组件 `AIAssistant` + Vuex 模块 `aiAgent`，走 `assistant/send`、`assistant/conversations` 等接口，消息存 `ai_messages`，事件流按 `message_id` 订阅。不是会话消息。
- **会话内 AI 机器人**：普通会话里的机器人用户，回复仍是 `type=text/md` 的消息；新增的 `msg.ai` 字段挂 Run 关联与 parts，走 `dialog/msg/sendtext`、`assistant/run/stream {dialog_msg_id}`、`assistant/resume|cancel`、`dialog/session/*`。D5 的主体是这一套。
- 两者共用：AG-UI 事件流解析（`utils/ai-agent/protocol.js`）、时间线块整理（`utils/ai-agent/blocks.js`）、渲染组件（`AIAssistant/message-parts.vue` / `cards/*`）。

## 1. 流式输出协议

### 结论

- **逐 token 增量只走 SSE，不走 WebSocket**。后端在插件创建 Run 后返回 `run_id`，网页用 `assistant/run/stream` 换 `{id, stream_token, events_url}`，再直接 `fetch` `/ai/runs/{runId}/events?token=...`（SSE）。事件是 AG-UI 标准事件（`TEXT_MESSAGE_CONTENT`、`REASONING_MESSAGE_CONTENT`、`TOOL_CALL_*`、`ACTIVITY_SNAPSHOT`、`RUN_STARTED/FINISHED/ERROR`），每个事件带 Redis Stream id 作为游标。
- **网页归约成 parts**：`PartsBuilder.apply()` 把事件折叠成 `text / reasoning / tool / step / confirm / card` 六种 part；`watchRun()` 用 `requestAnimationFrame` 合并，最多每帧回调一次（约 60Hz），不会每个 token 触发 Vue 渲染。
- **服务端落库 / 推送是快照，不是 token**：插件回调 `assistant/run/callback` 时，`applyBot()` 把 `status + parts + error`（必要时连正文）写进消息 `msg.ai`，再由 `saveBotMsg()` 调 `WebSocketDialog::pushMsg('update', {id,type,mtype,msg})` 推给会话成员。推送节奏由插件回调决定，可能是阶段切换 / 确认 / 结束，**不保证逐 token**。
- **网页展示时以事件流为准**：消息状态仍是 `queued/running/waiting_confirm` 时，`ai-run.vue` 的 `parts` 优先用本地 `liveParts`；状态结束后才改用服务端保存的 `ai.parts`。最终内容以落库 parts + 插件写回的正文为准。
- **另有一条旧式正文流**（插件文本流）：插件 POST `dialog/msg/stream` → WebSocket 推 `{type:'msgStream', stream_url}` → 网页 `SSEClient` 订阅 `append/replace/done` → `emitter.emit('streamMsgData')` → `DialogWrapper.onMsgChange()` 按 5/16ms 批处理追加到 `msg.text`。这条是给“只流式正文、没有 parts”的旧机器人用的，与 AG-UI Run 并行存在。
- **原生 60fps 的正确姿势**：SSE 仍由网页持有（规格 §1.6 明确原生不接 SSE），网页用现有 rAF 节流后，把“按消息 id 的增量 patch”推给原生；不能每帧重发整条 `NativeMsg`，也不能每帧重新把 Markdown 转 RichDoc。建议格式见 §8。

### 证据

- Run 事件地址：`AgentClient::eventsUrl()` `app/Module/AiAgent/AgentClient.php:61-64`；插件回调地址 `AgentService::CALLBACK_URL` `app/Module/AiAgent/AgentService.php:40`。
- 重新订阅接口：`AssistantController::run__stream()` `app/Http/Controllers/Api/AssistantController.php:932-941`；`streamOf()` 只在 `queued/running/waiting_confirm` 且带 `stream_token` 时返回 `{id, stream_token, events_url}` `app/Module/AiAgent/AgentService.php:635-646`。
- 机器人消息的查看权限：`botRunForMember()` 校验会话成员 `app/Module/AiAgent/AgentService.php:649-661`；发起人操作校验 `botRunOf()` `:619-630`。
- SSE 订阅与重连：`subscribeRun()` `resources/assets/js/utils/ai-agent/protocol.js:214-326`；404→`gone`，连续失败最多重试 5 次，`RUN_FINISHED.outcome.type='interrupt'` 表示等待确认并从游标续传，`RUN_ERROR.code='cancelled'` 表示被停止 `:200-212, 278-302, 329-331`。
- 事件 → parts：`PartsBuilder` `protocol.js:24-182`；文本/思考增量 `:53-71`；工具调用开始/参数/结束/结果 `:72-108`；计划/卡片快照 `:109-127`；恢复时的确认结果 `:128-145`；确认中断 → `confirm` part `:146-168`；错误把 running 工具置 error `:169-175`。
- 逐帧合并：`watchRun()` `resources/assets/js/utils/ai-agent/run-watcher.js:29-73`（`requestAnimationFrame` 兼容降级 16ms `:31`；`onParts` 只回调克隆后的 parts `:35-48`）。
- 消息侧订阅：`ai-run.vue` `subscribe()` 先 `assistant/run/stream {dialog_msg_id}`，再 `watchRun({url: $A.mainUrl(events_url)})` `resources/assets/js/pages/manage/components/DialogView/ai-run.vue:150-189`；`serverActive` 变化触发订阅/退订 `:124-138`。
- 服务端落库/推送：`attachBotRun()` 首次写入 `{run_id, initiator, status:'running', parts:[]}` `app/Module/AiAgent/AgentService.php:684-695`；`applyBot()` 合并 `CardService::mergeCardState()` 并写 `status/parts/error`，短正文同时写回 `msg.text` `:697-727`；`saveBotMsg()` `msg->updateInstance` + `$dialog?->pushMsg('update', {id,type,mtype,msg})` `:729-741`。
- 插件触发链路：`BotReceiveMsgTask` 给 AI 机器人设置 `extras.callback_url = AgentService::CALLBACK_URL` 并请求 `http://nginx/ai/chat` `app/Tasks/BotReceiveMsgTask.php:531-533`；拿到 `run_id/id` 后 `attachBotRun()`，再按旧机制把返回的 `message` 正文发成机器人消息 `:598-607`。
- 消息合并：WebSocket 到达后统一 `saveDialogMsg`，按 id `Object.assign` 覆盖 `resources/assets/js/store/actions.js:4205-4235`；`DialogWrapper` 订阅 `websocketMsg` `:972, 2176-2185`。
- 旧式文本流：接口 `msg__stream()` 支持 `source='ai'` 时把地址规范成 `/ai/...`，推 `type:'msgStream'` `app/Http/Controllers/Api/DialogController.php:958-984`；网页 `streamMsgSubscribe()` + `SSEClient(['append','replace','done'])` `resources/assets/js/store/actions.js:4559-4596`；WebSocket 分支 `:4904-4907`；`onMsgChange/onMsgOutput` 批处理 `DialogWrapper.vue:2190-2277`。
- 消息预览也感知 AI 状态：生成中 `previewTextMsg()` 返回“等待确认 / 正在处理...”，`:::` reasoning 块显示“思考中...” `app/Models/WebSocketDialogMsg.php:872-909`。

## 2. AI 运行时间线：数据结构与网页渲染

### 结论

- `msg.ai` 的持久结构：`{ run_id, initiator, status, parts, error? }`。`status` 取值 `queued | running | waiting_confirm | done | error | cancelled`；前三个为 ACTIVE（仍在生成）。
- `parts` 是线性数组，元素类型：
  - `text`：`{type,id,text}`，正文增量。
  - `reasoning`：`{type,id,text,started_at,ended_at}`，思考过程。
  - `tool`：`{type,id,name,title,args,status:'running'|'done'|'error',result,risk?,started_at}`；`result` 截断 600 字符。
  - `step`：`{type,id,items:[{content,status}]}`，计划进度。
  - `confirm`：`{type,id,status:'pending'|'approved'|'rejected'|'expired',summary,command?,risk?,targets?,expires_at?,by?}`，id 通常等于对应 tool 的 id。
  - `card`：`{type,id,card,title?,data?,fallback?,state?}`，目前登记 `task_list`、`batch_preview`，未知类型用 `fallback` Markdown 降级。
- 网页把 parts 整理成“块”：连续 reasoning + 无确认的 tool 合并进一个 `process` 折叠组；带确认的 tool 单独成行（确认面板挂在行下）；`step`、`card`、`text`、旧式 `confirm` 各自成块，并阻断 process 组。`show_card`、`write_todos` 两个工具不单独显示。
- 渲染入口：`DialogView/text.vue` 判断 `msg.ai` 且（仍在生成或 parts 里有 text）→ 渲染 `DialogAiRun`；否则走旧路径——把卡片按 `fallback` 从正文 Markdown 中抠出来，用 `AICard` 原地替换，其余走 `DialogMarkdown`。
- 确认 / 卡片动作只对发起人开放：`isInitiator = ai.initiator === userId`；群成员只能看，确认区显示“等待发起人确认”。`AICard` context 为 `{dialogMsgId, canAct}`。
- App 原生目前只支持 RichDoc 的 `reasoning` 块（可折叠），**没有** AI 时间线的 tool / step / confirm / card 组件，也没有 `msg.ai` 数据。

### 证据

- 状态常量与 ACTIVE：`app/Models/AiMessage.php:31-43`；`toClient()` 字段 `:63-86`（含 `parts/status/run_id/model/usage/error`）。
- parts 归约细节：文本 `protocol.js:53-58`；reasoning `:59-71`；tool `:72-108`；step/card `:109-127`；confirm `:146-168`。结果截断 600 `:9`。
- 块整理：`buildBlocks()` `resources/assets/js/utils/ai-agent/blocks.js:19-110`；隐藏工具 `:10`；process 组的 live/计数 `:99-108`；`toolState()` `:126-137`；doo 命令与工具摘要 `:140-158`。
- 时间线组件：`message-parts.vue` process 组 `resources/assets/js/components/AIAssistant/message-parts.vue:5-40`；带确认的独立工具行 `:43-76`；计划 `:79-97`；旧式确认 `:100-116`；卡片 `:119-124`；正文 `:127-133`；状态文案 `确认标题/过程标题/耗时` `:250-310`。
- 卡片分发：`cards/index.vue` `resources/assets/js/components/AIAssistant/cards/index.vue:1-33`；`card` 类型分派 `task_list` / `batch_preview` / fallback `:9-19`；动作统一 POST `assistant/card/action {message_id, dialog_msg_id, card_id, action, ...}` `:61-76`。
- 任务列表卡：按任务 id 去抖取实时任务（300ms），点状态圈走任务状态菜单，点行 `openTask` `resources/assets/js/components/AIAssistant/cards/task-list.vue:1-48, 64-96`。
- 批量预览卡：勾选 + “全部创建 (n)” + “取消” `resources/assets/js/components/AIAssistant/cards/batch-preview.vue:1-50`；逐条 `taskAdd` 后 `submit('batch_create', {created:[{index,task_id}]})` / `submit('dismiss')` `:126-175`。
- 会话消息渲染分支：`text.vue` `aiRendered` / `mdSegments` / `cardContext` `resources/assets/js/pages/manage/components/DialogView/text.vue:51-84`；模板 `1-19`。
- 原生 RichDoc reasoning：`resources/app/src/features/dialog/rich/blocks.tsx:158-173`；纯文本扁平化 `richPlain.ts:19-24`；`NativeMsg` 无 `ai` 字段 `resources/app/src/features/dialog/types.ts:60-94`。

## 3. 停止 / 确认 / 卡片动作

### 结论

- **停止**：发起人点时间线底部状态行 → 二次确认“确定要停止生成吗？” → `POST assistant/cancel {dialog_msg_id}`。后端用 `botRunOf()` 校验发起人后调插件 `/runs/{id}/cancel`。
- **确认 / 拒绝**：`POST assistant/resume {dialog_msg_id, confirm_id, approved: 1|0}`。`confirm_id` 即 confirm part 的 id（通常等于工具调用 id）；后端同样校验发起人，透传 AG-UI resume。确认成功后若原 SSE 已断开，前端重新 `assistant/run/stream` 续订。
- **卡片动作**：`POST assistant/card/action {message_id | dialog_msg_id, card_id, action, created?}`。会话内卡片用 `dialog_msg_id`，浮窗用 `message_id`；`batch_preview` 支持 `batch_create`（带 `created:[{index,task_id}]`）与 `dismiss`。`task_list` 的状态切换、打开任务属于普通业务接口，不走 card action。
- 所有动作在网页都有 `confirming/stoppage` 防重入；原生侧也应保证同一消息同时只有一个动作在飞。

### 证据

- 停止 UI：状态行仅发起人可点 `ai-run.vue:8-13`；`onStatusClick()` 弹 `$A.modalConfirm({content:'确定要停止生成吗？'})` `:219-228`；`onStop()` 调 `assistant/cancel {dialog_msg_id}`，失败提示“停止失败” `:230-238`。
- 确认 UI：`onConfirm({part, approved})` 调 `assistant/resume {dialog_msg_id, confirm_id: part.id, approved: 1|0}`，成功后再 `subscribe()` `ai-run.vue:199-217`；按钮/等待文案在 `message-parts.vue:68-75, 109-116`（`取消` / `确认执行` / `等待发起人确认`）。
- 后端参数与权限：`cancel()` `AssistantController.php:885-890` + `runIdOf()` `:942-950` + `botRunOf()`；`resume()` `:909-921`、`AgentClient::resume()` 转成 `{resume:[{interruptId,status,payload:{approved}}]}` `AgentClient.php:47-58`；`card__action()` `AssistantController.php:1018-1030`。
- 卡片提交：`cards/index.vue:61-76`；批量卡的 `onDismiss/onCreate` `batch-preview.vue:126-175`；后端 `CardService::action()` 更新卡片 `state` 并回传。
- 停止 / 确认后的 SSE 语义：`RUN_FINISHED` interrupt 不算结束、续订；`RUN_ERROR cancelled` 为停止 `protocol.js:200-212, 278-302`。

## 4. 模型切换（`dialogAiModel`）

### 结论

- 会话内模型选择**完全在客户端**：快捷菜单项 `~ai-model-select` 由后端 `UserBot::quickMsgs()` 下发，`config.models` 来自系统设置 `aibotSetting` 的 `<provider>_models`（可见模型），`config.model` 是默认模型。网页把用户选择按 `{dialog_id, model}` 存 IndexedDB 表 `dialogAiModel`，**不发保存接口**；每条消息发送时把 `model_name` 带给 `dialog/msg/sendtext`。
- 快捷条上的模型标签优先显示当前选择的 label，其次默认模型，再匹配 `config.models` 的 label；菜单只对 `ai-*@bot.system` 会话出现，且用户不是发起人也能切（选择是本地偏好）。
- 浮窗 AI 助手的模型来源不同：`GET assistant/models` 返回所有 `<provider>_models/_model`，前端 `parseModelGroups()` 按 provider 分组、`pickModelId()` 选默认/缓存，缓存键 `aiAssistant.model`，发送时带 `model_type + model_name`。**不要把两套模型选择混用**：会话机器人只需 `model_name`。
- 后端发送时只把 `model_name` 写进消息 `msg.msg.model_name`（text 与 longtext 都写），供消息展示 / 机器人插件使用；不校验该模型是否属于当前会话配置。

### 证据

- 快捷菜单下发：`UserBot::quickMsgs()` 对 `^(ai-|user-session-)` 追加“开启新会话 / 历史会话”，`ai-` 再追加 `~ai-model-select`（`label=选择模型`，`config={model, models}`）`app/Models/UserBot.php:260-295`；模型数组解析 `Setting::AIBotModels2Array()`（JSON `{id,name,thinking,hidden}` 或旧 `id|name`）`app/Models/Setting.php:223-284`。
- 快捷消息进入会话数据：`WebSocketDialog::synthesizeData()` 对单聊设置 `quick_msgs = UserBot::quickMsgs($basic->email)` `app/Models/WebSocketDialog.php:323-340`。
- 网页快捷条：`DialogWrapper.vue` 模板 `:276-282`；`quickMsgs` `:1218-1220`；`quickShow` `:1235-1237`；`quickLabel()` 解析模型 label `:2046-2063`；模型菜单 `menu/operation` 写入 `dialogAiModel` + `$A.IDBSet` `:2110-2134`；IDB 初始化 `:962-967`；`aiModelValue()` `:2034-2037`。
- 发送带模型：`sendDataHandle()` 对 `isAiBot` 写 `data.model_name` `DialogWrapper.vue:1776-1781`；`isAiBot` 判定 `:1305-1310`；`msg__sendtext()` 读取并写入 `msgData['model_name']` `DialogController.php:1020,1041,1121-1132`。
- 浮窗模型：`AIAssistant.fetchModelOptions()` 调 `assistant/models` `resources/assets/js/components/AIAssistant/index.vue:449-478`；分组 / 默认 / 缓存逻辑 `resources/assets/js/utils/ai-agent/models.js:23-89`；发送 `model_type + model_name` `index.vue:525-560`。
- 后端模型列表：`AssistantController::models()` 只回 `*_models` / `*_model` `AssistantController.php:91-101`。

## 5. AI 会话历史（新会话 / 切换历史）

### 结论

- 会话数据按 `web_socket_dialog_sessions` 分桶；当前会话 id 存在 `web_socket_dialogs.session_id`，`getDialogMsgs` 在该字段 > 0 时只查当前 session 的消息。
- **开启新会话**：快捷菜单 `~ai-session-create`（无确认）→ `dialog/session/create {dialog_id}`；后端优先复用同对话下标题为空的 session，否则新建；保存后把 `dialog.session_id` 指过去，并把上一个 session 的消息标记已读。前端随后 `onGetMsgClear()` 清空并重拉消息。
- **历史会话**：快捷菜单 `~ai-session-history` → 右侧抽屉 `DialogSessionHistory` → `dialog/session/list {dialog_id, page, pagesize:50}`（倒序分页）；点击条目 `dialog/session/open {session_id}` 切换 `dialog.session_id`，成功后关闭抽屉并 `onGetMsgClear()`；重命名 `dialog/session/rename {session_id, title}`。列表项带 `is_open` 标记当前会话，标题为空显示“新会话”。没有删除 session 的接口。
- 历史抽屉只在网页；App 原生契约里没有 session / quick_msgs 字段，也没有对应 shell request。

### 证据

- 消息按 session 过滤：`DialogController` 查询消息时 `if ($dialog->session_id > 0) $builder->whereSessionId(...)` `app/Http/Controllers/Api/DialogController.php:549-551`。
- 新会话接口：`session__create()` `DialogController.php:3848-3886`（复用空标题 session、更新 `session_id`、`markSessionMessagesAsRead`）；快捷菜单处理 `DialogWrapper.vue:2137-2151`。
- 列表 / 打开 / 重命名：`session__list()` `:3903-3928`（`paginate`、`is_open`）；`session__open()` `:3940-3958`；`session__rename()` `:3974-4012`（空标题报“请输入会话名称”，`Base::cutStr(...,100)`）。
- 历史抽屉：模板 `resources/assets/js/pages/manage/components/DialogSessionHistory.vue:1-32`；列表分页 `:66-96`；打开 `:103-133`；重命名 `:135-178`。
- 抽屉挂载与回调：`DialogWrapper.vue:653-664`（`sessionHistoryShow/sessionHistoryData`）、`onSessionSubmit()` → `onGetMsgClear()` `:2926-2943`；`onGetMsgClear` 用 `clear_before:true` 重拉 `:2935-2943`。
- 原生缺口：`NativeDialog` 只有 `bot/online/inputDisabled` 等，没有 `ai/model/session/quick` `resources/app/src/features/dialog/types.ts:205-233`；`DialogSnapshot` 也没有 `quick_msgs` `:296-306`。

## 6. 输入区 AI 生成

### 结论

- 网页入口在输入框“+”面板的“AI 生成”（受 `aiVisible` 与 `dialogId>0` 控制）；点击后 `onToolbar('ai')` → `onMessageAI()` → `emitter.emit('openAIAssistant')`，带 `sessionKey:'chat-message'`、`sessionRef:dialogId`、标题“AI 消息助手”、占位“请简要描述消息的主题、语气或要点，AI 将生成完整消息”以及 `onBeforeSend/onApply` 钩子。
- 发送前钩子把消息生成系统提示词、当前会话信息、成员、最近消息、引用、草稿组装成上下文；助手弹窗走浮窗那一套 `assistant/send`（`kind=compose`，`scope=chat-message`，带 `system`），流式 parts 正常渲染。
- 点“应用”后 `onApply({rawOutput})` 把 Markdown 转 HTML 写回 Quill 并聚焦；没有生成内容时提示“AI 未生成内容”。这是**写作辅助**，不是机器人回复；不会直接发消息。
- 原生 D5 若做 Bottom Sheet，建议单独给 `ai.compose` 请求（prompt → 最终文本 / 可选流式 patch），不要把浮窗的 conversation UI 搬进原生。

### 证据

- 入口与可见性：`ChatInput/index.vue` 模板 `:155-158`（`aiVisible`）；`onToolbar('ai')` → `onMessageAI()` `:1852-1864`。
- 打开助手参数：`onMessageAI()` `:1917-1933`；系统提示与上下文 `handleMessageAIBeforeSend()` `:1935-1950`；应用 `handleMessageAIApply()` `:1952-1960`；上下文构造 `buildMessageAssistantContext()` `:1962-2020`。
- 浮窗承接：`AIAssistant` 监听 `openAIAssistant` `resources/assets/js/components/AIAssistant/index.vue:198-206`；`doOpenAssistant()` 解析 `sessionKey/scope/kind` 并 `aiAgent/open` `:371-400`；发送 `assistant/send` `:525-560`；应用回调 `applyResponse()` `:820-850`。
- AI 功能开关：`getters.aiVisible`（微应用 `ai` 已安装 + 移动端系统配置加载完成 + 未隐藏）`resources/assets/js/store/getters.js:285-293`。
- 浮窗发送与订阅：`aiAgent/send` `resources/assets/js/store/modules/aiAgent.js:285-302`；`subscribe()` 用 `watchRun` 合并 parts/status `:443-481`；WebSocket `aiAssistant/message` 同步 `:498-517`。
- 发送上下文模型：`assistant/send` 参数 `conversation_id/kind/scope/scope_ref/model_type/model_name/text/images/page_context|system/locale` `AssistantController.php:832-840`。

## 7. 现有原生契约缺口

### 结论

- **数据层**：`NativeMsg` 没有 `ai` 字段；`buildBody()` 只按 `type` 生成 rich/image/video/file/record/system/summary，`toNativeMsg()` 不读 `msg.ai`；`msgSignature()` 也不含 `msg.ai`。因此现在 AI 消息更新（parts 变化、状态变化）**不会**触发 `dialog.msgs` 增量，原生只能看到 `msg.text` 的最终变更。
- **事件层**：只有 `dialog.msgs/dialog.info/dialog.composer/dialog.gone`，没有 `msg.patch`；也没有模型 / 会话状态事件。规格 §3.2 已说明 `msg.patch` 在 D3-D5 再加。
- **请求层**：没有 `ai.cancel/ai.resume/ai.cardAction`，没有模型列表 / 切换、session 创建 / 列表 / 打开 / 重命名、AI 生成请求。
- **会话快照**：`NativeDialog` / `DialogSnapshot` 不含 `quick_msgs`、当前模型、模型列表、session 信息；原生标题栏无法显示“当前模型”，输入区上方也无法还原快捷条。
- **渲染层**：原生只有 RichDoc `reasoning` 块；没有 tool / step / confirm / card 时间线组件，也没有“过程折叠”“确认面板”“批量创建卡”等交互。
- **标签层**：AI 相关文案大多已在 `language/original-web.txt`，但“停止生成”“会话历史”“当前模型”“执行结果”“工具调用”“批量创建”“取消生成”等新原生 UI 文案未登记（详见 §9）。

### 证据

- `NativeMsg` 结构 `resources/app/src/features/dialog/types.ts:60-94`；`MsgBody` 无 AI 类型 `:40-58`。
- 网页 `buildBody()` 忽略 `msg.ai` `resources/assets/js/utils/sharedWebViewDialog.js:340-407`；`toNativeMsg()` 只拼 type/body/meta `:409-456`；`msgSignature()` 字段列表不含 `ai` `:230-248`；`flush()` 只按签名 diff 推 upsert/remove `:616-651`。
- 原生请求 / 事件：`DialogRequests` 到 `dialog.labels` 为止 `types.ts:309-389`；`DialogEvents` 仅四个 `:392-402`；规格 §3.2 `resources/app/docs/shared-webview-dialog.md:144-149`。
- 规格已声明的目标：`ai?: {status, parts, mine}` `shared-webview-dialog.md:170`；「网页订阅 SSE … 推 `msg.patch`」`:113`；「停止、确认 / 拒绝、卡片动作 → `ai.cancel` / `ai.resume` / `ai.cardAction`」`:114`。

## 8. 建议的 D5 壳请求 / 事件清单

### 8.1 `dialog.msgs` 增量 patch（建议扩展，不新增事件）

保留现有 `upsert/remove/hasMore/loading`，增加可选 `patch` 数组；原生按 `id` 找到消息并就地更新，找不到则忽略（下一次全量 upsert / `dialog.watch` 兜底）：

```ts
type AiPart =
  | { type: 'text'; id: string; text: string }
  | { type: 'reasoning'; id: string; text: string; started_at?: number; ended_at?: number }
  | { type: 'tool'; id: string; name: string; title?: string; args?: string;
      status: 'running' | 'done' | 'error'; result?: string; risk?: 'danger'; started_at?: number }
  | { type: 'step'; id: string; items: { content: string; status: string }[] }
  | { type: 'confirm'; id: string; status: 'pending' | 'approved' | 'rejected' | 'expired';
      summary?: string; command?: string; risk?: string; targets?: string[]; expires_at?: number; by?: number }
  | { type: 'card'; id: string; card: string; title?: string; data?: unknown; fallback?: string; state?: unknown };

type AiMeta = { status: string; parts: AiPart[]; mine: boolean; initiator?: number; error?: string };

type MsgPatch =
  // 文本 / 思考的逐帧增量：append 为新增片段；set 用于重放或纠偏
  | { id: string; op: 'ai.text'; partId: string; append?: string; set?: string }
  // 单块 upsert：工具状态、计划、确认、卡片等低频结构变化
  | { id: string; op: 'ai.part'; part: AiPart }
  // 阶段变化：running / waiting_confirm / cancelled / error
  | { id: string; op: 'ai.status'; status: string; error?: string }
  // 全量快照：订阅恢复、确认后续传、结束落库
  | { id: string; op: 'ai'; ai: AiMeta };

// 事件载荷
'dialog.msgs': {
  dialogId: string;
  upsert: NativeMsg[];
  remove: string[];
  hasMore: boolean;
  loading: boolean;
  patch?: MsgPatch[];   // 新增；与 upsert 同一帧最多一批
};
```

实现约束：

- 网页仍用 `watchRun` 的 rAF 合并；每帧把本帧累积的 text delta 合成一条 `ai.text {append}`，结构变化合并为 `ai.part`，阶段变化合并为 `ai.status`。一帧内同类合并，避免原生每帧收到几十条 patch。
- **正文流式不要每帧重发整条 `NativeMsg`，也不要每帧重跑 Markdown → RichDoc**。原生在 `ai.text` 期间只累加纯文本并把 `live=true` 渲染；收到 `ai` 快照（结束 / 恢复）时再一次性转 RichDoc（现有 `markdownToRichDoc`）。
- 最终以服务端落库为准：SSE `RUN_FINISHED` 后网页等待 `applyBot` 的 `msg.ai` 快照，发一次 `{op:'ai', ai}` 或直接 `upsert` 整条消息；原生用最终 parts 覆盖流式态。
- **必须把 `ai` 纳入 `msgSignature()`**（至少 `status`、`parts.length`、parts 的 id/status/text 摘要），否则 `flush()` 不会在 parts 更新时推 upsert；仅靠 patch 也无法在断线重连后纠正。
- 建议加 `seq`（每会话递增）或 patch 次数；原生发现 gap 时请求一次 `dialog.watch` / `dialog.loadPrev` 重建，不做无限补丁。
- 旧式 `streamMsgData`（append/replace 到 `msg.text`）可映射为 `{op:'ai.text'}` + 正文更新，或继续走 `upsert`；D5 只需覆盖 AG-UI parts。

### 8.2 新增 `shellRequest`

| 方法 | 参数 | 返回值 / 说明 |
|---|---|---|
| `ai.cancel` | `{dialogId, msgId}` | `true`；仅发起人可调用 |
| `ai.resume` | `{dialogId, msgId, confirmId, approved}` | `true`；`approved` 布尔 |
| `ai.cardAction` | `{dialogId, msgId, cardId, action, created?}` | 更新后的卡片 `state` |
| `ai.models` | `{dialogId}` | `{current, models:[{value,label}], canSelect}`；来自快捷消息 `~ai-model-select.config` + IDB |
| `ai.modelSet` | `{dialogId, model}` | `true`；写 IDB `dialogAiModel`，后续发送自动带 `model_name` |
| `ai.sessionCreate` | `{dialogId}` | `{sessionId}`；完成后网页重拉消息并向原生推 `dialog.msgs` |
| `ai.sessionList` | `{dialogId, page}` | `{items:[{id,title,isOpen,createdAt}], hasMore}` |
| `ai.sessionOpen` | `{dialogId, sessionId}` | `true`；切换后重拉消息 |
| `ai.sessionRename` | `{sessionId, title}` | `{title, updatedAt}` |
| `ai.compose` | `{dialogId, prompt, modelType?, modelName?, images?}` | `{text}`（Markdown/纯文本），或返回 `requestId` 走 `ai.compose` 事件流式回传 |
| `ai.composeCancel` | `{requestId}` | `true`（若 compose 采用流式） |

### 8.3 新增 `shellEmit`

| 事件 | 载荷 | 说明 |
|---|---|---|
| `dialog.msgs`（扩展） | 见 8.1 | AI 时间线 / 流式 patch |
| `dialog.aiState` | `{dialogId, ai:{isBot, model, modelLabel, models, sessionId, sessionTitle}}` | 模型 / 会话变化时推送；用于标题栏与历史入口 |
| `dialog.aiCompose` | `{requestId, delta?, text?, done, error?}` | `ai.compose` 流式结果（若采用） |

### 8.4 原生时间线建议映射

- `process` 组 = 可折叠“思考过程 / 执行工具”，head 显示“执行工具 (*) 次 / 其中 (*) 次失败 / 已处理”；组内每行 reasoning（思考中/已思考）或 tool（running/error/done/skipped）。
- 带 `confirm` 的 tool 单独一行，展开参数/结果；`pending` 时展示 summary、targets、risk（“高风险”），发起人显示“取消 / 确认执行”，其他人显示“等待发起人确认”；结束后显示“已确认执行 / 已取消 / 确认已过期”。
- `step` 显示“执行计划 完成数/总数”，全部完成自动收起。
- `text` 块：流式期间纯文本，结束后转 RichDoc（复用现有 `RichText`）。
- `card`：`task_list` 行可点任务、状态圈可切状态；`batch_preview` 勾选 + “全部创建 (n)” + “取消”；未知卡片用 `fallback` Markdown。
- 仅 `msg.ai.initiator === me.userid` 可停止 / 确认 / 卡片动作；其余成员只读。

## 9. 需要新增 / 复用的 labels

> 状态：YES = 已在 `language/original-web.txt`；API = 只在 `language/original-api.txt`；NO = 未登记，需新增。

| label key（建议） | 中文原文 | 状态 |
|---|---|---|
| `aiWaitingConfirm` | 等待确认 | YES |
| `aiProcessing` | 正在处理... | YES |
| `aiExecuting` | 执行中... | YES |
| `aiAnalyzing` | 正在分析... | YES |
| `aiThinking` | 思考中 | YES |
| `aiThought` | 已思考 | YES |
| `aiThinkingDots` | 思考中... | YES |
| `aiNeedConfirm` | 需要你确认 | YES |
| `aiConfirm` | 确认执行 | YES |
| `aiApproved` | 已确认执行 | YES |
| `aiRejected` | 已取消 | YES |
| `aiExpired` | 确认已过期 | YES |
| `aiHighRisk` | 高风险 | YES |
| `aiWaitInitiator` | 等待发起人确认 | YES |
| `aiPlan` | 执行计划 | YES |
| `aiProcessed` | 已处理 | YES |
| `aiRunning` | 正在执行中 | YES |
| `aiToolCount` | 执行工具 (*) 次 | YES |
| `aiToolFailed` | 执行工具 (*) 次，其中 (*) 次失败 | YES |
| `aiStopped` | 已停止 | YES |
| `aiStop` | 停止 | YES |
| `aiStopGenerate` | 停止生成 | NO（或直接复用“停止” / 现有确认文案） |
| `aiStopConfirm` | 确定要停止生成吗？ | YES |
| `aiStopFailed` | 停止失败 | YES |
| `aiActionFailed` | 操作失败 | YES |
| `aiProject` | 项目 | YES |
| `aiCreatedTasks` | 已创建(*)个任务 | YES |
| `aiCreateAll` | 全部创建 | YES |
| `aiCreateFailed` | 创建失败 | YES |
| `aiCannotView` | 无法查看 | YES |
| `aiModelSelect` | 选择模型 | YES |
| `aiNewSession` | 开启新会话 | API |
| `aiHistory` | 历史会话 | YES（web + API） |
| `aiSessionHistoryTitle` | 与(*)会话历史 | YES |
| `aiCurrent` | 当前 | YES |
| `aiNewSessionName` | 新会话 | YES |
| `aiRename` | 重命名 | YES |
| `aiRenameSession` | 重命名会话 | YES |
| `aiSessionNamePlaceholder` | 请输入会话名称 | YES |
| `aiComposeTitle` | AI 消息助手 | YES |
| `aiComposePlaceholder` | 请简要描述消息的主题、语气或要点，AI 将生成完整消息 | YES |
| `aiGenerate` | AI 生成 | YES |
| `aiGenerateEmpty` | AI 未生成内容 | YES |
| `aiSelectModel` | 请选择模型 | YES |
| `aiNoDialog` | 当前未选择会话 | YES |
| `aiNoMore` | 没有更多了 | YES |
| `aiRetry` | 重试 | YES |
| `aiLoadFailed` | 加载失败 | YES |
| `aiSendFailed` | 发送失败 | YES |
| `aiSessionGone` | 会话已不存在 | YES |
| `aiHistoryTitle` | 会话历史 | NO（建议复用“历史会话”） |
| `aiCurrentModel` | 当前模型 | NO（建议复用“选择模型”） |
| `aiExecutionResult` | 执行结果 | NO |
| `aiToolCall` | 工具调用 | NO |
| `aiBatchCreate` | 批量创建 | NO |
| `aiCancelGenerate` | 取消生成 | NO（建议复用“停止” / “取消”） |

## 10. 建议 D5 子批次

| 子批次 | 范围 | 验收 |
|---|---|---|
| **D5a 时间线（静态）** | `NativeMsg.ai` 契约 + `buildBody/toNativeMsg/msgSignature` 读 `ai`；原生 tool/reasoning/step/confirm/card 组件与块整理（对齐 `blocks.js`）；已结束消息渲染 | 打开历史 AI 回复，时间线、确认状态、卡片与网页一致；`msg.ai` 更新能触发 `dialog.msgs` |
| **D5b 流式 patch** | `dialog.msgs.patch` + 网页 SSE 归约后的 rAF 节流推送；原生按 id 应用 text append / part upsert / status；结束用 `ai` 快照覆盖 | 长回复 ≥60fps，无整条重发、无每帧 Markdown 重解析；结束后内容与 DB 一致；断线/重连可纠正 |
| **D5c 动作** | `ai.cancel/ai.resume/ai.cardAction`；原生停止二次确认、确认面板、批量创建卡；`initiator` 权限门控 | 发起人可停止/确认/创建；非发起人只读；重复点击防抖 |
| **D5d 模型与历史** | `dialog.aiState` + `ai.models/modelSet` + `ai.sessionCreate/List/Open/Rename`；标题栏当前模型、历史 Bottom Sheet、快捷条 | 切换模型后下一条消息带 `model_name`；新会话/切历史后消息列表正确刷新；重命名即时生效 |
| **D5e AI 生成** | `ai.compose`（+ 可选流式 `aiCompose`）；原生 Bottom Sheet 输入 prompt → 预览 → 填入输入框 | 生成结果可编辑后发送；取消/失败有提示；入口受 `aiVisible` 控制 |

## 附录：API 速查

| 接口 | 方法 / 参数 | 位置 |
|---|---|---|
| `assistant/models` | GET；返回 `*_models/*_model` | `AssistantController.php:91-101` |
| `assistant/conversations` | GET `page,pagesize` | `:609-620` |
| `assistant/conversation/open` | GET `conversation_id` | `:638-652` |
| `assistant/conversation/messages` | GET `conversation_id,page` | `:669-674` |
| `assistant/send` | POST `conversation_id,kind,scope,scope_ref,model_type,model_name,text,images,page_context,system,locale` | `:832-840` |
| `assistant/regenerate` | POST | `:860-868` |
| `assistant/cancel` | POST `message_id` 或 `dialog_msg_id` | `:885-890` |
| `assistant/resume` | POST `message_id` 或 `dialog_msg_id,confirm_id,approved` | `:909-921` |
| `assistant/run/stream` | GET `message_id` 或 `dialog_msg_id` → `{id,stream_token,events_url}` / null | `:932-941` |
| `assistant/run/callback` | POST（插件 Bearer 鉴权） | `:963-970` |
| `assistant/card/action` | POST `message_id,dialog_msg_id,card_id,action,created` | `:1018-1030` |
| `/ai/runs/{runId}/events` | SSE `token`，事件带游标 | `AgentClient.php:61-64` |
| `dialog/msg/sendtext` | POST `dialog_id,text,text_type,update_id,reply_id,silence,model_name` | `DialogController.php:1026-1140` |
| `dialog/msg/stream` | POST `userid,stream_url,source=ai` | `DialogController.php:958-984` |
| `dialog/session/create` | POST `dialog_id` / `userid` | `:3848-3886` |
| `dialog/session/list` | GET `dialog_id,page,pagesize` | `:3903-3928` |
| `dialog/session/open` | GET `session_id` | `:3940-3958` |
| `dialog/session/rename` | POST `session_id,title` | `:3974-4012` |
