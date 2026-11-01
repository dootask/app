# 会话窗口原生化规格（共享 WebView 阶段 3-B）

> 状态：实施中（2026-10-31：D0–D5 已实现未提交，D4、D5 Android 回归通过；iOS 待用户真机测）。实现前以本文为准，评审意见直接改本文。
> 前置：[shared-webview.md](shared-webview.md)（壳协议、层机制、任务详情原生页）。
> 能力盘点依据：网页端 `DialogWrapper.vue`、`ChatInput/`、`DialogView/`、`store/actions.js`。行号以盘点时的 `feat/ai-agent` 为准。

## 0. 目标与原则

- **范围**：App 内 `openDialog` 打开的会话窗口，整窗原生，范围是**竖屏布局**（网页 `windowPortrait`，即窗口宽减高 ≤ 50，包括手机竖屏和平板竖屏）下原本全屏弹出的 `DialogModal`。**横屏布局保留现在的网页版**（会话列表 + 内嵌会话），不做网页与原生分栏共存。消息 tab 的会话列表暂留网页。任务详情里的讨论区在下一期"任务窗口"中复用本期的会话内核。
- **不留半成品**：上线后会话窗口里不出现"在网页中打开"。开发期间 `dialog` 原生页只在开发包的 `nativePages` 中开放；全部批次验收后才对正式包开放。在此之前正式包仍走网页弹窗。
- **网页是能力清单，不是交互模板**。每项功能分两层：
  - **业务能力**：必须完整保留。字段、权限、接口语义与网页一致，两端互通。
  - **交互形式**：按 iOS/Android 习惯重新设计。网页里为兼容桌面和移动端而采用的形式（右键菜单、弹窗套弹窗、hover、Popover、右侧抽屉）不照搬。
- **数据仍经网页转发**，沿用任务详情的做法：网页 store 是唯一数据源，负责 WebSocket、PGP 加解密、缓存裁剪和已读合并，原生不另起一套。只有上传和录音这类必须由原生拿文件的场景，原生才直接请求接口（见 §3.5）。
- **翻译**：界面文案由网页 `$L` 翻译后下发（`dialog.labels`），原生不另维护翻译。新增文案登记到 `language/original-web.txt`。

## 1. 能力清单：业务能力 × 原生交互

"网页现状"一列只写和原生设计相关的部分。"改造理由"写明为什么不照搬。

### 1.1 消息列表

| 业务能力（保留） | 网页现状 | 原生交互（重设计） | 改造理由 |
|---|---|---|---|
| 分页：首屏 `position_id` / 上翻 `prev_id` / 下翻 `next_id`，每页 25 条 | VirtualList 估高，手动维护贴底与跳动 | **正序列表，不用倒置**（见 §5.4）：LegendList + `initialScrollAtEnd` + `maintainVisibleContentPosition`，上翻用 `onStartReached`。顶部 Skeleton，上翻无感预取：距顶部半屏时就开始拉 | 原生列表天然支持动态高度与锚点保持，不再需要估高补偿 |
| 未读分割线"以下为新消息"（`unread_one`） | 插在列表中 | 保留分割线。首次打开时**定位到第一条未读**并留出上文 2 条，不直接滚到底 | 网页也这么做，原生把定位做准 |
| 未读数 / @我 定位条（positionMsg） | 右上浮条 | 右下浮动按钮组：`↓ 12`（新消息数，点按到底）和 `@`（被 @ 时出现，点按依次跳到每条 @ 我的消息） | 拇指区操作；@ 可以连跳，不必一条条翻 |
| 新消息到达且不在底部 | msgNew 按钮 | 同上的 `↓ N` 按钮，带轻触感反馈；在底部时自动贴底 | — |
| 日期 | 每条显示相对时间，点按切换完整时间 | **新增日期分隔**（今天 / 昨天 / 星期X / 日期），气泡里只显示 `HH:mm`。完整时间在长按菜单头部显示 | 网页没有日期分组，每条带日期很冗余；改成 IM 通行做法 |
| 同人连续消息 | 每条都带头像和昵称 | **新增连续消息合并**：同一人 3 分钟内的连续消息只在首条显示昵称、末条显示头像，气泡间距收紧 | 群聊信息密度高一倍，是原生 IM 的普遍习惯 |
| 系统气泡 notice / tag / top / todo / withdraw | 居中灰字，点击定位原消息 | 保留。定位后目标气泡**高亮闪烁 1.5s** | 网页定位后不提示具体是哪条 |
| 撤回占位与"重新编辑" | 本地 IndexedDB 记录 | 保留，点"重新编辑"把原文回填到输入框并弹出键盘 | — |
| 置顶消息（`top_msg_id`） | 顶部常驻横幅 | 顶部紧凑条（单行摘要），点按跳到原消息，左滑或 × 取消置顶（需权限） | — |
| 待办（todo 条 + 抽屉，`dialog/msg/done`） | 顶部条 + 右侧抽屉 | 顶部条显示"N 条待办"，点按打开 **Bottom Sheet**；每项左滑完成，点按跳到原文 | 抽屉是桌面形态，手机上用底部弹层 |
| 已读回执：群聊环形百分比 + 名单；单聊单勾 / 双勾 | 点圆环弹 Popover | 群聊保留小圆环，点按打开 Bottom Sheet，分"已读 / 未读"两个分段；单聊保留勾 | — |
| 已读上报：50ms 合批、每次最多 100 条 | 由 store 处理 | 原生只上报"进入可视区的消息 id"，网页沿用现有合批逻辑 | 网页逻辑已稳定，不重写 |
| 红点 `dot`（被 @ 或提醒） | 气泡右下红点，点击清除 | 消息进入可视区后自动清除 | 不必让用户点 |
| 发送中 / 失败 / 过期 | 转圈；红色感叹号 → 弹窗二选一 | 发送中显示小时钟；失败显示红色感叹号，点按弹出 Action Sheet（重新发送 / 删除） | — |

