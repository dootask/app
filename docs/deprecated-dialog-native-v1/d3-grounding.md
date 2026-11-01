# D3 Grounding：消息操作现状（只读调研）

> 对象：网页消息上下文菜单与全部消息操作链路（`DialogWrapper.vue`、`DialogItem.vue`、`DialogView/*`、`Forwarder/*`、`DialogRespond.vue`、`store/actions.js`、`DialogController` 的 `msg__*`、`WebSocketDialogMsg`），以及 App 当前契约（`resources/app/src/features/dialog`）。
> 行号以当前 `feat/ai-agent` 工作区为准。本文只回答“现在是什么”，不含实现代码。

## 0. 结论摘要

1. 网页菜单是 `DialogWrapper` 里的一个 iView `Dropdown`，由 `operateItem`（当前被长按的消息对象）直接驱动，没有独立的菜单模型。菜单项由模板 `v-if` + `actionPermission()` 决定；系统消息（`notice/tag/top/todo/withdraw`）根本不进入可长按分支，临时消息只显示“取消发送”。
2. 完整菜单 15 个固定项（回复、编辑、转文字、翻译、转发、多选、撤回、查看、下载、标注、收藏、新任务、设待办、置顶、完整对话），另加 0–4 个按长按目标动态生成的复制项与一行表情；临时消息只有“取消发送”。
3. 撤回 / 编辑时限来自系统配置 `msg_rev_limit`、`msg_edit_limit`（分钟）。机器人消息与“自己和自己”的会话跳过校验；超时错误为 `已超过{时限描述}，此消息不可撤回/修改`。
4. 权限分布不均：撤回 / 编辑限本人；已读名单仅发送人可查；文件查看 / 下载另走 `CollaborationFileService::authorizeMessage`；标注、收藏、置顶对消息没有发送人限制；待办的“设置/取消他人”受系统开关 `todo_set_permission` 约束。
5. **网页没有用户侧“删除消息”入口/接口**。只有：自己的消息撤回、发送失败临时消息的“取消发送”、以及壳协议已有的 `dialog.discard`（丢弃本地临时消息）。D3 的“删除”应落到临时消息，不要新增服务端删除。
6. 右滑回复、双击回应在网页不存在（全库只有 `AIAssistant/modal.vue` 有 `dblclick`）。二者是原生新增手势，分别映射现有 `dialog.quote(id,'reply')` 与 `dialog/msg/emoji`。
7. 表情回应数据是 `msg.emoji = [{symbol, userids:[userid...]}]`；网页菜单的表情来源 = 最近 3 个 + 9 个固定默认（`.some` 用法导致 9 个全部追加，最多 12 个）；“更多”打开完整 emoji 选择器。回应名单只有 `userids`，头像由前端 `UserAvatar` 按 userid 解析。
8. 转发目标选择器是 `UserSelect`，三页签：最近（`store.cacheDialogs`）、通讯录（`users/search`）、项目成员（`project/lists`）；会话目标编码为 `d:<dialogId>`，用户目标直接是 userid。最多选 50 个目标、100 条消息。
9. 翻译由 AI 生成并落库 `WebSocketDialogMsgTranslate`；网页缓存在 `cacheTranslations`（IndexedDB，key=`msg-<id>`），显示时按当前 `cacheTranslationLanguage` 匹配。**消息签名不含翻译内容**，原生需新增字段或事件。
10. 已读名单接口只允许发送人查（`不是发送人`），返回 `WebSocketDialogMsgRead` 行；网页按 `read_at` 拆已读/未读并排除自己。
11. 待办成员来自 `dialog/msg/todolist`；完成待办提交的是**待办行的 id**（不是消息 id）；提醒时间用 `dialog/msg/todoremind` 单独设置。
12. 新建任务不调聊天接口：网页 `emitter.emit('addTask', {owner, content})` → `manage.vue` 打开 `TaskAdd` 弹窗（预填内容）→ `store.dispatch('taskAdd')` → `project/task/add`。原生应通过壳请求让网页执行该流程，不应重写任务表单。
13. 引用、标注、待办、置顶、系统消息的“点一下定位”统一走 `onPositionId`：目标不在已加载列表时，带 `position_id` 调 `dialog/msg/list` 直到命中。原生需要对应的 `msg.position`。
14. 现有原生契约缺失较多：`emoji.userids`、`favorited`、置顶、撤回/编辑时限、可转发/可选/可翻译/可转写/可建任务、`merge-forward` body、翻译内容、会话置顶字段、待办成员与完成状态等都没有。

## 1. 菜单项清单 × 显示条件 × 权限

### 结论

- 长按进入菜单的唯一入口是消息区的 `v-longpress`，回调 `handleLongpress` 把消息对象写进 `operateItem`；菜单打开时额外请求收藏状态。
- 菜单模板分两支：`!operateItem.created_at`（临时消息）只显示“取消发送”；其余进入完整菜单。
- 系统消息不渲染 `DialogView` 的普通分支，因此没有长按菜单；多选勾选也显式排除它们。
- “回复”只在 `msgId === 0`（正常会话窗口）出现；“完整对话”只在 `msgType !== ''`（会话内搜索/过滤模式）出现。
- “查看/下载”只对 `type === 'file'` 出现；`longtext` 虽然 `onViewFile` 有兼容，但菜单里没有入口。
- 表情行对所有非系统消息都显示。

### 菜单矩阵

