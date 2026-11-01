# D5 契约：AI 机器人会话

> 权威类型：`resources/app/src/features/dialog/types.ts`（本文件只解释，不重复定义）。
> 总规格：`resources/app/docs/shared-webview-dialog.md`；现状调研：`resources/app/docs/d5-grounding.md`；D4 先例：`resources/app/docs/d4-contract.md`。
> 原则：**网页算状态、跑事件流、做动作，原生只渲染**；所有 id 为字符串；写请求独立命名；D0–D4 已有字段、请求与页面保持不变。

---

## 1. 范围与不变量

### 1.1 覆盖范围

- **D5a 时间线**：`NativeMsg.ai`、思考 / 工具 / 计划 / 确认 / 卡片 / 正文的时间线渲染，对齐 `resources/assets/js/utils/ai-agent/blocks.js`。
- **D5b 流式增量**：`dialog.msgs.patch`，网页对打开中会话的 ACTIVE 回复订阅 AG-UI SSE，rAF 合并后推送；`seq` 用于发现 gap。
- **D5c 动作**：停止、确认 / 拒绝、卡片动作；仅发起人可操作。
- **D5d 模型与会话**：模型列表 / 切换、新会话、历史会话列表 / 打开 / 重命名；`dialog.aiState`。
- **D5e 输入区 AI 生成**：`ai.compose` / `ai.composeCancel` / `dialog.aiCompose`，结果回填输入框，不直接发送。

### 1.2 不变量

- **原生不连 SSE**。网页用 `watchRun`（`ai-agent/run-watcher.js`）订阅 `assistant/run/stream` 返回的 `events_url`，按帧合并后经 `dialog.msgs.patch` 下发；原生只做加法。
- **服务端落库优先**。SSE 只是更快的视图；消息 `msg.ai` 的落库快照（WebSocket `pushMsg('update')` → store → watcher）才是最终状态。结束时原生必须能被一次 `ai` 快照或整条 `upsert` 纠正。
- **正文流式不重发整条消息**。`ai.text` 期间原生只累加纯文本；收到 `{op:'ai'}` 全量快照（结束 / 恢复 / 结构回退）或整条 `upsert` 时，再一次性把 Markdown 转 RichDoc。
- **动作权限由服务端最终校验**。网页与原生都只看 `ai.mine`（`initiator === me.userid`）控制入口；非发起人调用 `ai.cancel / ai.resume / ai.cardAction` 由服务端拒绝（`仅发起人可以操作` / `仅发起人可停止`），原生展示服务端原文。
- **模型两套不混用**。会话机器人只认 `model_name`（IndexedDB `dialogAiModel`）；`ai.compose` 走浮窗模型（`assistant/models` + `aiAssistant.model` 缓存）。不要把会话模型传给 compose，也不要把 compose 模型写进 `dialogAiModel`。
- **文案只由网页 `$L` 下发**。原生禁止拼接翻译；模板里的 `(*)` 由原生 `replace`。D5 新增文案全部已在 `language/original-web.txt`，不需要新登记。
- **后端零改动**。D5 只使用现有 `assistant/*`、`dialog/session/*`、`dialog/msg/sendtext` 接口；未在冻结文件新增函数。

### 1.3 与 D4 的关系

D4 已有的 `dialog.aiModel` / `dialog.aiModelSet` / `dialog.sessionCreate` 继续可用，参数不变；D5 由同一个网页模块重新注册：

- `dialog.aiModel` → `{model}`（原样返回 IndexedDB 里的值）。
- `dialog.aiModelSet` → `true`（写入后额外推 `dialog.aiState`）。
- `dialog.sessionCreate` → 由返回 `true` 改为 `{sessionId}`（原生 D4 忽略返回值，兼容）。

新原生代码应优先使用 D5 命名（`ai.models` / `ai.modelSet` / `ai.sessionCreate`）。网页侧 `dialog.sessionCreate` 与 `ai.sessionCreate` 注册同一实现，两个名字都必须注册（曾因只注册 D4 名导致「开启新会话」报 unknown method）。

补充请求：`ai.composeModels`（`{}` → compose 可选模型列表与当前项）、`ai.composeModelSet`（`{model}` → 设为 compose 默认模型），供 AI 生成 Sheet 切换模型，与会话模型互不影响。

---

## 2. 数据契约增量

### 2.1 `NativeMsg.ai`（`types.ts`）

```ts
interface AiMeta {
  status: 'queued' | 'running' | 'waiting_confirm' | 'done' | 'error' | 'cancelled';
  parts: AiPart[];
  mine: boolean;        // initiator === 当前用户
  initiator?: number;
  error?: string;
}
```

- `status` 取服务端 `msg.ai.status`；ACTIVE 期间若 SSE 已推进到 `waiting_confirm` / `cancelled`，网页优先用本地阶段（与 `ai-run.vue` 一致）。
- `parts` 是线性数组，顺序即发生顺序。ACTIVE 期间为 SSE 本地归约结果；非 ACTIVE 时以 `msg.ai.parts` 落库值为准。
- `mine` 由网页计算，原生不要自行比较 userid。
- 只有存在 `msg.ai` 的消息才带 `ai`；普通消息字段不变。

### 2.2 `AiPart`