### 1.2 消息气泡（长按菜单与手势）

| 业务能力（保留） | 网页现状 | 原生交互（重设计） | 改造理由 |
|---|---|---|---|
| 约 20 项消息操作：取消发送、回复、编辑、转文字、翻译、复制、转发、多选、撤回、查看、下载、标注、收藏、新任务、待办、置顶、完整对话、表情回应 | 长按弹出一个平铺菜单，所有项在一起 | **原生上下文菜单**：气泡上浮、背景模糊。顶部一行快捷表情（最近 3 个 + 常用 + "更多"）。下方按频率分组：<br>① 回复 · 复制 · 转发 · 多选<br>② 编辑 · 撤回 · 置顶 · 标注 · 待办 · 收藏 · 新任务<br>③ 翻译 · 转文字 · 完整对话<br>权限判断与网页 `actionPermission` 一致 | iOS 的 UIContextMenu 或 Android 的长按菜单是用户熟悉的形式；按使用频率分组，常用项一眼可见 |
| 回复 | 菜单项 | **新增：气泡右滑回复**（超过阈值时触感反馈，自动聚焦输入框） | 微信、Telegram、WhatsApp 通行手势 |
| 表情回应：点胶囊切换，点头像看名单（`dialog/msg/emoji`） | 胶囊 + 头像列表 + 抽屉 | 胶囊保留；**新增：双击气泡快速点赞（👍，可在设置中改）**；长按胶囊看名单（Bottom Sheet） | 最高频的回应一步完成 |
| 多选（转发、收藏、删除） | 勾选圆圈 + 底部条 | 进入后左侧出现勾选圈，**支持手指沿列表拖动连续勾选**；底部原生工具栏（转发 / 合并转发 / 收藏 / 新建任务） | 批量选择更快 |
| 复制 / 选择文本 | 菜单"复制"和"选择文本" | "复制"直接复制纯文本；"选择文本"打开**全屏文本页**，可自由选择和查找 | 气泡内选择文本在原生列表里体验差，全屏页更可控 |
| 编辑（仅文本，`update_id`） | 输入框顶部切换为编辑态 | 同样做法；编辑条上显示原文摘要，键盘的发送键变成 ✓ | — |
| 翻译 / 转文字 | 气泡下方追加译文 | 保留追加区；首次翻译时选择目标语言，之后记住选择 | — |

### 1.3 消息类型渲染

| 类型 | 原生渲染方案 | 交互 |
|---|---|---|
| `text`（HTML） | **网页预转换为富文本 AST**，原生用 `<Text>` 嵌套渲染（见 §4） | 链接打开内置浏览器；`#任务` 打开任务（以后是原生任务页）；`@成员` 打开用户资料卡（新增，网页上点了没反应）；待办清单勾选（仅发送人，`dialog/msg/checked`）；内联图片进入画廊 |
| `text` + `md`（含 AI 回复、多数 bot 模板） | 网页用 `MarkdownConver` 转成 HTML 后同样转 AST。代码块、表格、引用由原生组件渲染；KaTeX 公式这类无法转换的片段降级为富内容块（§4.3） | 代码块右上角"复制"；`dootask://` 深链走原生路由 |
| `longtext` | 摘要 + "查看全文" | 打开全屏阅读页（AST 渲染，支持查找） |
| 图片 | 缩略图按比例显示，加载中显示占位色块 | 点按打开**原生画廊**：双指缩放、下滑关闭并有回弹动画、左右切换同会话所有图片（由网页提供画廊索引）、长按保存 / 转发 / 识别二维码 |
| 视频 | 封面 + 时长 + 播放图标 | 全屏原生播放器（画中画、倍速） |
| 文件 | 图标 + 名称 + 大小 + 上传进度 | 点按即**系统预览**（iOS QuickLook，Android 用系统应用打开），下载进度显示在气泡上；长按"分享到…"走系统分享面板 |
| 语音 `record` | 波形条 + 时长；有转写时显示在下方 | 点按播放；**新增：连续播放下一条未听语音**；靠近听筒时自动切到听筒模式；全局唯一播放 |
| 位置 | 地图快照 + 标题 + 地址 | **新增：点按用系统地图打开**（网页现在点了没反应） |
| 会议 | 卡片 | "加入会议"走现有会议原生页 |
| 投票 / 接龙 | 原生卡片 | 投票直接在气泡里选择并提交；接龙打开 Bottom Sheet 编辑自己的条目 |
| 合并转发 | 标题 + 4 条预览 | 推入二级原生页（只读会话内核，可以继续点开图片和文件） |
| 模板：审批、`task_list`、`file_download`、`content` | 原生卡片 | `task_list` 每行可点开任务 |
| 模板：bot 指令（/help、/api 等） | 用 Markdown 管线渲染 | — |
| AI 运行消息 `msg.ai` | 原生时间线：推理折叠、工具行、计划进度、确认面板、结果卡片、正文流式 | 停止、确认 / 拒绝、卡片动作（见 §1.6） |
| 未知类型 | "未知的消息" | — |