| 菜单项 | 文案 | 前端出现条件 | 服务端 / 其它限制 | 代码位置 |
| --- | --- | --- | --- | --- |
| 取消发送 | 取消发送 | `!operateItem.created_at`（临时消息） | 仅本地临时消息；分片上传会 abort + `upload/cancel` | `DialogWrapper.vue:334-345`、`:3662-3700` |
| 回复 | 回复 | `msgId === 0`，非系统消息 | 无接口；写 store 引用 | `:349-352`、`:3702-3706` |
| 编辑 | 编辑 | `operateItem.userid == userId && type === 'text'` | `msg_edit_limit`；bot / 自聊免限 | `:353-356`、`:1814-1843` |
| 转文字 | 转文字 | `type === 'record' && !msg.text` | 仅 `record`；AI 转写 | `:357-360`、`:4575-4581` |
| 翻译 | 翻译 | `['text','record'].includes(type) && msg.text` | 服务端仅 text/record 且正文非空 | `:361-364`、`:4583-4584` |
| 复制类 | 复制 / 复制图片 / 下载图片 / 复制链接 / 复制文本 / 选择复制 | 按长按目标动态生成 | 图片需 Electron 才能复制图片；文本消息才出文本项 | `:365-371`、`:3446-3487` |
| 转发 | 转发 | 排除 `tag/top/todo/notice/word-chain/vote/template` | 服务端同黑名单 | `:372-375`、`:4566-4570` |
| 多选 | 多选 | 同“转发” | 最多 100 条 | `:376-379`、`:3271-3280` |
| 撤回 | 撤回 | `operateItem.userid == userId` | `msg_rev_limit`；bot / 自聊免限 | `:380-383`、`:3892-3932` |
| 查看 | 查看 | `type === 'file'` | 文件鉴权 | `:384-388`、`:4082-4127` |
| 下载 | 下载 | `type === 'file'` | 文件鉴权 | `:389-393`、`:4165-4185` |
| 标注 | 标注 / 取消标注 | 所有非系统消息 | 服务端拒绝 `tag/todo/notice` | `:394-397`、`:4308-4330` |
| 收藏 | 收藏 / 取消收藏 | 所有非系统消息 | 打开菜单时异步查收藏态 | `:398-401`、`:4332-4368` |
| 新任务 | 新任务 | `type === 'text'` | 仅文本；打开网页任务弹窗 | `:402-405`、`:3630-3636` |
| 设待办 | 设待办 / 取消待办 | 所有非系统消息 | 服务端拒绝 `tag/todo/notice`；`todo_set_permission` | `:406-409`、`:4388-4455` |
| 置顶 | 置顶 / 取消置顶 | 所有非系统消息 | 无权限校验（会话成员均可） | `:410-413`、`:4667-4736` |
| 完整对话 | 完整对话 | `msgType !== ''`（搜索模式） | 定位到消息 | `:414-417`、`:2330-2398` |
| 表情 | 表情行 + 更多 | 所有非系统消息 | emoji 正则校验 | `:420-433`、`:4227-4265` |

### 证据

- 长按入口：`v-longpress="{callback: handleLongpress, preventEndEvent: true}"` `DialogWrapper.vue:187`；`handleLongpress` `:3415-3497`；菜单状态在同一帧写入 `:3431-3496`。
- 菜单模板：`DialogWrapper.vue:323-434`；临时消息分支 `:334-345`；完整菜单 `:347-417`；表情行 `:419-433`。
- 权限函数 `actionPermission`：`DialogWrapper.vue:4564-4588`。
- 系统消息分支不出现在普通消息模板：`DialogItem.vue:5-45`，普通消息从 `:46` 的 `v-else` 开始。
- 多选可选类型：`DialogItem.vue:164-166`（排除 `tag/top/todo/notice/withdraw/word-chain/vote/template`）。
- 时限：`Setting::validateMsgLimit` `app/Models/Setting.php:560-584`；调用点撤回 `DialogController.php:2084-2089`、编辑 `:1050-1054`。
- 待办权限：`app/Models/WebSocketDialog.php:730-760`、`WebSocketDialogMsg.php:428-435`、`DialogController.php:2710-2716`。
- 文件鉴权：`DialogController.php:2048-2056`（`CollaborationFileService::authorizeMessage`）。

## 2. 各操作的后端接口与本地状态更新

### 2.1 取消发送（临时消息）

- 没有服务端接口。分片上传会 abort 在飞请求并调 `upload/cancel`；照片走 `eeuiAppCancelUploadPhoto`；普通上传销毁 iView 文件。最后从 `tempMsgs` 移除。
- 原生：已有 `dialog.discard` 处理发送失败 / 本地临时消息，D3 不需要新接口。
- 证据：`DialogWrapper.vue:3662-3700`；壳侧 `dialog.discard` `sharedWebViewDialog.js:1456-1462`。

### 2.2 回复

- 无接口。`onReply` 设置 store 引用（`saveDialogQuote`），群聊回复他人时自动 @ 原发送者。
- 原生 D1 已通过 `dialog.quote` 完成：返回 `{quote, mention}`，`update` 类型时另有 `{fill}`。
- 证据：`DialogWrapper.vue:3702-3706`；`sharedWebViewDialog.js:1114-1155`；原生 `useDialog.ts:387-397`、`DialogScreen.tsx:178-188`。

### 2.3 编辑

- `POST dialog/msg/sendtext`，参数 `dialog_id`、`update_id`、`text`、`text_type`、`silence`；服务端按 `update_id` 走 `update-<id>` / `change-<id>` 并校验编辑时限。返回更新后的消息。
- 本地：`sendSuccess(data, 0, true)` 替换消息，然后 `onPositionId(update_id)` 滚回原位置。
- 证据：`DialogWrapper.vue:1814-1843`；`DialogController.php:1026-1054`。

### 2.4 转文字

- `dialog/msg/voice2text`，参数 `msg_id`；仅 `record`；若已有转写会补 `text_userid`；AI 生成失败按错误返回。
- 本地：`saveDialogMsg` 更新该消息。
- 证据：`DialogWrapper.vue:3737-3758`；`DialogController.php:2108-2170`；壳侧 `dialog.voice2text` `sharedWebViewDialog.js:1418-1435`。

### 2.5 翻译

- `GET dialog/msg/translation`，参数 `msg_id`、`language`（必填）、`force`（1=重新翻译）。返回 `{msg_id, language, content}`。
- 本地：`saveTranslation({key:'msg-'+id, language, content})`，持久化到 IndexedDB；`text.vue` 按 `cacheTranslationLanguage` 匹配显示；`removeTranslation` 隐藏；重译先删后带 `force=1` 请求。
- 证据：`DialogWrapper.vue:3760-3793`、`:3795-3816`；`DialogView/text.vue:17-24`、`:43-50`；`store/actions.js:4609-4641`；`DialogController.php:2173-2244`。

### 2.6 复制

- 长按目标是 `<img>`：可复制图片（仅 Electron，走 `copyBase64Image`）、下载图片；`<a>`：复制链接；文本消息：复制文本（去 HTML）、选择复制（弹 Drawer 自选片段）。
- 原生没有这些 DOM 目标，应按消息 body 提供“复制文本 / 复制链接 / 复制图片”等；纯文本可由壳侧 `getOperateText` 统一生成。
- 证据：`DialogWrapper.vue:3446-3487`、`:3818-3874`、`:3880-3890`；选择复制 Drawer `:718-724`；`addFileMenu` `:4615-4625`。