```ts
type AiPart =
  | { type:'text';      id:string; text:string }
  | { type:'reasoning'; id:string; text:string; started_at?:number; ended_at?:number }
  | { type:'tool';      id:string; name:string; title?:string; args?:string;
      status:'running'|'done'|'error'; result?:string; risk?:string; started_at?:number }
  | { type:'step';      id:string; items:{ content:string; status:string }[] }
  | { type:'confirm';   id:string; status:'pending'|'approved'|'rejected'|'expired';
      summary?:string; command?:string; risk?:string; targets?:string[];
      expires_at?:number|null; by?:number }
  | { type:'card';      id:string; card:string; title?:string; data?:unknown;
      fallback?:string; state?:unknown };
```

- `tool.result` 已由服务端截断到 600 字符（`protocol.js:TOOL_RESULT_PREVIEW`）。
- `confirm.id` 通常等于对应 `tool.id`；两者用 id 关联。
- `card.card` 目前登记 `task_list`、`batch_preview`；未知类型用 `fallback` Markdown 降级。
- `step.items[].status` 取 `pending | in_progress | completed`（旧数据可能缺失，按非完成处理）。

### 2.3 `dialog.msgs` 的 patch 与 seq

```ts
type MsgPatch =
  | { id:string; op:'ai.text';   partId:string; append?:string; set?:string }
  | { id:string; op:'ai.part';   part:AiPart }
  | { id:string; op:'ai.status'; status:AiStatus; error?:string }
  | { id:string; op:'ai';        ai:AiMeta };
```

事件扩展：

```ts
'dialog.msgs': {
  dialogId: string;
  upsert: NativeMsg[];
  remove: string[];
  hasMore: boolean;
  loading: boolean;
  patch?: MsgPatch[];   // 与 upsert 同帧最多一批
  seq?: number;         // 每个 dialog.msgs 递增
};
```

语义：

- `ai.text append`：把 `append` 追加到 `msg.ai.parts` 中 `(type='text'|'reasoning', id=partId)` 的 `text` 末尾。
- `ai.text set`：重放 / 纠偏，整段替换该 part 的 `text`。
- `ai.part`：按 `(type,id)` upsert 单个 part；新 id 追加到数组末尾；已有 id 原位替换。`text` / `reasoning` 的 `ended_at` 变化也走这条。
- `ai.status`：只改 `msg.ai.status`；`error` 非空时同时写入 `ai.error`。
- `ai`：整条 `AiMeta` 覆盖（结束落库、续流恢复、parts 结构回退）。收到后原生必须用 `parts` 重建时间线，并清理不再存在的 part。
- `patch` 可能只针对一条消息，也可能多条；找不到 `id` 的 patch 直接忽略，等下一次 `upsert` / 重新 `dialog.watch` 兜底。
- `seq` 在本会话每次事件递增（包括纯 `patch` 事件）。原生记录最新 `seq`；发现不连续（丢帧 / WebView 重建）时调用一次 `dialog.watch` 重建快照，并配平 `dialog.unwatch`。不要尝试补洞。

### 2.4 `DialogSnapshot` 增量

```ts
interface DialogSnapshot {
  // ...D0–D4
  ai?: AiDialogState;
  seq?: number;
}

interface AiDialogState {
  isBot: boolean;
  canSelect: boolean;
  canCompose: boolean;
  model: string;
  modelLabel: string;
  models: { value:string; label:string }[];
  sessionId: string;   // '' 表示未分桶
}
```

- 首屏通过快照下发；后续变化走 `dialog.aiState`。
- `canCompose` 同时要求微应用 `ai` 可用且未被 App 隐藏（网页 `getters.aiVisible`）。
- `model` 的解析顺序：IndexedDB `dialogAiModel`（且仍在当前模型列表里）> 快捷消息 `~ai-model-select.config.model` > 列表第一项。

### 2.5 签名扩展

`msgSignature()` 必须包含 `ai`（`status`、`mine`、`initiator`、`error`、各 part 的 `type/id` 与文本摘要 / 其余 part 的 JSON），否则 parts 变化不会触发 `dialog.msgs`。网页实现见 `sharedWebViewDialog.js` 的 `buildAi` / `aiSignature`。

---

## 3. 壳请求与事件

错误一律透传：网页把服务端 `msg` 包成 `{msg, ret}` 拒绝，原生展示原文。读请求失败展示重试；写请求失败保留页面状态，不做失败回滚（卡片动作除外，见 3.3）。

### 3.1 动作（仅发起人）

| 方法 | 参数 | 返回 | 网页实现 → 回推 |
| --- | --- | --- | --- |
| `ai.cancel` | `{dialogId,msgId}` | `true` | `assistant/cancel {dialog_msg_id}`（`ai-run.vue:230-238`）；结果经事件流 / `dialog.msgs` 回推 |
| `ai.resume` | `{dialogId,msgId,confirmId,approved}` | `true` | `assistant/resume {dialog_msg_id,confirm_id,approved:1\|0}`；成功后网页关闭旧订阅并重新 `assistant/run/stream` 续流（与 `ai-run.vue:199-217` 一致） |
| `ai.cardAction` | `{dialogId,msgId,cardId,action,created?}` | `{card}` | `assistant/card/action {dialog_msg_id,card_id,action,created:[{index,task_id}]}`；返回更新后的卡片 part，网页先以 `ai.part` patch 回推，服务端随后再推整条消息 |
| `ai.batchCreate` | `{dialogId,msgId,cardId,indexes:[number]}` | `{created:[{index,taskId}], errors:[{index,msg}]}` | 原生批量预览卡「全部创建」：网页按 `batch-preview.vue` 的 `buildTask` 逐条 `taskAdd`，成功后 `assistant/card/action {action:'batch_create',created:[{index,task_id}]}` 并以 `ai.part` 回推卡片；单条失败不影响其他行，失败原因随 `errors` 返回 |