### 1.4 输入区（Composer）

| 业务能力（保留） | 网页现状 | 原生交互（重设计） | 改造理由 |
|---|---|---|---|
| 文本、@ 成员（含所有人、群外成员）、#任务、~文件、%报告、/ 命令 | Quill 编辑器 + mention 插件 | **原生 TextInput + 实体区间模型**：@xx 作为整体 token，退格一次删整个；触发字符后在输入框上方弹出候选面板（分组、头像、在线状态），数据源由网页提供（`dialog.mentionSource`） | 原生输入法、光标和中文组字更可靠，不再需要网页里那些修 iOS/Android 光标的代码 |
| 格式：加粗、删除线、斜体、下划线、引用、列表、待办清单、链接 | App 内选区工具栏已被禁用，只能在全屏输入里用 | 在**展开输入（全屏编辑）**中提供格式工具栏，作用于选中文字；输出 HTML 与服务端白名单一致。普通输入不放格式工具，保持简洁 | 比网页 App 端能力更强，但不打扰日常输入 |
| 发送类型：auto（Markdown 自动判定）/ md / normal / silence | 长按发送键弹菜单 | 保留长按发送键菜单：静默发送、按 Markdown 发送、按普通格式发送；触感反馈 | — |
| 回车行为（`send_button_app`） | 设置项 | 保留，键盘回车键显示"发送"或"换行" | — |
| 表情：Unicode emoji、表情包、贴纸搜索 | 底部面板 | 表情面板和键盘**原地高度互换、无跳动**（面板高度等于上次键盘高度）；表情包和贴纸**点按直接发送**，保持现有语义 | IM 标准体验 |
| 快捷表情（输入恰好是表情名时浮出候选） | 输入框上方浮层 | 保留，横向一行 | — |
| 回复引用 | 顶部引用条，群聊自动 @ 原发送者 | 保留；引用条可点按跳回原消息 | — |
| 草稿（按会话，600ms 防抖） | IndexedDB | 仍由网页存储（`draft.save`），确保会话列表的"草稿"标记一致 | 会话列表还在网页 |
| 输入历史 ↑/↓ | 设备级 50 条 | 去掉；接硬件键盘时 `⌘↵` 发送、`↑` 编辑上一条自己的消息 | 手机没有方向键；横屏 / 外接键盘的重度场景仍在网页版 |
| "+"面板：可能要发的照片、新会议、拨打电话、图片、文件、匿名消息、接龙、投票、AI 生成、全屏输入 | 网格面板，图片和文件行为相同 | 面板顶部放**横向最近照片条**（系统相册最近 20 张，可多选、可勾"原图"），下方网格：拍摄 / 相册 / 文件 / 位置签到（机器人会话）/ 会议 / 电话 / 匿名 / 接龙 / 投票 / AI 生成 | 网页的"可能要发的照片"只给 1 张，原生直接给相册条 |
| 发送前预览（拖拽、粘贴） | 预览弹窗 | 选图后进入预览页，可加说明、删除、勾选原图 | — |
| 语音：按住说话、上滑取消、左滑转文字，3 分钟上限，600ms 下限 | Recorder.js 编码 mp3 | **原生录音**，手势与网页一致；全程触感反馈；转文字结果可以先编辑再发送，也可以选择发送原语音 | 原生麦克风更稳定，不受 WebView 权限影响 |
| 全屏输入 | 全屏 Modal 套第二个 Quill | 输入框上拖或点按展开图标 → 全屏编辑页（带格式工具栏） | — |
| AI 生成（`openAIAssistant`） | 全局 AI 助手弹窗 | Bottom Sheet：输入需求 → 预览 → 填入输入框 | — |
| 禁言 / 账号停用 | 输入区被替换为提示 | 同样替换为提示条 | — |

### 1.5 会话头部与会话级功能