### 2.7 撤回

- `GET dialog/msg/withdraw`，参数 `msg_id`；服务端软删除消息、删未读行、减引用计数、删待办行、给所有人推 `dialog/delete`。**不生成系统消息**。
- 本地：请求前若原文是 text 先写 `saveDialogWithdraw` 占位（5 分钟内可“重新编辑”），成功后 `forgetDialogMsg`；失败且消息仍在则 `forgetDialogWithdraw`。
- 证据：`DialogWrapper.vue:3892-3932`；`WebSocketDialogMsg.php:751-785`；`actions.js:4173-4191`；`store/state.js:171`。

### 2.8 查看 / 下载

- 查看：图片走 `previewImage`；`mp4` 走视频预览；其它文件打开 `/single/file/msg/{id}` 子页；`longtext` 标题为“消息详情”。
- 下载：`GET dialog/msg/download?msg_id=...`（默认 `down=yes` 直接下载，`down=preview` 转预览地址）；服务端要求 `type === 'file'` 且文件鉴权通过，否则 403。
- 证据：`DialogWrapper.vue:4082-4185`；`DialogController.php:1967-2036`（detail）、`:2038-2075`（download）。

### 2.9 标注

- `GET dialog/msg/tag`，参数 `msg_id`；开关语义（`tag` 存标注人 userid）。返回 `{add, update:{id, tag}}`。
- 本地：`saveDialogMsg(update)`；有 `add` 时再保存系统消息并更新会话最后消息。
- 点击消息尾部标注图标会显示“标注人员：(昵称) (ID: userid)”，不存在则“标注人员不存在”。
- 证据：`DialogWrapper.vue:4308-4330`、`:4514-4520`；`DialogView/index.vue:471-482`；`WebSocketDialogMsg.php:376-416`；`DialogController.php:2583-2616`。

### 2.10 收藏

- `users/favorite/toggle`，参数 `type:'message'`、`id`；返回 `{favorited, remark}`。
- 本地：打开菜单时 `checkFavoriteStatus`（`users/favorite/check`），成功后把 `favorited` 写回 `operateItem` 和 `dialogMsgs` 中的同 id 消息。
- 证据：`DialogWrapper.vue:4332-4368`；`UsersController.php:3697-3746`、`:3849-3868`；`actions.js:3362-3446`。

### 2.11 新建任务

- 无聊天接口。网页把文本消息内容规范化（HTML → 保留图片任务清单等）后 `emitter.emit('addTask', {owner:[userId], content})`；`manage.vue` 打开 `TaskAdd` 弹窗并 `setData({content})`；用户确认后 `store.dispatch('taskAdd')` → `POST project/task/add`。
- 原生可行做法：新增 `msg.newTask` 壳请求，由网页触发同一 `emitter` 流程（网页弹窗在共享 WebView 内打开），原生只负责发起与返回结果，不重写任务表单。
- 证据：`DialogWrapper.vue:402-405`、`:3630-3636`；`manage.vue:1741-1757`、`:616/635`；`TaskAdd.vue:565-622`；`actions.js:2857-2878`。

### 2.12 待办

见 §8。

### 2.13 置顶

- `GET dialog/msg/top`，参数 `msg_id`；服务端是**会话级 toggle**：返回 `{add, update:{dialog_id, top_msg_id, top_userid}}`，并推 `updateTopMsg`。
- 本地：`saveDialog` 写会话 `top_msg_id/top_userid`；`saveDialogMsgTop` 标记消息；有 `add` 时保存系统消息并更新最后消息。
- 注意：菜单文案用会话 `dialogData.top_msg_id == operateItem.id` 判断，但 `onTopOperate` 用 `operateItem.top_at` 判断，二者不一致；原生应以会话级 `topMsgId` 为准。
- 顶部置顶条与 `msg__topinfo`：`DialogWrapper.vue:160-183`、`DialogController.php:3704-3720`。
- 证据：`DialogWrapper.vue:410-413`、`:4667-4736`；`DialogController.php:3644-3702`；`actions.js:4089-4120`。

### 2.14 完整对话 / 引用跳转定位

- 统一走 `onPositionId(position_id, msg_id)`：目标已在 `allMsgs` 则直接滚动；否则带 `position_id` 调 `dialog/msg/list` 循环加载（最多 20 次、退避 200ms 递增），命中后 `onToIndex`。回复、标注系统消息、待办系统消息、置顶条、搜索结果都复用它。
- 原生 D3 建议新增 `msg.position({dialogId,msgId})`，返回 `{found, hasMore}`，网页侧复用该函数并保证 `dialog.msgs` 已把目标推给原生。
- 证据：`DialogWrapper.vue:2330-2398`、`:3948-3953`、`:2323-2328`；`DialogController.php:495-520`（`msg__list` 参数说明）。

## 3. 表情回应（emoji）

### 结论

- 菜单表情行来源：`cacheEmojis` 前 3 个 + 固定 9 个（`👌 👍 😂 🎉 ❤️ 🥳️ 🥰 😥 😭`）。实现用 `Object.values(...).some()`，回调恒返回 `undefined`，所以 9 个都会追加，最终最多 12 个，不是“补到 9 个”。
- 点“更多”打开 `choiceEmojiOne()`：全屏 emoji 选择器，数据来自 `window.emojiData`（按 `emoji_order` 排序、按 `category` 分组），选中后回到 `onEmoji(symbol)`。
- 点击已有胶囊 `symbol` 直接切换回应；点击胶囊内的用户区打开回应名单。
- 数据结构：`msg.emoji = [{symbol, userids:[userid,...]}]`。服务端 `emojiMsg` 做 toggle：同一 symbol 已含当前用户则移除，否则加到数组最前；无该 symbol 时插入新项。返回 `{id, emoji}` 并向会话推 `update`。
- 回应名单只有 `userids`；`DialogRespond` 用 `UserAvatar` 渲染头像与昵称，并把“自己”排在最前。

### 证据