权限与错误：

- 非发起人：服务端返回 `仅发起人可以操作` / 停止同理；原生在入口就按 `ai.mine` 隐藏，不依赖错误。
- 重复点击：原生必须在请求飞行时禁用同一消息的同一动作（网页 `confirming` / `stoppage` 的等价物）。
- `ai.resume` 的 `confirmId` 是 `confirm` part 的 id，不是 tool id；`approved=false` 表示拒绝。
- `ai.cardAction` 的 `created[].taskId` 在网页侧转成服务端的 `task_id`（数字）；无任务创建时传 `[]`。
- 卡片已处理：服务端返回 `卡片已处理`；原生展示原文并保留当前卡片。

### 3.2 模型

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `ai.models` | `{dialogId}` | `{current, models:[{value,label}], canSelect}` | 来自快捷消息 `~ai-model-select.config` + IndexedDB；非 AI 会话 `models=[]`、`canSelect=false` |
| `ai.modelSet` | `{dialogId,model}` | `true` | 只写 IndexedDB `dialogAiModel`（`{dialog_id, model}`），不发后端；成功后推 `dialog.aiState`。下一条消息由网页发送路径自动带 `model_name` |
| `dialog.aiModel` | `{dialogId}` | `{model}` | D4 兼容读接口，返回 IndexedDB 原值（不兜底默认模型） |
| `dialog.aiModelSet` | `{dialogId,model}` | `true` | D4 兼容写接口，等价于 `ai.modelSet` |

模型列表可能为空（系统未配置）；此时原生不展示“选择模型”入口。`model` 是模型 `value`，不是显示名。

### 3.3 会话历史

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `ai.sessionCreate` | `{dialogId}` | `{sessionId}` | `dialog/session/create`；服务端优先复用空标题会话。网页清空并重拉第一页，成功后推 `dialog.aiState`；`dialog.sessionCreate`（D4）行为相同，仅返回值变为对象 |
| `ai.sessionList` | `{dialogId,page?}` | `{items:AiSession[],page,lastPage}` | `dialog/session/list`，每页 50，倒序；`isOpen` 标记当前分桶 |
| `ai.sessionOpen` | `{dialogId,sessionId}` | `true` | `dialog/session/open`；成功后清空重拉，推 `dialog.aiState` |
| `ai.sessionRename` | `{sessionId,title}` | `{title}` | `dialog/session/rename`；空标题由服务端拒绝（`请输入会话名称`），超长按 100 字截断 |

`AiSession`：

```ts
interface AiSession {
  id: string;
  title: string;      // '' 表示新会话，原生显示 labels.aiSessionEmpty
  isOpen: boolean;
  createdAt: string;
  updatedAt?: string;
}
```

会话切换 / 新建后，网页会先关闭该会话所有 SSE 订阅，再清空并重拉消息；原生只消费 `dialog.msgs` / `dialog.aiState`，不要自行清空列表。

### 3.4 输入区 AI 生成（compose）

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `ai.compose` | `{dialogId,prompt,model?,draft?}` | `{requestId}` | 立即返回；所有失败（无模型、接口失败、生成空内容）经 `dialog.aiCompose {done:true,error}` 回传 |
| `ai.composeCancel` | `{requestId}` | `true` | 停止生成；随后补一条 `dialog.aiCompose {done:true,cancelled:true}`。幂等：未知 requestId 返回 `true` |

- `prompt` 为空时同步拒绝（`请输入内容！`）。
- `model` 可选，格式 `${type}:${value}`；不传时用浮窗模型缓存的默认模型（`assistant/models` + `aiAssistant.model`）。
- `draft` 为原生输入框当前纯文本，用于填充上下文“当前草稿”；不传时取网页草稿。
- 网页把 `MESSAGE_AI_SYSTEM_PROMPT` + 会话信息 / 成员 / 最近消息 / 引用 / 草稿组装成 `system`，以 `assistant/send {kind:'compose', scope:'message', scope_ref:dialogId}` 发送。
- 生成结果是 Markdown 文本，**只回填输入框**，不自动发送。原生收到 `done=true` 且无 `error` / `cancelled` 后启用“应用”。

### 3.5 事件

```ts
'dialog.msgs':     { dialogId, upsert, remove, hasMore, loading, patch?, seq? };  // 见 2.3
'dialog.aiState':  { dialogId, ai: AiDialogState };
'dialog.aiCompose': {
  dialogId: string;
  requestId: string;
  text?: string;       // 当前完整 Markdown 输出（v1 不用 delta）
  done: boolean;
  cancelled?: boolean;
  error?: string;
};
```

- `dialog.aiState`：模型切换、新会话、打开历史会话、会话信息变化（`quick_msgs` / `session_id`）时推送；首屏由 `DialogSnapshot.ai` 下发，不重复推。
- `dialog.aiCompose`：`text` 为当前完整输出（不是增量）；原生直接替换预览文本。`done=true` 后不再有事件（除非再次 `ai.compose`）。
- 不新增 `msg.patch` 独立事件；AI 增量统一挂在 `dialog.msgs.patch`。