| 业务能力（保留） | 网页现状 | 原生交互（重设计） |
|---|---|---|
| 头像、在线状态、标签（机器人 / 全员 / 部门 / 已完成 / 已删除 / 已归档）、其他会话的未读角标 | 头部 | 原生导航栏：返回按钮旁显示其他会话的未读总数；标题区点按进入**会话信息页** |
| 消息类型筛选（标注 / 待办 / 图片 / 文件 / 链接）、打开关联项目 / 任务 / OKR | 头部标签页 | 移到会话信息页的入口行。图片和文件改成**媒体网格页**（按月分组），链接改成列表页 |
| 会话内搜索（`search/message`） | 头部内嵌搜索 | 导航栏搜索按钮 → 搜索页，结果高亮，点按定位到原消息 |
| 右上菜单 13 项（置顶会话、免打扰、群设置、退出、转让、解散、举报、清空等） | 下拉菜单 | 全部收进**会话信息页**（iOS 分组列表样式）：成员宫格、群名 / 头像、群公告位置预留、置顶、免打扰、副群主、踢人规则、转让、解散、退出、举报 |
| 群成员管理：添加（最多 100）、移除、副群主 | 弹窗 | 成员宫格里的 `+` / `-`，选人页是原生多选 + 搜索 |
| 举报：7 种类型、原因、最多 5 张图 | 弹窗 | 原生表单页 |
| 机器人资料编辑（保留天数、webhook） | 弹窗 | 在会话信息页编辑 |
| 回复列表（`msgId` 子会话） | 右侧抽屉 | 推入二级页（只读会话内核 + 输入框，回复发到同一线程） |
| 快捷消息条（`quick_msgs`：签到、会议、AI 选模型 / 新会话 / 历史） | 输入框上方横条 | 保留横条，键盘弹出时隐藏 |
| 拨打电话（`dialog/tel`）、匿名消息 | "+"面板 | 单聊时**导航栏增加电话按钮** |
| 转发（单条 / 合并，最多 100 条发往 50 个会话，可留言、隐藏来源） | 弹窗 | 原生选会话页（最近会话 + 搜索，多选），底部确认条可写留言、开关"隐藏来源" |

### 1.6 AI 会话

| 业务能力（保留） | 原生交互 |
|---|---|
| 选模型（`dialogAiModel`）、新会话、历史会话 | 导航栏标题下显示当前模型，点按切换；历史会话用 Bottom Sheet |
| 流式回复（SSE：`assistant/run/stream` → `events_url`） | 由网页订阅 SSE 并归约 parts，按帧合并后推 `msg.patch` 给原生（§3.3），原生不接 SSE |
| 停止、确认 / 拒绝、卡片动作 | 原生按钮 → `shellRequest('ai.cancel' / 'ai.resume' / 'ai.cardAction')` |

## 2. 新增的人性化细节（汇总）

上表中已有的点不再重复，这里列跨功能的细节：

1. **触感反馈**统一规范：长按菜单弹出、右滑回复越过阈值、录音开始 / 取消、发送成功（轻微）、多选拖动经过每一条时。
2. **滚动位置记忆**：退出会话时如果不在底部，下次打开回到原位置（会话级、内存保存）。
3. **键盘与列表联动**：键盘弹出时列表跟随上移且保持底部对齐；是否继续跟随最新消息由用户手势决定（stick-to-end），翻历史时不会被打断；下拉列表可以交互式收起键盘（iOS `keyboardDismissMode=interactive`）。
4. **离线与弱网**：顶部细条提示"连接中…"；断网时发出的文本消息**排队、恢复后自动发送**（网页现在直接失败）。只排队文本，文件仍提示失败。
5. **链接预览**：仅当消息只包含一个链接时，显示标题和图标卡片，数据由网页或后端提供（可选，放在最后一批，待评估）。
6. **从推送直达**：点击推送进入会话并定位到该条消息，返回时回到消息 tab。
7. **截屏后分享**：不做，避免打扰。

## 3. 数据与同步协议

### 3.1 职责划分

| 方 | 职责 |
|---|---|
| 网页（新模块 `resources/assets/js/utils/sharedWebViewDialog.js`） | 拉取、合并、缓存、WebSocket、PGP、已读合批、草稿；把 store 数据转成原生可直接渲染的结构（AST、头像绝对地址、翻译文案）；发送动作的薄封装 |
| 原生 | 渲染、交互、本地 UI 状态（滚动、选择、面板）；录音、选图、上传、预览、播放 |

`actions.js` 已冻结，不新增 action。发送等薄封装写在新模块里，内部调用现有的 `call`、`saveDialogMsg` 等。

### 3.2 订阅：快照 + 增量

- `dialog.watch({dialogId, positionMsgId?})` 返回快照：`{dialog, msgs[], unreadOneId, top, todos, readSummary, draft, quote, labels, me}`。网页随即进入该会话的活跃态，等同于网页 `openDialog` 的副作用：标记 active、清通知、拉首屏。
- 增量事件经 `shellEmit` 推送，均带 `dialogId`：
  - `dialog.upsert` / `dialog.remove`：会话本体变化（名称、成员数、置顶、免打扰、禁言等）
  - `msg.upsert`（批量，按 id 覆盖）/ `msg.remove`（撤回、删除）/ `msg.patch`（AI 流式、上传进度这类高频局部更新）
  - `msg.receipt`：已读百分比变化
  - `todo.change` / `top.change`
  - `draft.change`：网页端或其他窗口改了草稿