- 菜单表情：`DialogWrapper.vue:419-433`、`:1382-1390`。
- 更多：`:3649`、`ChatInput/one.js:31-78`；emoji 组件数据源 `ChatInput/emoji.vue:157-166`。
- 胶囊渲染：`DialogView/index.vue:53-71`；名单排序 `:698-702`；点击名单 `:4271-4273`。
- 回应详情：`DialogRespond.vue:1-34`。
- 壳侧已下发分组：`sharedWebViewDialog.js:1182-1191`（返回 `{categories:[{key,list}]}`，但没有“最近”）。
- 服务端：`WebSocketDialogMsg.php:307-351`；校验与入口 `DialogController.php:2534-2581`。
- 原生现状：`MessageBubble.tsx:283-291` 只渲染 `symbol + count`，`NativeMsg.emoji` 只有 `{symbol,count,mine}`（`types.ts:76`），没有 userids、不可点击。

## 4. 多选与拖动多选

### 结论

- 菜单“多选”把 `multiSelectMode = true`、`selectedMsgIds = [当前消息]`；顶部出现多选栏：`已选(n)条`、达到 100 时显示“(最多(n)条)”、转发、取消。
- 每条可选消息左侧显示勾选圆点；点击勾选切换；超过 100 弹“最多选择(100)条消息”。
- “拖动多选”：多选模式下再次长按任意消息会直接切换其选中态（`handleLongpress` 在 `multiSelectMode` 下走 `onMultiSelectToggle` 并 return），因此手指划过时逐条 longpress 即可连续勾选。
- 可选类型与转发一致：排除系统消息、接龙、投票、模板。
- 原生没有对应实现；需要在 MessageList 中加入选中集合、勾选 UI、长按/拖动切换，并把 `msgIds` 交给转发流程。

### 证据

- 多选栏：`DialogWrapper.vue:241-251`；菜单入口 `:376-379`。
- 选中切换：`:3271-3280`；上限提示 `:3277`。
- 长按多选：`:3435-3440`。
- 勾选 UI 与可选判断：`DialogItem.vue:46-49`、`:164-166`。
- 转发提交：`:3282-3285`；`Forwarder` 多选模式 `Forwarder/index.vue:8-17`。

## 5. 转发与合并转发

### 5.1 目标选择器（界面的数据来源）

`UserSelect`（`show-dialog`）三页签：

| 页签 | 数据来源 | 过滤/排序 | 目标编码 | 代码 |
| --- | --- | --- | --- | --- |
| 最近 | `store.cacheDialogs` | 过滤 AI、非群（若 onlyGroup）、已删、bot；置顶 → 待办数 → 最后消息时间排序 | 群/会话 `d:<dialogId>`；单聊对方 `dialog_user.userid` | `UserSelect.vue:634-668` |
| 通讯录 | `users/search` | 参数 `keys:{key, project_id, no_project_id, dialog_id, bot, disable}`、`with_department:1`，分页 100 | userid | `UserSelect.vue:670-753` |
| 项目成员 | `project/lists` | `type:'team'`、`keys:{name}`、`getuserid:'yes'` | 整组 `userid_list` | `UserSelect.vue:756-808` |

- 页签只在 `isWhole` 时显示；传入 `dialogId` 时 `isWhole=false`，只显示通讯录，并把 `dialog_id` 传给 `users/search`（待办“指定成员”就是这种用法）。
- 证据：`UserSelect.vue:96-102`、`:394-403`、`:447-449`。

### 5.2 提交参数与接口

单条消息：

```
GET dialog/msg/forward
  msg_id, dialogids[], userids[], show_source(0|1), leave_message
```

多选逐条：

```
GET dialog/msg/forward
  msg_ids[] (≤100), dialogids[], userids[], show_source, leave_message
```

多选合并：

```
GET dialog/msg/mergeforward
  msg_ids[] (≤100), dialogids[], userids[], show_source, leave_message
```

- `show_source`：1=显示原发送者信息，0=不显示。网页确认框默认 `sender=true`（显示），勾选“不显示原发送者信息”后 `sender=false` → `show_source=0`。注意变量名与文案语义相反，原生不要照抄命名。
- `leave_message`：转发留言；逐条/合并都只在每个目标会话发一条留言，批量逐条时只在第一条消息后发。
- 返回 `{msgs:[...]}`；本地 `saveDialogMsg(msgs)` + `updateDialogLastMsg(msgs)`，多选后退出多选。
- 目标最多 50（`Forwarder` 默认 `userMaxSelect=50`，`DialogWrapper.vue:527`），消息最多 100。
- 服务端错误：`请选择对话或成员`、`最多转发100条消息`、`消息不存在或已被删除`、`此类型消息不支持转发`、`只能合并转发同一对话的消息`、`所选消息均不支持转发`。
- 证据：前端 `DialogWrapper.vue:3241-3269`；`Forwarder/index.vue:108-168`；`Forwarder/confirm.vue:261-300`；后端 `DialogController.php:2376-2443`、`:2445-2480`；模型 `WebSocketDialogMsg.php:575-701`。

### 5.3 合并转发的消息结构与渲染

服务端创建 `type='merge-forward'` 消息，`msg` 结构：

```json
{
  "sender_names": ["昵称1","昵称2"],
  "sender_total": 3,
  "msg_ids": [1,2,3],
  "preview": [{"userid":1,"type":"text","msg":{"text":"..."}}],
  "count": 3,
  "forward_data": {"show":1,"leave":0}
}
```

- `preview` 只取前 4 条，`buildPreviewMsg` 按类型精简：text→`{text}`、file→`{name,ext}`、location→`{title}`、其它→`{}`。
- 网页渲染：标题 `getMergeForwardTitle`（`聊天记录` / “某人的聊天记录” / “A和B的聊天记录” / “A和B等人的聊天记录”）、前 4 条预览（头像 + `getMsgSimpleDesc`）、底部“共(n)条消息”；点击打开详情 Drawer。
- 详情：`GET dialog/msg/mergedetail {msg_id}` → `{msgs:[{id,userid,type,msg,created_at}]}`（`withTrashed`，被撤回的原消息仍可展示）。
- 证据：`DialogView/index.vue:45`；`DialogView/merge-forward.vue:1-19`、`:33-47`；`DialogWrapper.vue:698-716`、`:4275-4293`；`functions/web.js:463-475`；`DialogController.php:2482-2532`；`WebSocketDialogMsg.php:634-721`。