### 3.6 失败与边界

| 场景 | 行为 |
| --- | --- |
| `assistant/run/stream` 返回 `null` / 404 | 网页标记该消息订阅结束，不猜终态；等 `applyBot` 落库推送；用户重新进入会话时再续 |
| SSE 网络中断 | `subscribeRun` 最多重试 5 次；仍失败则结束订阅，等落库；不向原生报错（时间线保留最后内容） |
| 等待确认 | SSE 停在 `RUN_FINISHED.outcome.type='interrupt'`，网页保持连接并继续等待；`ai.resume` 后主动重启订阅 |
| 停止 | `RUN_ERROR.code='cancelled'` → 网页推 `ai.status cancelled` / 全量 `ai`；落库后同值 |
| 会话被关闭 / 切会话 / 页面隐藏 | 网页立即关闭该会话全部 SSE 与 compose 订阅，不再推送 |
| 原生发现 `seq` gap | 重新 `dialog.watch` 取快照（配平 `unwatch`）；不要请求单条消息补齐 |
| 非 AI 会话 | 不推 `aiState`，`NativeMsg` 无 `ai`；`ai.*` 请求由网页返回空 / 拒绝（以服务端为准） |

---

## 4. 原生时间线映射（对齐 `blocks.js`）

### 4.1 块整理

| 块 | 规则 | 交互 |
| --- | --- | --- |
| `process` | 连续的 `reasoning` 与**不带确认**的 `tool` 收进一组；遇到 `step` / `card` / `text` / 独立 `tool` / 旧式 `confirm` 断开 | 外层折叠；生成中默认展开，结束后默认收起 |
| `tool`（带确认） | `tool.id` 能在 `confirmMap` 找到对应 `confirm` 时单独成行 | 行下挂确认面板 |
| `step` | 按 `items` 渲染进度，全部 `completed` 自动收起 | 点标题展开 / 收起 |
| `card` | 按 `card` 分发；未知类型用 `fallback` Markdown | 见 4.4 |
| `text` | 正文；流式期间纯文本，结束后 RichDoc | 可点链接 / 复制 |
| `confirm`（旧式） | 只有当其 `id` 找不到对应 tool 行时才独立成块 | 同确认面板 |

隐藏工具：`show_card`、`write_todos` 不渲染工具行（它们分别由卡片 / 计划块表达）。计划块 `step` 与卡片块 `card` 都会断开 process 组。

### 4.2 执行过程组（process）

标题：

- 生成中：`正在执行中`（labels.aiRunning），超过 1 秒可追加 ` · 1.2s`（耗时由原生计算，`formatElapsed` 等价物）。
- 已结束：
  - `toolCount > 0` 且（组内行数 > 1 或 `failedCount > 0`）：
    - 有失败 → `执行工具 (*) 次，其中 (*) 次失败`（labels.aiToolFailed）
    - 无失败 → `执行工具 (*) 次`（labels.aiToolCount）
  - 否则 → `已处理`（labels.aiProcessed）

组内行：

- `reasoning`：生成中显示 `思考中`（labels.aiThinking），已结束显示 `已思考`（labels.aiThought）；摘要取最后一行（生成中）/ 第一行（已结束）。
- `tool`：图标 + `title || name`；`summary` 由 `toolSummary(part)` 生成（doo 命令等）；展开显示 `args`（`formatToolArgs`）与 `result`。
- 行状态（`toolState`）：
  - `confirming`：有 pending 确认
  - `running`：`status='running'` 且整体仍在生成
  - `error`：`status='error'`，或 `status='running'` 但整体已结束（视为中断）
  - `skipped`：确认被拒绝 / 过期
  - `done`：其余

图标与网页一致即可：运行中转圈、失败叉、跳过横线、完成勾。

### 4.3 独立工具行与确认面板

- 行头：状态图标 + `title || name`；`risk === 'danger'` 显示 `高风险`（labels.aiHighRisk）；确认状态非 pending 时显示标签。
- 确认标签：`approved → 已确认执行`（aiApproved）、`rejected → 已取消`（aiRejected）、`expired → 确认已过期`（aiExpired）、`pending → 需要你确认`（aiNeedConfirm）。
- `pending` 时展开面板：
  - `summary` 正文
  - `targets` 最多 10 条（对象取 `name || title` + `#id`）
  - 发起人显示 `取消`（拒绝）与 `确认执行`；其他人显示 `等待发起人确认`（aiWaitInitiator）
  - 请求飞行时两个按钮同时禁用
- 确认后新的 SSE 段会继续；不要本地把 `pending` 改成 `approved`，等 `ai.part` / `ai` 快照。

### 4.4 计划与卡片

计划：

```text
执行计划 2/5        // labels.aiPlan + completed/total
```

- 全部 `completed` 时自动收起；生成中默认展开。
- 行图标：`completed` 勾、`in_progress` 转圈、其余空心圆。

卡片：

| card | 内容 | D5 v1 交互 |
| --- | --- | --- |
| `task_list` | `data.tasks` 行（名称、备注、负责人、状态）；任务实时数据由原生按 id 拉取或复用现有任务缓存 | 只读；点行打开任务详情（`/task-detail`）；取不到任务显示 `无法查看`（aiCannotView） |
| `batch_preview` | `data.project_name || '#'+project_id`（`项目` = aiProject）、条目列表、已创建数、状态 | 发起人可勾选行（默认全选）并点 `全部创建 (n)`（`ai.batchCreate`）、`取消`（`ai.cardAction {action:'dismiss'}`）；失败行显示原因，已创建行显示 `已创建(*)个任务` 且可点开任务；非发起人只读 |
| 其他 | `fallback` 或 `title` | 按 Markdown 渲染；`无法查看` 兜底 |