- **挂钩方式**：用 `store.watch`（deep）分别观察该会话在 `state.dialogMsgs` 中的消息与 `cacheDialogs` 中的会话对象，按 id + 关键字段签名比对后推增量；转换结果按 id 缓存。不用 `subscribeAction`：已读（`dialogMsgRead`）、合并保存等多条路径直接改 store 里的对象，不经 action 结束回调，只有 watch 能完整捕获。订阅本身**不必改 actions.js**，只在入口 `openDialog` 内加竖屏分流到原生页。
- D0 落地的事件收敛为三个（契约见 `src/features/dialog/types.ts`）：`dialog.msgs`（`upsert` / `remove` 批量，含 `hasMore`、`loading`）、`dialog.info`（会话本体）、`dialog.gone`（会话不可用）。上面的 `msg.patch`、`todo.change` 等在用到的批次（D3–D5）再加。
- `dialog.unwatch` 取消订阅。计数方式与 `task.watch` 相同：同一会话可能同时出现在主层和回复线程。
- 分页：`dialog.loadMsgs({dialogId, prevId|nextId|positionId})`，由网页调 `dialog/msg/list`，返回该页 AST 化后的消息。
- **ID 一律按字符串传递**，与临时消息 id 统一处理。

### 3.3 消息的原生化结构

网页把每条消息转成 `NativeMsg`：

```ts
type NativeMsg = {
  id: string; dialogId: string; userid: number; createdAt: string; // 无 createdAt = 发送中
  type: string;               // 与服务端一致
  self: boolean;
  sender: { name: string; avatar: string; bot: boolean };
  reply?: { id: string; name: string; preview: string; thumb?: string };
  forward?: { userid: number; name: string; avatar: string; leave?: string };
  body: RichDoc | FileBody | RecordBody | VoteBody | ...;  // 按 type 区分
  emoji: { symbol: string; count: number; mine: boolean; avatars: string[] }[];
  meta: { replyNum: number; tag: boolean; todo: 0|1|2; modified: boolean; percentage: number; dot: boolean; error?: boolean };
  translation?: { lang: string; body: RichDoc };
  ai?: { status: string; parts: AiPart[]; mine: boolean };
};
```

按 id 缓存转换结果，内容不变不重新转换（与任务描述的 `contentCache` 相同做法）。

### 3.4 写操作（`shellRequest`）

| 方法 | 网页实现 |
|---|---|
| `msg.sendText({dialogId, html, textType, silence, replyId, updateId})` | 薄封装：构造临时消息 → `call dialog/msg/sendtext` → 复用 `DialogWrapper.sendSuccess` 的收尾逻辑（抽到新模块，`DialogWrapper` 也改为调用它，避免两份） |
| `msg.sendAnon` / `msg.sendLocation` / `msg.vote` / `msg.wordchain` / `msg.emoji` / `msg.withdraw` / `msg.tag` / `msg.todo` / `msg.top` / `msg.favorite` / `msg.checked` / `msg.translate` / `msg.convertRecord` / `msg.forward` / `msg.readList` / `msg.todoList` | 一一对应现有接口或 action |
| `dialog.read({ids})` | 交给 `dialogMsgRead` 合批 |
| `dialog.mentionSource({char, key})` | 复用 `getMentionSource` 的数据源逻辑（抽出为纯函数） |
| `dialog.gallery({dialogId, msgId})` | 返回画廊列表与起始下标 |
| `draft.save` / `quote.save` | `saveDialogDraft` / `saveDialogQuote` |
| `dialog.action({name, ...})` | 会话信息页的各项操作（置顶、免打扰、成员、转让、解散、退出、举报等） |
| `auth.uploadContext()` | 返回原生直传所需的地址与请求头（token、version、language 等），见 §3.5 |

### 3.5 原生直连接口的例外：上传与录音

文件在原生侧，网页拿不到，所以由原生上传：

- **普通文件 / 图片**：原生 multipart POST `dialog/msg/sendfile`。复用现有 `eeuiAppUploadPhoto` 的原生实现，扩展为任意文件。进度推给网页，由网页生成临时消息，再经 `msg.patch` 回到原生；成功后把返回的消息交给网页 `saveDialogMsg`。
- **≥10MB 分片**：原生实现 `upload/init|chunk|merge|cancel`，参数与 `chunkedUpload.js` 一致：5MB 分片、并发 3、重试 3 次、支持秒传。
- **加密**：网页的上传同样不经过 `call`，也不加密，与原生直传一致。文本类请求仍走网页 `call`，PGP 不受影响。
- **录音格式**：后端 `Base::record64save` 只接受 `mp3` / `wav`。原生录 AAC 体积小，但需要**后端放行 `m4a`**（改动小；网页、Electron、Safari 均能播放 AAC）。备选是原生录 wav，3 分钟约 5.7MB，不推荐。**待评审确认。**

## 4. 富文本渲染方案

### 4.1 为什么可以做原生

服务端入库前已按白名单规范化 HTML，只保留 `blockquote strong pre ol ul li em p s u a img` 和 `span.mention`（`WebSocketDialogMsg.php:1314`）。标签集合很小，转换成 AST 后完全可以用原生 `<Text>` 嵌套渲染，不需要每条气泡挂一个 WebView。