### 5.4 AI 新会话

- 当转发目标包含 AI 机器人且勾选“AI开启新会话”时，确认框先调 `dialog/session/create` 建新会话，再执行转发。
- 证据：`Forwarder/confirm.vue:102-108`、`:302-335`。

### 5.5 原生缺口

- 没有 `type='merge-forward'` 的 body，当前落到 `summary`（`sharedWebViewDialog.js:405-407` → `getMsgSimpleDesc`）。
- 没有转发目标选择器、没有 `msgIds` 选择态。
- 建议壳请求见 §12；合并转发 body 见 §11。

## 6. 翻译

### 结论

- 语言列表来自前端 `languageList`（固定字典），菜单“重新翻译 / 隐藏翻译”追加在后。
- 接口 `GET dialog/msg/translation`：`msg_id`、`language`、`force`；返回 `{msg_id,language,content}`。`force=1` 会删除旧行并重新 AI 翻译。
- 存储：`saveTranslation` 写入 `cacheTranslations`（state 空数组，持久化键形如 `msg-<id>`），按 `language` 区分；显示时只取当前 `cacheTranslationLanguage` 的那条。
- 展示：正文下方分隔线 + 翻译语言标签 + 翻译内容（md 走 Markdown 渲染，其它走格式化文本）。
- 缺口：`msgSignature` 不包含翻译，`dialog.msgs` 不会因翻译变化重推；原生需要单独事件或把翻译放进消息字段（见 §11/§12）。

### 证据

- 请求与前端状态：`DialogWrapper.vue:3760-3816`；`actions.js:4609-4641`；`store/state.js:296-297`。
- 显示：`DialogView/text.vue:17-24`、`:38-50`。
- 服务端：`DialogController.php:2173-2244`；模型 `WebSocketDialogMsgTranslate`（`whereMsgId` / `whereLanguage`）。

## 7. 已读名单

### 结论

- 仅群聊、自己的消息显示已读状态（网页 `dialogType === 'group'`；原生 `meta.showRead = self && 非系统 && 已入库`）。单聊显示单勾/双勾。
- 群聊点击圆环：`GET dialog/msg/readlist {msg_id}`。服务端只允许发送人（`whereUserid($user->userid)`），否则 `不是发送人`。
- 返回 `WebSocketDialogMsgRead` 行（`id/dialog_id/msg_id/userid/mention/silence/email/after/dot/read_at`）。
- 前端 `readList` = `read_at` 非空且 userid ≠ 自己；`unreadList` = `read_at` 为空且 userid ≠ 自己。已读/未读分两栏展示，人数即列表长度。
- 百分比：服务端 `read/send*100`，`read >= send` 或 `send` 为空时 100（`WebSocketDialogMsg.php:151-161`）。

### 证据

- 已读 UI：`DialogView/index.vue:172-210`；列表计算 `:349-355`；请求 `:580-604`。
- 后端：`DialogController.php:1935-1965`；模型 `WebSocketDialogMsgRead.php:15-20`。
- 原生：`types.ts:84-88` 只有 `percentage/showRead`，无名单。

## 8. 待办

### 结论

- 数据模型：消息上的 `todo` 字段是“设待办的人”userid（0=无待办）；每个被设待办的人对应一行 `WebSocketDialogMsgTodo`（`id/dialog_id/msg_id/userid/done_at/remind_at/reminded_at`，另 append `msg_data`）。
- 设置/取消：`POST dialog/msg/todo`，参数 `msg_id`、`type:'all'|'user'`、`userids[]`、可选 `remind_at`。
  - `all` = 会话全部成员；`user` + 空数组 = 清空所有人的待办。
  - 服务端返回 `{add:[系统消息...], update:{id,todo,todo_done,dialog_id}}`，并推 `update`。
  - 系统开关 `todo_set_permission === 'close'` 时，设置/取消他人待办需群主、项目/任务负责人或系统管理员，否则报 `仅群主、项目/任务负责人或系统管理员可设置或取消他人待办`。
- 待办成员选择（网页弹窗）：
  - “所有成员”直接 `type='all'`；
  - “指定成员”是 `UserSelect`（`dialog-id`，只显示通讯录并按会话过滤）；
  - “快捷选择”`quick_list` 预置：自己、单聊对方、当前文本消息里 @ 的人。
- 提醒时间：`POST dialog/msg/todoremind`，参数 `msg_id`、`userids[]`、`remind_at`（空=取消）；返回 `{id,todo,todo_done,dialog_id}` 与 `设置成功/取消成功`，并推 `update`。预设：不提醒 / 1 小时后 / 今晚 20:00 / 明早 9:00 / 自定义；前端按当前时区算出 `YYYY-MM-DD HH:mm:ss`。
- 待办清单：`GET dialog/msg/todolist {msg_id}` → 待办行数组；前端按 `done_at` 拆“完成/待办”，按 `remind_at` 显示提醒时间。
- 完成：`GET dialog/msg/done {id}`，其中 `id` 是**待办行的 id**；只能完成自己的行。返回 `{add, update}`（系统消息 `done` 可能复用上一条同 msg 的 todo done 消息），并推 `update`。
- 底部输入区的“设置待办”入口：`DialogWrapper.vue:266-273`；消息尾部待办图标打开 Popover：`DialogView/index.vue:84-157`。
- 本地更新：`tagOrTodoSuccess`：`saveDialogMsg(update)`；有 `add` 时保存系统消息并 `updateDialogLastMsg`。完成/提醒还各自刷新。
- 证据：`DialogWrapper.vue:4388-4520`、`:533-590`；`DialogView/index.vue:485-567`；`DialogController.php:2618-2828`；`WebSocketDialogMsg.php:418-519`；`WebSocketDialog.php:730-760`。

## 9. 新建任务

见 §2.11。补充：

- 网页会把消息 HTML 转成任务描述：`formatMsgBasic`，图片去掉缩略图后缀，勾选列表换成 `tox-checklist` 类，`ol` 换成 `ul.tox-checklist`。
- `TaskAdd` 中 `name` 必填（提示“任务描述不能为空”），其余字段由用户填写；`owner` 预置为当前用户。
- 原生推荐：`msg.newTask` 壳请求 → 网页触发 `emitter.emit('addTask')` → 网页弹窗完成创建；返回 `{opened:true}` 即可。若要求全原生，则需要复刻 TaskAdd 的大量字段（项目、负责人、时间、模板等），不建议在 D3 做。