- `state.status`：`created` 显示 `已创建(*)个任务`（aiCreatedTasks，* = state.created.length）；`dismissed` 显示 `已取消`；已处理卡片不再显示按钮。
- 非发起人：卡片只读，不显示动作按钮；批量卡显示 `等待发起人确认`。
- 卡片动作成功后，网页先推 `ai.part`（返回的卡片），服务端再推整条消息；原生不要重复提交（同一卡片动作由原生自行防抖）。
- `batch_preview` 的「全部创建」由原生把勾选行的下标交给 `ai.batchCreate`，网页负责逐条建任务并回写卡片；原生只按返回的 `errors` 标红失败行，不做本地合并。

### 4.5 正文与状态行

- 正文：`ai.text` 期间只累加纯文本；`{op:'ai'}` / 整条 `upsert` 到达后把 `parts` 中所有 `text` 转 RichDoc（Markdown）。`thinking` 等其它块不参与正文。
- 生成中状态行（时间线末尾，仅发起人可点）：
  - `waiting_confirm` → `等待确认`（aiWaitingConfirm）
  - 无任何可见内容 → `正在处理...`（aiProcessing）
  - 有内容 → 每 5 秒轮换 `执行中... / 正在分析... / 深入思考中... / 梳理思路中... / 正在整理... / 正在查阅资料... / 组织语言中... / 推敲细节中... / 反复斟酌中... / 正在核对信息...`
  - 文字流光效果可选；原生用等价动画即可。
- 点击状态行（仅发起人）→ 二次确认 `确定要停止生成吗？`（aiStopConfirm）→ `ai.cancel`；失败提示 `停止失败`（aiStopFailed）。
- 结束后：`error` 显示 `ai.error`；`cancelled` 显示 `已停止`（aiStopped）；`done` 不显示状态行。
- 非发起人：状态行不可点，只显示文字。

### 4.6 labels 对照

`DialogLabels` D5 区段（`types.ts`）必须逐字段 `$L` 填充。以下原文**全部已在 `language/original-web.txt`**，本契约不新增语言文件：

| key | 中文原文 |
| --- | --- |
| aiWaitingConfirm | 等待确认 |
| aiProcessing | 正在处理... |
| aiExecuting | 执行中... |
| aiAnalyzing | 正在分析... |
| aiThinking | 思考中 |
| aiThought | 已思考 |
| aiThinkingDots | 思考中... |
| aiNeedConfirm | 需要你确认 |
| aiConfirm | 确认执行 |
| aiApproved | 已确认执行 |
| aiRejected | 已取消 |
| aiExpired | 确认已过期 |
| aiHighRisk | 高风险 |
| aiWaitInitiator | 等待发起人确认 |
| aiPlan | 执行计划 |
| aiProcessed | 已处理 |
| aiRunning | 正在执行中 |
| aiToolCount | 执行工具 (*) 次 |
| aiToolFailed | 执行工具 (*) 次，其中 (*) 次失败 |
| aiStopped | 已停止 |
| aiStopConfirm | 确定要停止生成吗？ |
| aiStopFailed | 停止失败 |
| aiCreatedTasks | 已创建(*)个任务 |
| aiCreateAll | 全部创建 |
| aiCreateFailed | 创建失败 |
| aiCannotView | 无法查看 |
| aiProject | 项目 |
| aiSelectModel | 选择模型 |
| aiSessionEmpty | 新会话 |
| aiHistory | 历史会话 |
| aiCurrent | 当前 |
| aiRename | 重命名 |
| aiRenameSession | 重命名会话 |
| aiSessionPlaceholder | 请输入会话名称 |
| aiSessionHistoryTitle | 与(*)会话历史 |
| aiComposeTitle | AI 消息助手 |
| aiComposePlaceholder | 请简要描述消息的主题、语气或要点，AI 将生成完整消息 |
| aiGenerate | AI 生成 |
| aiApply | 应用 |
| aiGenerateEmpty | AI 未生成内容 |
| aiNoModel | 请选择模型 |
| aiLoadFailed | 加载失败 |
| aiNoMore | 没有更多了 |
| aiRetry | 重试 |
| aiOperationFailed | 操作失败 |
| aiSendFailed | 发送失败 |
| aiGone | 会话已不存在 |

状态行的 10 条轮换提示语同样取网页翻译（`sharedWebViewDialog.js` 的 `labels()`，D5 新增 `aiTips: string[]`），原生按 key 读取；`(*)` 一律由原生替换。

---

## 5. 网页侧实现（d5-web）

### 5.1 文件拆分