### 4.2 RichDoc 结构

```ts
type RichDoc = Block[];
type Block =
  | { t: 'p'; runs: Run[] }
  | { t: 'quote'; children: Block[] }
  | { t: 'list'; kind: 'ordered'|'bullet'|'checklist'; items: { checked?: boolean; children: Block[] }[] }
  | { t: 'code'; lang?: string; tokens: { text: string; color?: string }[] }   // 网页用 highlight.js 预着色
  | { t: 'table'; rows: Run[][][] }
  | { t: 'image'; src: string; w?: number; h?: number; emoticon?: boolean }
  | { t: 'reasoning'; children: Block[] }        // AI 思考过程，可折叠
  | { t: 'html'; html: string; height?: number }; // 降级块，见 4.3
type Run = { text: string; b?: 1; i?: 1; u?: 1; s?: 1; code?: 1;
             link?: string; mention?: { kind: 'user'|'task'|'okr'|'file'|'report'; id: string };
             quick?: { kind: 'set'|'insert'; text: string } };
```

- 纯表情（1–3 个 emoji 或单个表情包）由网页标记为 `bigEmoji`，原生不画气泡，放大显示。
- `{{RemoteURL}}` 和相对地址都由网页补全为绝对地址。
- 网页的 `formatTextMsg` 与 `MarkdownConver` 原样复用，**AST 转换器是新增代码**，与任务描述的 `contentBlocks` 合并成一个通用模块，供任务窗口复用。

### 4.3 降级块

KaTeX 公式、`<details>`（`/api` 文档）这类无法稳定转换的片段，输出为 `{t:'html'}`。原生显示为"富内容"卡片（标题和摘要），点按进入全屏的轻量 WebView 查看。降级只用于少见内容，不影响常见消息。

## 5. 布局

### 5.1 手机竖屏

推入原生页，并用 iOS 侧滑 / Android 返回键退出。层机制沿用任务详情：网页主层不动，会话页是原生层。

### 5.2 横屏：保留网页版

- 入口判断与网页现有布局一致：网页 `openDialog` 只在 `windowPortrait` 时调用 `shellOpenNative('dialog')`。横屏时照旧在网页内嵌会话，不调原生。平板竖屏走原生，平板横屏走网页。
- **原生会话打开期间转到横屏**：原生页保持打开，单栏显示，气泡最大宽度 `min(70%, 560pt)`，避免打断正在输入的内容。返回后回到网页，下次在横屏下打开就走网页。
- 不做网页与原生分栏，主页面结构（`index.tsx`、层协调器）不需要改。

### 5.3 外接键盘

只做最基本的两项：`⌘↵` 发送、`Esc` 取消引用 / 编辑。

### 5.4 消息列表方向：正序，不用倒置

调研结论（2026-10-31）：

- FlashList v2 与 Legend List 都不推荐 `inverted`：倒置靠负向 scale 变换实现，会带来动画、手势等一系列怪问题；RN 上倒置 FlatList 还有无障碍朗读顺序反向、嵌套横向列表 `scrollToEnd` 异常等副作用。
- 采用 **Legend List 3.6 正序**：数据按时间正序，`initialScrollAtEnd` 首屏贴底，`onStartReached` 上翻加载，`maintainVisibleContentPosition` 保证插入旧消息时不跳动；打开时定位到第一条未读。

选 LegendList 的理由：

- `maintainScrollAtEnd` 可以按状态开关：是否跟随最新消息由用户手势决定（stick-to-end），而不是当前距底距离；行测量把底推远后，正在翻历史的用户不会被拉回底部。
- `reportContentInset` 让 `scrollToEnd` 和贴底判断包含键盘 + 输入区占住的底部空间；配合 `react-native-keyboard-controller` 的 `KeyboardChatScrollView`（作为 `renderScrollComponent`）原生抬升列表内容，列表 frame 不收缩。
- `initialScrollAtEnd` + `onReady`：首屏直接落在底部，`onReady` 后等两帧再显示，避免首帧停在中间。
- 键盘联动用已安装的 `react-native-keyboard-controller`；`@legendapp/list` 新增依赖（3.6.0）。

## 6. 分批与验收

正式包开放的前提是 **D0–D6 全部验收通过**。在此之前只在开发包开放 `nativePages.dialog`。