## 10. 撤回、删除、复制、下载、引用跳转（汇总）

| 能力 | 网页现状 | 原生建议 |
| --- | --- | --- |
| 撤回 | `dialog/msg/withdraw`，仅自己；本地 5 分钟“重新编辑”占位 | `msg.withdraw`；成功后原生移除消息；占位由网页 `dialogWithdraws` 同步（或原生本地保留 5 分钟） |
| 删除 | 无服务端接口；只有失败临时消息“取消发送”/`dialog.discard` | 不新增；仅在 `msg.error/sending` 时提供“删除” |
| 复制 | 动态项：文本/链接/图片/选择复制 | 按 body 提供“复制文本/链接/图片”；文本可选 `msg.copyText` 返回纯文本 |
| 下载 | `dialog/msg/download?msg_id=`，服务端鉴权 | 原生用鉴权 URL 交给系统下载/保存；图片/视频走 D2 保存/分享 |
| 引用/定位 | `onPositionId` + `msg__list?position_id` | `msg.position` 返回 `{found,hasMore}`，配合 `dialog.msgs` |
| 引用回复 | `dialog.quote`，群聊自动 @ | D1 已实现；右滑手势直接复用 |
| 双击回应 | 网页无 | 原生手势 → `msg.emoji`（默认 `👍` 或用户最近表情） |

## 11. 原生契约现状与缺口

### 现状

- `NativeMsg`：`id/dialogId/userid/type/createdAt/self/sender/reply/body/emoji/meta/sending/error`（`types.ts:60-94`）。
- `emoji: {symbol,count,mine}[]`（`:76`）：已丢 `userids`。
- `meta`（`:77-93`）：`replyNum/tag/todo/modified/percentage/showRead/dot/editable/replyable`。
- `NativeDialog`（`:214-235`）：没有置顶、待办数、我的角色等字段。
- `DialogLabels`（`:237-291`）、`DialogRequests`（`:309-389`）、`DialogEvents`（`:392-401`）均为 D1/D2 口径。
- 原生菜单只有 `reply/edit/copy/toText/saveMedia/shareMedia/shareFile`（`MsgActionSheet.tsx:8`、`:30-50`）；`DialogScreen.tsx:149-210` 处理这些动作。

### 缺口清单

| 需要的能力 | 现状 | 建议补充 |
| --- | --- | --- |
| 回应名单 | 只有 count/mine | `emoji` 增加 `userids:number[]`；另加 `emojiUsers` 请求解析昵称/头像 |
| 收藏态 | 无 | `meta.favorited`（或 `msg.menuState` 返回） |
| 置顶态 | `NativeDialog` 无 | `NativeDialog.topMsgId/topUserId`；菜单用会话级判断 |
| 撤回/编辑时限 | 无 | `meta.withdrawable/editable` 由网页按 `created_at + msg_rev_limit/msg_edit_limit` 计算；或 `msg.menuState.limits` |
| 可转发/可选/可翻译/可转写/可建任务 | 只由 `type` 在原生推断 | `meta.forwardable/selectable/translatable/voice2textable/newTaskable` |
| 标注归属 | `meta.tag` 只有 boolean | 可选 `meta.tagUserid`（点标注图标显示“标注人员”） |
| 合并转发 | 落到 `summary` | `body: {kind:'mergeForward', title, preview, count, msgIds}` |
| 翻译 | 无 | `NativeMsg.translation?: {language,content}` 或 `msg.translation` 事件 |
| 已读名单 | 只有百分比 | `msg.readList` 请求返回已读/未读 userid 列表 |
| 待办成员/完成/提醒 | `meta.todo` 只有 0/1/2 | `msg.todoList` 返回行数据；`meta.todo` 保留做角标 |
| 多选 | 无 | 原生本地状态即可；可选 `meta.selectable` |
| 菜单权限 | 原生自行推断，容易与网页漂移 | `msg.menuState`（推荐）集中返回所有布尔位与时限 |

## 12. 建议的 D3 壳请求清单

> 命名与 `shared-webview-dialog.md` §3.4 对齐；所有请求仍由网页 store/`$A` 执行，成功后网页负责更新 store 与 `dialog.msgs` / `dialog.info`。`call` 返回结构统一为 `{ret,msg,data}`。

### 12.1 菜单与状态

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.menuState` | `{dialogId,msgId}` | `{permissions:{reply,edit,withdraw,forward,multiSelect,translate,voice2text,view,download,tag,favorite,newTask,todo,top,position}, favorited, tag, top:{msgId,userId}, limits:{revMinutes,editMinutes,canWithdraw,canEdit}, todo:{isTodo,todoDone,canSetOthers}}` | 打开菜单前调用，替代原生推断；网页内部复用 `actionPermission` |
| `msg.plainText` | `{dialogId,msgId}` | `{text}` | 复制文本/选择复制用，内部走 `getOperateText` |

### 12.2 表情

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.emoji` | `{dialogId,msgId,symbol}` | `{id,emoji:[{symbol,userids,count,mine}]}` | toggle；成功后 `saveDialogMsg` 并经 `dialog.msgs` 回推 |
| `msg.emojiUsers` | `{dialogId,msgId,symbol}` | `{symbol,users:[{userid,name,avatar}]}` | 回应名单；网页用 `cacheUserBasic`/`users/basic` 解析 |
| `msg.emojiPicker` | `{dialogId,msgId}` | `{recent:string[],categories:[{key,list}]}` | 可直接扩展现有 `dialog.emojis`，加 `recent` 即可 |

### 12.3 转发与合并转发

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.forwardRecent` | `{dialogId}` | `{list:[{name,avatar,type,userid,dialogId}]}` | 同 `UserSelect.searchRecent`，`userid` 用 `d:<id>` 编码 |
| `msg.forwardSearch` | `{scope:'contact'|'project',key,page}` | `{list,page,lastPage}` | contact=`users/search`（带当前 dialog_id），project=`project/lists` |
| `msg.forward` | `{dialogId,msgIds?,msgId?,dialogIds[],userIds[],mode:'one-by-one'|'merge',showSource,leaveMessage}` | `{msgs}` | `mode=merge` 走 `mergeforward`，否则 `forward`；成功后网页 `saveDialogMsg` |
| `msg.mergeDetail` | `{dialogId,msgId}` | `{msgs:[{id,userid,type,msg,createdAt}]}` | 合并转发详情 |

### 12.4 翻译

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.translate` | `{dialogId,msgId,language,force?}` | `{msgId,language,content}` | 网页同时 `saveTranslation`；原生本地缓存 |
| `msg.translationMenu` | `{dialogId}` | `{languages:[{value,label}],current}` | 也可把 `translationLanguages` 放进 snapshot |