| 文件 | 内容 |
| --- | --- |
| `resources/assets/js/utils/sharedWebViewDialog.js`（改） | `labels()` 补 D5；`buildAi` / `aiSignature`；`msgSignature` 纳入 ai；`toNativeMsg` 输出 `native.ai`；快照补 `ai/seq`；`emitMsgs` / `emitPatch`（seq、签名同步）；`dialog.watch` 初始化 `seq` 并 `aiRuntime.prepare`；`dialog.unwatch` 关闭订阅；api 暴露 `watchers/setAiRuntime/emitPatch/buildAi`；最后安装 AI 模块 |
| `resources/assets/js/utils/sharedWebViewDialogAi.js`（新） | 全部 `ai.*` 请求；重注册 `dialog.aiModel/aiModelSet/sessionCreate`；SSE 订阅生命周期、parts diff、模型 / 会话状态、compose 流；导出 `installShellDialogAi(store, api)` |
| `resources/assets/js/utils/sharedWebViewDialogInfo.js`（改） | 删除已由 D5 接管的三个 AI handler（避免重复注册） |
| `resources/app/src/features/dialog/types.ts` | D5 类型（见第 2 节） |

### 5.2 订阅生命周期

1. `dialog.watch`：`prepare()` 读取模型偏好 / session id，扫描 ACTIVE（`queued|running`）消息并订阅；`waiting_confirm` 不主动订阅。
2. `flush` 每次消息变化后 `sync()`：新 ACTIVE 消息订阅；离开 ACTIVE / 被移出列表的消息停止订阅。每条消息只订阅一次。
3. SSE `onParts`：与上一帧 parts 做 diff：
   - 新 part → `ai.part`
   - 文本前缀增长 → `ai.text append`；其它变化 → `ai.text set`
   - 工具 / 计划 / 确认 / 卡片结构变化 → `ai.part`
   - part 被移除 → 全量 `{op:'ai'}`
4. SSE `onPhase`：`RUN_STARTED → running`、interrupt → `waiting_confirm`、cancelled → `cancelled`；推 `ai.status`。
5. SSE `onDone`：success / cancelled / error 推一次全量 `ai`；`gone` 不猜终态。终态后保留本地 parts，直到落库快照到达或会话关闭。
6. `ai.resume` 成功后关闭旧订阅并重新 `assistant/run/stream`；`dialog.unwatch` / `pagehide` / 会话切换立即关闭。
7. 每个 `dialog.msgs`（含纯 patch）递增 `seq`；`emitPatch` 同时更新该消息的签名，避免下一次 flush 重复整条 upsert。

### 5.3 compose 生命周期

1. `ai.compose` 同步生成 `requestId` 并立即返回；异步解析模型（浮窗模型，不读 `dialogAiModel`）、组装 system、`assistant/send`。
2. 有 `run.events_url` → `watchRun`，每帧推 `{text}`（完整 Markdown）；结束推 `{done:true,text}`。
3. 无 run / 生成空文本 → `{done:true,error:'AI 未生成内容'}`；接口失败 → `{done:true,error:msg}`。
4. `ai.composeCancel` 关闭 watcher、推 `{done:true,cancelled:true}`，再调 `assistant/cancel {message_id}`；幂等。
5. 会话关闭 / 页面隐藏时只关闭本地 watcher，不主动取消服务端 Run（与浮窗关闭行为一致）。

### 5.4 模型 / 会话口径

- `ai.modelSet` 只写 IndexedDB，不发后端；发送时网页 `aiModelName()` 自动带 `model_name`（已有逻辑，D5 不重复实现）。
- `ai.sessionCreate/Open` 后：`close(dialogId)` 停订阅 → `clearDialogMsgs` → `getDialogMsgs` 第一页 → `flush` → 推 `dialog.aiState`。
- `session_id` 通过 `saveDialog` 合并回缓存，并同步到 `AiDialogState.sessionId`。
- compose 的模型与 `dialogAiModel` 完全独立；不要把 compose 模型写进会话模型表。

---

## 6. 原生工作拆分（两个 worker）

> 原生现状（开工前先复核）：`useDialog.ts` 已有 `aiModel()/aiModelSet()/sessionCreate()`；`DialogScreen.tsx` 已接线；`bars/QuickBar.tsx` 已处理 `~ai-model-select` / `~ai-session-create` / `~ai-session-history`；`bars/PlusPanel.tsx` 已存在并含 “AI 生成” 入口（受 `aiVisible` 影响）。D5 worker 只做增量，不重写 D4。

### 6.1 Worker A：`d5-timeline`

职责：消息模型、patch 应用、时间线渲染、停止 / 确认 / 卡片动作。

| 独占文件 | 说明 |
| --- | --- |
| `src/features/dialog/useDialog.ts` | 接收 `aiState`、`dialog.msgs.patch`、`dialog.aiState`；维护消息 `ai`、`seq`、gap 重建；暴露 `cancelAi / resumeAi / cardAction` |
| `src/features/dialog/MessageBubble.tsx` | 有 `msg.ai` 时渲染 AI 时间线，替换普通 RichDoc 正文分支 |
| `src/features/dialog/ai/patch.ts`（新） | `MsgPatch` 归约：文本追加 / set、part upsert、status、全量覆盖；按 `(type,id)` 去重 |
| `src/features/dialog/ai/AiTimeline.tsx`（新） | `buildBlocks` 等价物 + 块分发 |
| `src/features/dialog/ai/AiProcess.tsx`（新） | 过程折叠组（标题、计数、耗时、行状态） |
| `src/features/dialog/ai/AiPartRow.tsx`（新） | reasoning / tool 单行、args/result 展开 |
| `src/features/dialog/ai/AiConfirm.tsx`（新） | 确认面板（pending / approved / rejected / expired） |
| `src/features/dialog/ai/AiPlan.tsx`（新） | 计划进度 |
| `src/features/dialog/ai/AiCard.tsx`（新） | `task_list` / `batch_preview` / fallback |
| `src/features/dialog/ai/AiStatus.tsx`（新） | 状态行、提示语轮换、停止二次确认 |
| `src/features/dialog/ai/LiveText.tsx`（新） | 流式纯文本累加 → 结束转 RichDoc |
| `src/features/dialog/ai/labels.ts`（新） | `DialogLabels` → `AiLabels` 兜底（含 `aiTips`） |
| `src/features/dialog/ai/markdown.ts`（新） | AI 正文 Markdown 子集 → RichDoc |
| `src/features/dialog/ai/actions.ts`（新） | `ai.cancel / ai.resume / ai.cardAction / ai.batchCreate` 与打开任务详情 |
| `src/features/dialog/ai/styles.ts`（新） | 时间线样式（按 palette 缓存） |