| 批次 | 内容 | 验收要点 |
|---|---|---|
| D0 内核 | 网页 `sharedWebViewDialog.js`（watch / 增量 / 分页 / 已读）、AST 转换器、原生会话 store 与正序列表（LegendList，§5.4）、文本 / Markdown / 系统气泡渲染、日期分隔与连续合并、未读定位与浮动按钮、发送纯文本（含失败重发） | 收发互通；与网页端对照已读、未读数、撤回、编辑实时同步；上翻 500 条不卡；冷启动后打开会话首屏 < 300ms（有缓存时） |
| D1 输入 | 原生 Composer：@ / # / ~ / % / / 候选、实体 token、表情面板与键盘互换、表情包直发、回复引用（含自动 @）、编辑、撤回重新编辑、草稿、发送菜单、Markdown 判定、长按消息临时菜单（回复 / 编辑 / 复制，D3 替换为完整菜单）。**全屏编辑与格式工具栏拆到 D1c** | 发出的 HTML 与网页发出的在服务端存储一致（对比入库内容）；中文输入法组字期间不误触发 |
| D1c 输入增强 | 全屏编辑、格式工具栏（加粗 / 列表等，需要原生富文本输入方案） | 与网页格式化后发出的 HTML 一致 |
| D2 媒体 | 「+」面板（最近照片条、相册、拍摄、文件；会议 / 投票 / 接龙 / AI 等入口归 D4 / D5）、发送预览页、原生上传与分片（≥10MB，并发 3、单片重试、跳过已收分片）、取消与失败重试、图片 / 视频画廊（保存、分享）、文件下载后 QuickLook / 打开方式、原生录音 m4a（后端已放行）、语音播放与连播他人语音、发送前转文字与已发语音转文字 | 10MB 以上文件可取消、失败可重试；语音在网页端可以播放 |
| D3 消息操作 | 上下文菜单全部项与权限、右滑回复、双击回应、表情回应名单、多选（含拖动多选）、转发与合并转发、翻译、标注 / 待办 / 置顶 / 收藏 / 新任务、已读名单 | 与网页逐项对照权限矩阵（自己 / 他人 × 群主 / 成员 × 消息类型） |
| D4 会话级 | 导航栏、会话信息页（全部设置项）、成员管理、搜索、媒体网格 / 链接 / 标注 / 待办列表、置顶条、待办 Sheet、回复线程页、合并转发详情页、投票、接龙、会议、位置、匿名、电话、举报、机器人资料、禁言 / 停用 | 网页右上菜单（实际 12 个命令，见 `docs/d4-grounding.md`）逐项有原生入口；「独立窗口」不迁移，「清空记录」「群公告」不存在不做 |
| D5 AI | AI 运行消息时间线、流式 patch、停止 / 确认 / 卡片动作、模型切换、会话历史、AI 生成 | 长回复流式输出不掉帧（60fps），结束后内容与落库一致 |
| D6 收尾 | 横竖屏切换（打开中转横屏保持、横屏入口走网页）、外接键盘快捷键、推送直达定位、离线排队 | 横竖屏各打开 / 切换 / 返回一次，网页与原生互不残留；推送点进定位正确 |

- 每批验收：iOS 由用户真机测；Android 由 Codex 在 Mac mini 上真机按用例回归，结果写入 `tests/playwright-results/` 的同类报告格式。
- 每批完成后跑 `npm run lint`、`npm run check:lang`；改到后端时跑 `./cmd composer stan`。
- ai-kb：会话窗口交互变化属于用户可见功能，**在 D6 正式开放的同一次提交中**同步更新 `resources/ai-kb/` 的相关条目。

## 7. 风险与待决事项