### 12.5 标注 / 收藏 / 置顶

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.tag` | `{dialogId,msgId}` | `{id,tag}` | toggle |
| `msg.favorite` | `{dialogId,msgId}` | `{favorited,remark}` | toggle |
| `msg.top` | `{dialogId,msgId}` | `{dialogId,topMsgId,topUserId,add}` | toggle；网页更新 `dialog.info` |

### 12.6 待办

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.todo` | `{dialogId,msgId,type:'all'|'user',userIds[],remindAt?}` | `{add,update:{id,todo,todoDone,dialogId}}` | 设置/取消 |
| `msg.todoMembers` | `{dialogId,msgId}` | `{quickList:[userid],dialogMembers:[{userid,name,avatar}]}` | 网页按自己/单聊对方/@ 生成 quickList |
| `msg.todoList` | `{dialogId,msgId}` | `{list:[{id,userid,doneAt,remindAt,remindedAt}],doneUserIds}` | 清单 Popover |
| `msg.todoDone` | `{dialogId,msgId,todoId}` | `{add,update}` | 完成自己的待办行 |
| `msg.todoRemind` | `{dialogId,msgId,userIds[],remindAt}` | `{id,todo,todoDone,dialogId,msg}` | 设置/取消提醒 |

### 12.7 已读 / 定位 / 撤回 / 新任务

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `msg.readList` | `{dialogId,msgId}` | `{percentage,read:[{userid,readAt}],unread:[{userid}]}` | 仅发送人；网页拆分后返回 |
| `msg.position` | `{dialogId,msgId}` | `{found,hasMore}` | 复用 `onPositionId`，保证目标已进 `dialog.msgs` |
| `msg.withdraw` | `{dialogId,msgId}` | `{ok:true}` | 网页写占位、`forgetDialogMsg` |
| `msg.newTask` | `{dialogId,msgId}` | `{opened:true}` | 触发网页 `emitter.emit('addTask')` |

### 12.8 复用现有壳请求

- `dialog.voice2text`（转文字）、`dialog.quote`（回复/编辑）、`dialog.discard`（删除临时消息）、`dialog.fileInfo` / `dialog.gallery`（文件/图片）、`dialog.emojis`（emoji 全量）、`dialog.labels`。

### 12.9 建议新增事件

| 事件 | 时机 | 载荷 |
| --- | --- | --- |
| `msg.translation` | 翻译写入 / 删除 | `{dialogId,msgId,language,content}` |
| `msg.receipt` | 已读百分比变化 | `{dialogId,msgId,percentage}` |
| `dialog.info` 扩展 | 置顶/待办数变化 | 在现有 `NativeDialog` 中增加 `topMsgId/topUserId/todoNum` |

> 现有 `dialog.msgs` 的签名已覆盖 `emoji/tag/todo/todo_done`，这三类无需新事件；但**不覆盖** `favorited/translation/top`。

## 13. 需要新增的 labels（中文原文与登记状态）

> 状态：`WEB` = `language/original-web.txt` 已有；`API` = 仅 `language/original-api.txt` 有；`MISS` = 两边都没有，需要新增。
> 直接复用的 D1/D2 labels（回复、编辑、复制、取消、确定等）不重复列。

### 13.1 菜单

| 原文 | 状态 |
| --- | --- |
| 取消发送 | WEB |
| 你确定要取消发送吗？ | WEB |
| 回复 | WEB |
| 编辑 | WEB |
| 转文字 | WEB |
| 翻译 | WEB |
| 重新翻译 | WEB |
| 隐藏翻译 | WEB |
| 复制 | WEB |
| 复制图片 | WEB |
| 下载图片 | WEB |
| 复制链接 | WEB |
| 复制文本 | WEB |
| 选择复制 | WEB |
| 转发 | WEB |
| 多选 | WEB |
| 撤回 | WEB |
| 确定撤回此信息吗？ | WEB |
| 查看 | WEB |
| 下载 | WEB |
| 标注 | WEB |
| 取消标注 | WEB |
| 收藏 | WEB |
| 取消收藏 | WEB |
| 新任务 | WEB |
| 设待办 | WEB |
| 取消待办 | WEB |
| 置顶 | WEB |
| 取消置顶 | WEB |
| 完整对话 | WEB |
| 表情 | WEB |
| 更多 | WEB |

### 13.2 多选 / 转发

| 原文 | 状态 |
| --- | --- |
| 已选(*)条 | WEB |
| (最多(*)条) | WEB |
| 最多选择(*)条消息 | WEB |
| 确认转发 | WEB |
| 逐条转发 | WEB |
| 合并转发 | WEB |
| 聊天记录 | WEB |
| 共(*)条消息 | WEB |
| 留言 | WEB |
| 不显示原发送者信息 | WEB |
| AI开启新会话 | WEB |
| 转发成功 | WEB |
| (*)的聊天记录 | WEB |
| (*)和(*)的聊天记录 | WEB |
| (*)和(*)等人的聊天记录 | WEB |
| 请选择对话或成员 | API |
| 最多转发(*)条消息 | API |
| 最多转发100条消息 | MISS（后端硬编码 `DialogController.php:2394/2462`，未登记） |
| 只能合并转发同一对话的消息 | API |
| 所选消息均不支持转发 | API |
| 此类型消息不支持转发 | API |

### 13.3 待办