Worker A **不改** `DialogScreen.tsx`、`QuickBar.tsx`、`PlusPanel.tsx`、任何 `app/dialog-*.tsx`。

### 6.2 Worker B：`d5-panels`

职责：模型选择、历史会话、新会话、AI 生成 Bottom Sheet、`dialog.aiState` 的标题栏展示。

| 独占文件 | 说明 |
| --- | --- |
| `src/features/dialog/DialogScreen.tsx` | 挂载 D5 Sheet 宿主；标题栏模型标签；把 QuickBar 回调接到新 Sheet；消费 `dialog.aiState`（或从 `useDialog` 读 `aiState`，只读） |
| `src/features/dialog/bars/QuickBar.tsx` | `~ai-model-select` → 模型 Sheet；`~ai-session-create` → 新会话；`~ai-session-history` → 历史 Sheet（替换 D4 的“不支持”提示） |
| `src/features/dialog/bars/PlusPanel.tsx` | “AI 生成”入口接 compose Sheet（保持 `aiVisible` 门控） |
| `src/features/dialog/ai/sheets/ModelSheet.tsx`（新） | `ai.models` 列表 + `ai.modelSet`；单选、当前项标记 |
| `src/features/dialog/ai/sheets/SessionSheet.tsx`（新） | `ai.sessionList` 分页、`ai.sessionOpen`、`ai.sessionRename`、`ai.sessionCreate`；空标题显示 `aiSessionEmpty`；列表模式输入 + 确认 |
| `src/features/dialog/ai/sheets/ComposeSheet.tsx`（新） | prompt 输入、`ai.compose`/`ai.composeCancel`、流式预览、`aiApply` 回填输入框（不发送） |
| `src/features/dialog/ai/useAiSheets.ts`（新） | Sheet 状态、请求发起、防抖、错误提示、`dialog.aiCompose` 订阅 |

Worker B **不改** `useDialog.ts`、`MessageBubble.tsx`、`features/dialog/ai/patch.ts`、时间线组件；需要会话 id / 当前模型时只从 `DialogSnapshot.ai` / `dialog.aiState` 读。

### 6.3 共享文件与对接

- `src/features/dialog/types.ts`：本契约已一次性写入，两个 worker 只读。
- `src/app/_layout.tsx`：D5 不新增页面路由；Bottom Sheet 用现有 modal 机制。
- Worker B 的 `DialogScreen.tsx` 只把 Sheet 组件挂到树上；Worker A 的时间线全部在 `MessageBubble` 内，互不改文件。
- `dialog.aiCompose` 只由 Worker B 订阅；Worker A 不处理 compose。
- `dialog.aiState` 由 Worker A 写入 `useDialog` 状态、Worker B 从 `useDialog` 读并渲染标题栏；事件订阅只放在 `useDialog`（避免重复）。
- 跨 worker 需要的字段先在本契约补一行，再动代码；不得各自新增平行事件。

### 6.4 A→B 接口备注

- `useDialog` 已暴露 `cancelAi / resumeAi / cardAction / batchCreate`，并新增 `state.ai`（`AiDialogState | null`），Worker B 直接只读消费即可；D4 的 `aiModel / aiModelSet / sessionCreate` 签名不变，内部已切到 `ai.models / ai.modelSet / ai.sessionCreate`。
- 时间线的动作全部封装在 `features/dialog/ai/actions.ts`，`MessageBubble` 内直接调用，不经 `DialogScreen` 传参；Worker B 不需要给 `MessageBubble` 增加任何新 props。
- 卡片里的任务跳转复用现有 `/task-detail` 路由，不需要 `DialogScreen` 提供导航回调。
- `ai.batchCreate` 是 D5 新增请求（`types.ts` 已登记）；若 Worker B 的 Sheet 需要「全部创建」，直接调用 `useDialog().batchCreate`，不要另开请求名。

---

## 7. 验收清单

### 时间线 / 流式

- [ ] 打开历史 AI 回复：思考 / 工具 / 计划 / 确认 / 卡片 / 正文与网页 `message-parts.vue` 一致；`show_card` / `write_todos` 不出现。
- [ ] 生成中：process 组默认展开、状态行提示语轮换；结束后 process 收起、标题变为 `执行工具 (*) 次` / `已完成`。
- [ ] 长回复流式：只收到 `ai.text` 增量，无整条消息重发；结束后正文一次性转 RichDoc，与落库一致。
- [ ] `waiting_confirm` 停住；发起人确认 / 拒绝后时间线继续；非发起人只读。
- [ ] `ai.status cancelled` / `ai` 快照后状态行显示 `已停止`；错误显示服务端文案。
- [ ] 断开 WebView 再进入：`seq` gap 触发一次 `dialog.watch`，时间线与 DB 一致。