| # | 事项 | 建议 |
|---|---|---|
| 1 | 录音格式：后端只收 mp3 / wav | 已放行 m4a（`Base::record64save`，兼容 `audio/x-m4a` / `audio/mp4` 写法） |
| 2 | `subscribeAction` 可能漏掉不经过这 6 个 action 的路径 | D0 写一份路径清单逐条测；漏的用 `store.subscribe`（mutation）补 |
| 3 | 列表库选型 | 已改用 Legend List（按 §5.4 四项——首屏贴底、上翻不跳动、定位未读、键盘联动——验收） |
| 4 | 大会话（数千条）AST 转换耗时 | 只转换当前窗口 ± 1 页；按 id 缓存；放到 `requestIdleCallback` 中做 |
| 5 | 新增的日期分隔与连续合并会改变阅读习惯 | 这是原生 IM 的通行做法，建议直接上；如有异议可以加开关 |
| 6 | 离线排队发送 | 只排队文本，失败超过 24h 转为失败态 |
| 7 | 网页 `DialogWrapper` 里的发送收尾逻辑要抽到新模块 | 抽取后网页与原生共用，注意不往 `actions.js` 加函数 |
| 8 | 旧版 App 包没有 `dialog` 原生页 | `shellOpenNative` 返回 false 时继续走网页弹窗，与任务页相同 |
| 9 | 候选源逻辑在 `shellMentionSource.js` 中复制了一份 ChatInput.getMentionSource | 两份需同步维护；后续让 ChatInput 改调该模块，消除重复 |
| 10 | MD 发送：网页 Quill `getText()` 会丢掉 @ 等实体，原生 `docToMarkdown` 保留为 `@名字` 纯文本 | 保留原生行为（更符合预期），不向网页的缺陷看齐 |
| 11 | 编辑 / 重新编辑回填走 `htmlToDoc`，加粗、列表等格式与表情图片会降级为纯文本（表情转为 `[名称]`） | D1c 引入富文本输入后解决；在此之前编辑带格式的消息会丢格式 |
| 12 | 群聊 0% 已读环与「发送中」外观相近，Android 回归时被误判为发送卡住 | D3 调整已读状态样式（未读用空心勾或文字），与发送中明确区分 |
| 13 | D2 中文兜底文案在 `d2Labels.ts`（发送侧）与 `media/labels.ts`（查看侧）各有一份 | 后续合并为一份；旧网页缺字段时才用到 |
| 14 | 语音（最长 3 分钟约 1.5MB base64）经 `evaluate` 传给网页再提交 | 先观察真机耗时；不理想时改为原生直接 multipart 提交 |
| 15 | Android 上 @ 候选面板不出现（2026-10-31 D1 回归） | 已修：首次拉成员超过本地 3s 等待即返回空；改为无本地缓存时最长等 12s（`shellMentionSource.js`）。# / / 本来正常 |
| 16 | Android `UploadTask` 请求头只收字符串，网页 `uploadHeaders()` 里的数字值会让上传直接被拒 | 已修：原生 `engine.ts` 统一 `stringHeaders()` 转字符串、丢空值 |
| 17 | `msg.newTask` 需要网页的新建任务弹窗，原生页盖着时看不见 | 网页打开弹窗后原生 `router.back()` 退回网页（有意取舍）；后续若做原生新建任务页再替换 |
| 18 | 「隐藏翻译」无独立请求 | 复用 `msg.translate { language: '' }`：只删该消息译文缓存，不改全局翻译语言（与网页一致） |
| 19 | iOS 模拟器首次启动的网页隐私协议弹窗无法被自动化点击 | 需人工点一次「同意」；之后 Codex 可在 iOS 模拟器回归 |
| 20 | 模拟器录音为静音，「语音转文字」返回「语音转文字失败」 | 后端在识别结果为空时报此错；需真机录真实语音验证 |
| 21 | 清空聊天记录、群公告：网页与后端都不存在 | D4 不做、不留占位，从验收中删除；需要时另行立项加接口 |
| 22 | Android 原生页盖住 H5 层时共享 WebView 被摘出窗口而冻结，壳请求超时、上传卡 0%（2026-10-31 D4 回归） | 已修：原生页在上时 WebView 延迟 400ms 停到 park 位（`coordinator.ts` `setNativeOnTop` + `_layout.tsx` 按路径判断），仅 Android |
| 23 | Android 长按菜单不出、文件点按偶发无反应（D4 回归） | 已修：右滑回复 Pan 的 `activeOffsetX([14, 400])` 在 RNGH 里表示「≤14 或 ≥400 即激活」，任意微小位移就激活并取消内层 Pressable；改为 `activeOffsetX: 14`（只向右），手势改用 v3 `usePanGesture` |
| 24 | 无扩展名文件（octet-stream）在 Android 点按「没反应」：系统 VIEW 被 Google Wallet 的 pkpass 入口认领后立刻关闭 | 已修：Android 上未知类型跳过预览直接走系统分享面板（`album.ts` `previewOrShare`） |
| 25 | 设待办后待办条不出现：设置人收不到自己这条 update 推送，网页 store 的 `dialogTodos` 不刷新 | 已修：壳 `msg.todo` 成功后调用 `refreshTodos` 再 `flush`，推 `dialog.todos` |
| 26 | AI 流式回复：新内容把底推远后列表不再跟随 | 已修：跟随与否由用户手势决定（stick-to-end 锁存），生成中在底部就一直贴底 |
| 27 | Android 上 AI Sheet（Modal）里键盘与底部栏状态错乱 | 已修：`DialogScreen` 对底部栏做锁存，Modal 打开期间不随键盘事件切换 |
| 28 | Android Fabric 多行输入框：发送清空恰逢键盘收起（输入法结束组字）时，高度卡在旧的多行高度，重新聚焦也不恢复 | 已修：`Composer` 在内容为空且 `onLayout` 高度超过单行时重挂 TextInput（必要时恢复焦点），仅 Android；已回归 |
| 29 | AI 生成（compose）的模型列表与机器人会话模型是两套 | 新增 `ai.composeModels` / `ai.composeModelSet`，Sheet 内可切模型（取代 d5-contract §8.5 的“不提供选择”） |
| 30 | D5 原生请求 `ai.sessionCreate`，网页只注册了 D4 名 `dialog.sessionCreate`，点「开启新会话」报 unknown method | 已修：`sharedWebViewDialogAi.js` 两个名字注册同一实现 |
| 31 | 流式正文先显示 `##` / `**` 原文、结束后突然变样 | 已修：`LiveText` 生成中也渲染 Markdown（memo 转换），取代 d5-contract §8.2 的纯文本取舍 |
| 32 | Markdown 表格列宽不齐、有序项下的嵌套列表被渲染成并列列表 | 已修：表格两遍测宽（隐藏测量层）；`markdown.ts` 按缩进递归解析嵌套列表 |
| 33 | AI 回复里常出现英文 `SESSION INTENT / SUMMARY / ARTIFACTS / NEXT STEPS` 段落 | 服务端 text part 原文如此（疑为 AI 插件上下文压缩摘要外泄），网页同样显示；非原生问题，待插件侧排查 |
| 34 | Doo AI 默认模型 `deepseek-v4-flash` 调用返回 404 | 服务端模型配置问题，需在 AI 设置里修正 |