| 原文 | 状态 |
| --- | --- |
| 设置待办 | WEB |
| 当前会话 | WEB |
| 所有成员 | WEB |
| 指定成员 | WEB |
| 选择指定成员 | WEB |
| 选择成员 | WEB |
| 自己 | WEB |
| 提醒时间 | WEB |
| 不提醒 | WEB |
| 1 小时后 | WEB |
| 今晚 20:00 | WEB |
| 明早 9:00 | WEB |
| 自定义 | WEB |
| 请选择提醒时间 | WEB |
| 添加 | WEB |
| 完成 | WEB |
| 待办 | WEB |
| 暂无待办 | WEB |
| 暂无完成 | WEB |
| 取消提醒 | WEB |
| 确定取消该成员的提醒时间吗？ | WEB |
| 你确定取消待办吗？ | WEB |
| 设置成功 | WEB |
| 取消成功 | WEB |
| [todo_target].给 | WEB（上下文键） |
| 待办已完成 | API |
| 此消息不支持设待办 | API |
| 仅群主、项目/任务负责人或系统管理员可设置或取消他人待办 | API |

### 13.4 已读 / 标注 / 收藏 / 置顶

| 原文 | 状态 |
| --- | --- |
| 已读 | WEB |
| 未读 | WEB |
| 已读名单 | MISS |
| 全部已读 | MISS |
| 标注成功 | API |
| 标注人员：(*) (ID: (*)) | WEB |
| 标注人员不存在 | WEB |
| 收藏成功 | API |
| 取消收藏成功 | WEB |
| 置顶成功 | API |
| 置顶人员 | WEB |
| 你确定取消置顶吗？ | WEB |
| 标注了 | WEB |
| 置顶了 | WEB |

### 13.5 表情与手势（原生新增）

| 原文 | 状态 |
| --- | --- |
| 回应详情 | WEB |
| +(*)位 | WEB |
| 回应 | MISS |
| 回应表情 | MISS |
| 选择回应表情 | MISS |
| 双击 | MISS |
| 长按 | MISS |

### 13.6 提示与错误

| 原文 | 状态 |
| --- | --- |
| 消息已撤回 | WEB |
| 你撤回了一条消息 | WEB |
| 重新编辑 | WEB |
| 重新发送 | WEB |
| 删除 | WEB |
| 复制成功 | WEB |
| 下载文件 | WEB |
| 立即下载 | WEB |
| 消息详情 | WEB |
| 发送失败 | WEB |
| 权限不足 | WEB |
| 操作失败 | WEB |
| 加载失败 | WEB |
| 正在处理，请稍后再试... | WEB |
| 消息不存在或已被删除 | API |
| 此消息不支持标注 | API |
| 此消息不支持翻译 | API |
| 消息内容为空 | API |
| 不是发送人 | WEB |
| 参数错误 | API |
| 请选择成员 | WEB |
| 查看失败：参数错误 | MISS |
| 查看失败：请求超时 | MISS |
| 任务描述不能为空 | WEB |

## 14. 附录：接口速查表

| 接口 | 方法 | 参数 | 返回 | 位置 |
| --- | --- | --- | --- | --- |
| `dialog/msg/list` | GET | `dialog_id,msg_id,position_id,prev_id,next_id,msg_type,take` | 消息分页 | `DialogController.php:522` |
| `dialog/msg/one` | GET | `msg_id` | 单条消息 | `:712` |
| `dialog/msg/readlist` | GET | `msg_id` | `WebSocketDialogMsgRead[]` | `:1935` |
| `dialog/msg/detail` | GET | `msg_id,only_update_at` | 消息详情/文件内容 | `:1967` |
| `dialog/msg/download` | GET | `msg_id,down=yes|preview` | 文件流/预览地址 | `:2038` |
| `dialog/msg/withdraw` | GET | `msg_id` | `success` | `:2077` |
| `dialog/msg/voice2text` | GET | `msg_id` | 更新后的消息 | `:2108` |
| `dialog/msg/translation` | GET | `msg_id,language,force` | `{msg_id,language,content}` | `:2173` |
| `dialog/msg/forward` | GET | `msg_id`/`msg_ids[],dialogids[],userids[],show_source,leave_message` | `{msgs}` | `:2376` |
| `dialog/msg/mergeforward` | GET | `msg_ids[],dialogids[],userids[],show_source,leave_message` | `{msgs}` | `:2445` |
| `dialog/msg/mergedetail` | GET | `msg_id` | `{msgs}` | `:2482` |
| `dialog/msg/emoji` | GET | `msg_id,symbol` | `{id,emoji}` | `:2534` |
| `dialog/msg/tag` | GET | `msg_id` | `{add,update}` | `:2583` |
| `dialog/msg/todo` | POST | `msg_id,type,userids[],remind_at` | `{add,update}` | `:2618` |
| `dialog/msg/todolist` | GET | `msg_id` | 待办行数组 | `:2656` |
| `dialog/msg/todoremind` | POST | `msg_id,userids[],remind_at` | `{id,todo,todo_done,dialog_id}` | `:2688` |
| `dialog/msg/done` | GET | `id`（待办行 id） | `{add,update}` | `:2744` |
| `dialog/msg/top` | GET | `msg_id` | `{add,update:{dialog_id,top_msg_id,top_userid}}` | `:3644` |
| `dialog/msg/topinfo` | GET | `dialog_id` | 置顶消息 | `:3704` |
| `users/favorite/toggle` | POST | `type=message,id` | `{favorited,remark}` | `UsersController.php:3697` |
| `users/favorite/check` | GET | `type=message,id` | `{favorited}` | `:3849` |
| `users/search` | GET | `keys{key,project_id,no_project_id,dialog_id,bot,disable},page,pagesize,with_department` | 用户分页 | `UserSelect.vue:698-712` |
| `project/lists` | GET | `type=team,keys{name},getuserid=yes,getstatistics=no` | 项目/成员 | `UserSelect.vue:776-786` |
| `project/task/add` | POST | 任务字段 | 新任务 | `actions.js:2857-2878` |
| `dialog/session/create` | POST | AI 会话参数 | 新会话 | `Forwarder/confirm.vue:302-335` |

### 统一返回约定

- 所有接口返回 `{ret:1, msg:'...', data:{...}}` 或 `{ret:0, msg:'错误'}`；前端 `store.dispatch('call')` 在 `ret=1` 时 resolve `{data,msg}`，否则 reject `{msg}`。
- 本地状态是唯一数据源：网页操作成功后必须继续走 `saveDialogMsg` / `saveDialogWithdraw` / `saveDialog` / `saveTranslation` 等 action，这样 `dialog.msgs` 与 `dialog.info` 才会把变化推给原生。