### 动作

- [ ] 发起人点状态行 → 二次确认 → `ai.cancel`；失败提示 `停止失败`。
- [ ] 确认面板：取消 / 确认执行只出现一次，飞行中禁用；成功后标签更新为 `已确认执行` / `已取消`。
- [ ] 卡片动作：`task_list` 点行打开任务详情，缺失显示 `无法查看`；`batch_preview` 默认全选、`全部创建 (n)` 走 `ai.batchCreate`（失败行显示原因、已创建行可点开任务）、`取消` 后显示 `已取消`，非发起人无按钮。
- [ ] 非发起人调用动作被服务端拒绝并展示原文（入口已隐藏）。

### 模型 / 会话 / compose

- [ ] 模型 Sheet 显示当前模型与列表；切换后下一条消息带 `model_name`（抓包 / 网页 store 验证）；标题栏即时更新。
- [ ] 新会话清空消息；历史列表分页、当前项标记、打开后消息正确、重命名即时生效；空标题显示 `新会话`。
- [ ] AI 生成 Sheet：流式预览、应用后回填输入框且不发送；取消 / 失败有提示；`aiVisible=false` 时入口隐藏。
- [ ] compose 生成中离开会话：本地订阅关闭，无泄漏事件。

### 通用

- [ ] `cd resources/app && npm run check` EXIT=0。
- [ ] 根目录 `npm run lint` 0 error、`npm run check:lang` 通过。
- [ ] 未新增后端 PHP 接口；未在冻结文件新增函数。
- [ ] D5 未新增语言原文（全部复用 `language/original-web.txt`）。

---

## 8. 产品取舍（原生 UI 按 iOS / Android 习惯）

1. **SSE 只在网页**：原生不持有 stream_token。换来的是单一数据源与更少的原生网络状态机；代价是 WebView 被销毁时流式更新中断，重新进入靠 `dialog.watch` 重建。
2. ~~流式正文用纯文本~~（已推翻）：实测生成中显示 `##` / `**` 原文、结束时突然变样更难受；现 `LiveText` 生成中也按 Markdown 渲染（按文本 memo 转换），Android 未见掉帧。
3. **`task_list` D5 v1 只读**：点行打开任务详情，不在消息里改任务状态（状态菜单涉及权限 / 项目 / 多人协作，网页入口更完整）。
4. **`batch_preview` 勾选 + 全部创建 + 取消**：可取消勾选，`全部创建 (n)` 走 `ai.batchCreate`；逐条编辑项目 / 负责人 / 字段仍不做。
5. **compose 模型独立于会话模型**：会话模型是“与机器人对话”的偏好，compose 是“写作助手”，两者不混用；Sheet 内提供独立的模型选择，经 `ai.composeModels` / `ai.composeModelSet` 读写浮窗默认模型。
6. **compose 只回填不发送**：AI 生成是草稿辅助；发送仍需用户确认，避免误发。
7. **状态行点击停止**：沿用网页“点状态行 → 二次确认”的隐藏入口，不额外占用工具栏；非发起人无入口。
8. **历史会话用 Bottom Sheet**：iOS / Android 的会话切换习惯是底部弹出列表；不新增整页路由，避免与现有 `dialog-*` 路由体系冲突。
9. **`waiting_confirm` 不主动订阅**：网页打开时等待确认的消息只需静态渲染确认面板；用户点确认后再续流，减少无意义的 SSE 连接。
10. **`seq` gap 用全量重建**：不实现 patch 补洞，保证最终一致优先；重建成本是一次快照，远低于维护补丁缓存的复杂度。

---

## 9. 未决问题

1. **原生任务实时数据来源**：`task_list` 行需要任务名称 / 备注 / 负责人 / 状态。D5 v1 的 `data.tasks` 只含生成时快照；原生是按 id 调任务详情 / 缓存，还是网页后续在 patch 中补实时字段，需在 Worker A 开工时确认。建议先用现有任务缓存 + 缺失显示 `无法查看`。
2. **compose 的图片**：网页浮窗支持图片，但原生 D5 v1 的 `ai.compose` 只传文本 prompt；如需图片生成，后续在 `ai.compose` 增加 `images`（需要先确认原生相册接入）。
3. **`dialog.aiState` 是否需要 `sessionTitle`**：当前只下发 `sessionId`；标题栏若要显示当前会话名，需网页额外查一次 session 详情或在下发时附带。D5 v1 标题栏只显示模型，不显示会话名。
4. **旧式 `streamMsgData`**：网页已弃用的 `dialog/msg/stream` 增量不在 D5 映射范围内；若仍有历史消息走该通道，按普通 `upsert` 处理。
5. **非发起人的状态行文案**：当前与发起人相同（只是不可点）；若产品希望显示“等待发起人操作”，需新增文案（目前未登记）。

---

## 10. 非目标

- 不实现原生浮窗 AI 助手（`AIAssistant` 的会话历史 / 图片 / 页面上下文）。
- 不实现原生建任务表单、项目选择、任务状态菜单。
- 不在原生重写 Markdown / RichDoc 渲染器。
- 不新增后端接口、不改 `assistant/*` 协议、不改 D0–D4 字段语义。
- 不支持 Electron 独立窗口的 AI 会话。
