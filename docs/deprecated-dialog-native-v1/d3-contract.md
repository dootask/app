# D3 契约：消息操作

> 权威类型：`resources/app/src/features/dialog/types.ts`（本文件只解释，不重复定义）。
> 总规格：`resources/app/docs/shared-webview-dialog.md`（D3 行、风险 #12）；现状调研：`resources/app/docs/d3-grounding.md`。
> 原则：**网页算状态与文案，原生只渲染**；所有 id 为字符串；D3 不新增“删除消息”接口；D0–D2 已有字段与请求保持不变。

---

## 1. 范围与不变量

- 覆盖：长按上下文菜单全部项与权限位、表情回应与名单、多选（含拖动多选）、转发 / 合并转发与详情、翻译、标注 / 收藏 / 置顶、撤回、已读名单、待办（成员 / 列表 / 完成 / 提醒）、定位、新建任务。
- 系统消息（`notice/tag/top/todo/withdraw`）没有长按菜单，也不进入多选。
- 发送中的临时消息只有“取消发送 / 删除”，复用 D2 的 `dialog.discard`，不新增服务端删除。
- 菜单打开**不做权限往返**：静态权限位随 `NativeMsg.meta` 下发；唯一异步项是收藏态（`msg.favoriteState`），菜单先显示再回填。
- 写操作统一由网页执行（store / `$A` / WebSocket），成功后网页更新 store，再经 `dialog.msgs` / `dialog.info` / `msg.favorite` 回推；原生不直接调后端聊天接口。
- 文案一律由网页 `$L` 翻译后下发（`DialogLabels`），原生禁止拼接翻译；模板里的 `(*)` 由原生 `replace` 替换。

---

## 2. 数据契约增量

### 2.1 `NativeMsg.meta`（D3 权限位）

| 字段 | 含义 | 网页计算依据 |
| --- | --- | --- |
| `forwardable` | 可转发 | `actionPermission(item,'forward')`：排除 `tag/top/todo/notice/word-chain/vote/template`（`DialogWrapper.vue:4564-4570`） |
| `selectable` | 可多选 | 同 `forwardable`，并排除 `withdraw` 与未落库消息（`DialogItem.vue:164-166`） |
| `translatable` | 可翻译 | `['text','record'].includes(type) && msg.text`（`DialogWrapper.vue:4583-4584`） |
| `voice2textable` | 可转文字 | `type === 'record' && !msg.text`（`DialogWrapper.vue:4575-4581`） |
| `newTaskable` | 可新建任务 | `type === 'text'`（`DialogWrapper.vue:4572-4573`） |
| `viewable` / `downloadable` | 可查看 / 下载 | `type === 'file'`（`DialogWrapper.vue:384-393`） |
| `taggable` / `favoritable` / `topable` / `todoable` | 可标注 / 收藏 / 置顶 / 设待办 | 所有非系统消息；服务端仍可能拒绝 `tag/todo/notice` 与待办权限，原生按错误提示处理 |
| `withdrawable` | 可撤回 | 本人消息且未超时限（见 2.2） |
| `withdrawUntil` / `editUntil` | 撤回 / 编辑截止时间（epoch ms） | `0` = 不限（未配置或 bot / 自聊豁免）；`-1` = 不可；`> 0` 与 `Date.now()` 比较 |
| `favorited` | 收藏态缓存 | 初值来自菜单异步 `msg.favoriteState`，之后由 `msg.favorite` 事件维护 |
| `tagUserid` | 标注人 userid | 点标注图标显示“标注人员：昵称 (ID: userid)” |

> `editable` 保留原语义（本人 text，含 md），`replyable` 继续控制回复菜单；`editUntil` 是 D3 新增的时间口径，两者都要满足。

### 2.2 撤回 / 编辑时限算法（网页侧）

服务端在 `Setting::validateMsgLimit` 用 `msg_rev_limit` / `msg_edit_limit`（分钟）与 `created_at` 比较；bot 用户与“自己和自己”的会话跳过校验（`Setting.php:560-584`、`DialogController.php:1050-1054`、`:2082-2089`）。前端配置来自 `system/setting`（`SystemController.php:88-89`；`store/actions.js:436-462`）。

```js
// 网页没有 dialog.isSelfDialog 字段，自聊按单聊且对方就是自己判断
const exempt = me.bot || (dialog.type === 'user' && dialog.dialog_user?.userid == me.userid);
const minutes = Number(state.systemConfig[key] || 0);   // key: msg_rev_limit / msg_edit_limit
const until = (allowed) => {
    if (!allowed) return -1;
    if (!minutes || exempt) return 0;
    return parseCreatedAt(msg.created_at).getTime() + minutes * 60000;
};
meta.withdrawUntil = until(item.userid == me);
meta.editUntil = until(item.userid == me && item.type === 'text');
meta.withdrawable = item.userid == me && (meta.withdrawUntil === 0 || meta.withdrawUntil > Date.now());
```

- 页面停留期间菜单每次打开时本地重新比较 `Date.now()`，不需要网页刷新。
- 服务端仍会二次校验；超时错误文案原样展示（`已超过…，此消息不可撤回/修改`）。
- 实现备注（d3-web）：`dialog.isSelfDialog` 在网页侧不存在，自聊判定取 `dialog.type === 'user' && dialog.dialog_user?.userid == state.userId`，与服务端“自己和自己”的会话判定一致。

### 2.3 `NativeDialog` 会话级置顶

置顶是**会话级 toggle**，不是消息字段（`DialogController.php:3644-3702`；`DialogWrapper.vue:4667-4736`）：

- `topMsgId`：当前置顶消息 id，`''` 未置顶；
- `topUserId`：置顶人；
- `topSummary`：置顶消息单行摘要，供 D4 顶部置顶条直接显示。

菜单文案以 `NativeDialog.topMsgId === msg.id` 判断“取消置顶 / 置顶”；不要使用消息上的 `top_at`（网页自身两处判断不一致，已由 grounding §2.13 指出）。

### 2.4 表情回应

```ts
NativeEmoji = { symbol: string; count: number; mine: boolean; userids: number[] };
```

- 服务端 `msg.emoji` 原样是 `[{symbol, userids:[userid...]}]`；网页补 `count` / `mine`。
- 名单不内联昵称头像：原生点胶囊后调用 `msg.emojiUsers`。
- 菜单顶部表情行：最近 3 个 + 固定 9 个（`👌 👍 😂 🎉 ❤️ 🥳️ 🥰 😥 😭`，网页实现会全部追加，最多 12 个；`DialogWrapper.vue:1382-1390`），由 `msg.emojiQuick` 下发；“更多”复用 `dialog.emojis`。

### 2.5 翻译

```ts
NativeMsg.translation?: { language: string; label: string; content: RichDoc };
```

- 网页翻译成功（`dialog/msg/translation`）后写 `cacheTranslations`，并把该消息的 `translation` 并入 **`msgSignature`**，经 `dialog.msgs` upsert 重推；删除 / 隐藏翻译后同样重推（`DialogView/text.vue:45-50`、`store/state.js:296-297`、`store/actions.js:4609-4641`）。
- 原生只读 `msg.translation`，不单独缓存译文；`language` 用于“重新翻译 / 隐藏翻译”的判断，`label` 是网页 `languageName` 的翻译结果。
- 目标语言列表由 `msg.translationLanguages` 下发（固定字典 + 当前 `cacheTranslationLanguage`）。

### 2.6 合并转发 body

服务端消息 `type='merge-forward'`，`msg` 结构见 `WebSocketDialogMsg.php:634-721`。网页构建：

- `title`：`getMergeForwardTitle`（`chatHistoryOf` / `chatHistoryOfTwo` / `chatHistoryOfMore`；`functions/web.js:463-475`）；
- `preview`：前 4 条，`{userid,name,type,text}`，`text` 为 `getMsgSimpleDesc` 单行摘要；
- `count` 与 `countText`：`$L('共(*)条消息', count)`；
- `msgIds`：原始消息 id 列表，供 `msg.mergeDetail` 使用。

原生 `MergeForwardBody` 只渲染，不发请求。

### 2.7 已读名单

- `meta.percentage` 保留（0–100，单聊 100 显示双勾，群聊圆环；风险 #12 要求群聊未读环与“发送中”视觉区分，由 d3-core 在气泡样式上解决）。
- `msg.readList` 仅发送人可查：服务端返回行的 `read_at` 为空 / 非空，网页排除自己后拆成 `read` / `unread`（`DialogView/index.vue:349-355`、`:580-604`；`DialogController.php:1935-1965`）。

### 2.8 D3 labels

`DialogLabels` 已追加 grounding §13 的全部字段（中文原文写在 `types.ts` 字段注释里）。d3-web 只负责在 `labels()` 里用 `$L` 填值并登记语言文件；原生不新增中文字面量。

---

## 3. 壳请求与事件

### 3.1 读请求（`DialogRequests`）

| 方法 | 参数 | 返回 | 网页实现锚点 |
| --- | --- | --- | --- |
| `msg.favoriteState` | `{dialogId,msgId}` | `{favorited}` | `users/favorite/check`；`DialogWrapper.vue:4332-4368` |
| `msg.emojiQuick` | `{dialogId}` | `{recent,common}` | `cacheEmojis` 前 3 + 固定 9（`:1382-1390`） |
| `msg.emojiUsers` | `{dialogId,msgId,symbol}` | `{symbol,users}` | 用 `cacheUserBasic` / `users/basic` 解析 userids，自己排最前 |
| `msg.readList` | `{dialogId,msgId}` | `{percentage,read,unread}` | `dialog/msg/readlist`；仅发送人 |
| `msg.position` | `{dialogId,msgId}` | `{found,hasMore}` | 复用 `onPositionId`（`DialogWrapper.vue:2330-2398`），保证目标已进入 `dialog.msgs` |
| `msg.translationLanguages` | `{dialogId}` | `{languages,current}` | `languageList` + `cacheTranslationLanguage` |
| `msg.forwardRecent` | `{dialogId}` | `{list}` | `UserSelect.searchRecent`（`UserSelect.vue:634-668`） |
| `msg.forwardSearch` | `{dialogId,scope,key,page?}` | `{list,page,lastPage}` | contact=`users/search`（带 dialog_id，分页 100）；project=`project/lists`（`UserSelect.vue:670-808`） |
| `msg.mergeDetail` | `{dialogId,msgId}` | `{msgs}` | `dialog/msg/mergedetail`（`withTrashed`，补齐用户资料） |
| `msg.todoMembers` | `{dialogId,msgId}` | `{quickList,members}` | 自己 / 单聊对方 / 正文 @ 的人 + 会话成员 |
| `msg.todoList` | `{dialogId,msgId}` | `{list}` | `dialog/msg/todolist`（`DialogController.php:2656`） |

### 3.2 写请求

| 方法 | 参数 | 返回 | 后续回推 |
| --- | --- | --- | --- |
| `msg.emoji` | `{dialogId,msgId,symbol}` | `{emoji}` | `saveDialogMsg` → `dialog.msgs` |
| `msg.forward` | `{dialogId,msgIds,dialogIds,userIds,mode,showSource,leaveMessage?,aiNewSession?}` | `{count}` | 目标会话收消息；当前会话不变 |
| `msg.translate` | `{dialogId,msgId,language,force?}` | `true` | 网页写 `translation` → `dialog.msgs` |
| `msg.tag` | `{dialogId,msgId}` | `{tag,tagUserid}` | `dialog.msgs`（可能伴随系统消息） |
| `msg.favorite` | `{dialogId,msgId}` | `{favorited,remark}` | `msg.favorite` 事件（用户级状态，不进消息签名） |
| `msg.top` | `{dialogId,msgId}` | `{add,topMsgId,topUserId}` | `dialog.info`（含 `topSummary`） |
| `msg.withdraw` | `{dialogId,msgId}` | `true` | 网页写撤回占位并 `forgetDialogMsg` → `dialog.msgs remove` |
| `msg.todo` | `{dialogId,msgId,type,userIds,remindAt?}` | `{todo}` | `dialog.msgs` |
| `msg.todoDone` | `{dialogId,msgId,todoId}` | `{todo}` | `dialog.msgs`；`todoId` 是**待办行 id** |
| `msg.todoRemind` | `{dialogId,msgId,userIds,remindAt?}` | `true` | `dialog.msgs`；`remindAt` 为空即取消 |
| `msg.newTask` | `{dialogId,msgId}` | `{opened}` | 网页任务弹窗（见 4.11） |

转发参数要点（grounding §5.2、`DialogController.php:2376-2480`）：

- `mode='merge'` 走 `dialog/msg/mergeforward`，否则走 `dialog/msg/forward`；`single` 入口归一为 `msgIds=[id] + mode='oneByOne'`。
- `showSource=true` 对应服务端 `show_source=1`（显示原发送者）；网页确认框里的 `sender=true` 语义相同，不要照抄变量名。
- 目标上限 50、消息上限 100；`dialogIds` 为 `d:<dialogId>` 解码后的 id，`userIds` 为通讯录 / 项目展开后的人。
- `aiNewSession` 仅在目标包含 AI 机器人且用户勾选“AI 开启新会话”时传 true；网页先建会话再转发。
- 服务端错误原文直接提示：`请选择对话或成员`、`最多转发100条消息`、`消息不存在或已被删除`、`此类型消息不支持转发`、`只能合并转发同一对话的消息`、`所选消息均不支持转发`。

待办参数要点（grounding §8、`DialogController.php:2656-2828`）：

- `type='all'`：会话全部成员；`type='user'` + 空 `userIds`：清空所有人待办。
- 提醒预设（不提醒 / 1 小时后 / 今晚 20:00 / 明早 9:00 / 自定义）由原生按本地时区算出 `YYYY-MM-DD HH:mm:ss`，或由 d3-sheets 统一计算后传 `remindAt`。
- 设置 / 取消他人待办受 `todo_set_permission` 约束，错误文案 `仅群主、项目/任务负责人或系统管理员可设置或取消他人待办`。

复用现有请求：`dialog.voice2text`（转文字）、`dialog.quote`（回复 / 编辑）、`dialog.discard`（临时消息删除）、`dialog.fileInfo` / `dialog.gallery`（文件 / 图片）、`dialog.emojis`（表情全量）、`dialog.labels`。

### 3.3 事件

```ts
DialogEvents['msg.favorite'] = { dialogId, msgId, favorited };
```

- 收藏是用户级状态，不在消息内容签名里，单独推送；原生写回对应消息的 `meta.favorited`。
- 翻译、标注、待办、表情、已读百分比都走 `dialog.msgs`（签名已包含这些字段）；置顶走 `dialog.info`。**不新增 `msg.receipt` / `msg.translation` 事件**，避免两套通道。

---

## 4. 网页侧实现要点（d3-web）

建议新增 `resources/assets/js/utils/sharedWebViewMsgOps.js`，在 `sharedWebViewDialog.js` 的安装函数里注册 D3 处理器；`sharedWebViewDialog.js` 只改 `toNativeMsg`（meta / emoji / translation / mergeForward）、`msgSignature`、`labels`、`toNativeDialog`（置顶）。

### 4.1 权限位

```js
const SYSTEM_TYPES = ['notice', 'tag', 'top', 'todo', 'withdraw'];
const FORWARD_BLOCK = ['tag', 'top', 'todo', 'notice', 'word-chain', 'vote', 'template'];
const isSystem = SYSTEM_TYPES.includes(item.type);
const forwardable = !FORWARD_BLOCK.includes(item.type);
const selectable = forwardable && item.type !== 'withdraw' && !!item.created_at;

meta.forwardable = forwardable;
meta.selectable = selectable;
meta.translatable = ['text', 'record'].includes(item.type) && !!item.msg?.text;
meta.voice2textable = item.type === 'record' && !item.msg?.text;
meta.newTaskable = item.type === 'text';
meta.viewable = meta.downloadable = item.type === 'file';
meta.taggable = meta.favoritable = meta.topable = meta.todoable = !isSystem;
```

`withdrawUntil` / `editUntil` 按 2.2，`withdrawable` 同时用于菜单隐藏。`favorited` 初值取 store 已缓存的收藏态（若没有则 undefined，菜单打开后补）。

### 4.2 收藏

- 菜单打开后调用 `users/favorite/check`（复用 `checkFavoriteStatus`），返回写回 `operateItem` 与 `dialogMsgs`，并 shellEmit `msg.favorite`。
- toggle 成功后同样广播 `msg.favorite`，并返回 `{favorited, remark}`。

### 4.3 表情

- `msg.emoji` 内部复用 `dialog/msg/emoji`（`DialogController.php:2534`），成功后 `saveDialogMsg`（`dialog.msgs` 自动回推）。
- `msg.emojiUsers` 从 `msg.emoji` 找 symbol 的 `userids`，再用 `cacheUserBasic` / `users/basic` 补昵称头像；自己置顶。
- `msg.emojiQuick` = `cacheEmojis.slice(0,3)` + 固定 9 个（去重后仍按网页行为追加）。

### 4.4 置顶

`msg.top` 复用 `dialog/msg/top`（`:3644`），成功后 `saveDialog` 更新 `top_msg_id/top_userid`，并推送 `dialog.info`；`topSummary` 用 `getMsgSimpleDesc(置顶消息)`，消息不在本地时用 `msg__topinfo`。

### 4.5 合并转发

- `buildBody` 增加分支：`item.type === 'merge-forward'` → `{kind:'mergeForward', title, preview, count, countText, msgIds}`。
- 标题 / 预览直接用 `msg.sender_names`、`msg.preview`、`msg.count`，按 `getMergeForwardTitle` 与 `getMsgSimpleDesc` 生成；所有文案走 `$L`。
- `msg.mergeDetail` 复用 `dialog/msg/mergedetail`（`:2482`），把 `msgs` 的 `msg` 用 `buildBody` 转成原生 body，并按 `userid` 补 `sender`。

### 4.6 翻译

- `msg.translationLanguages`：`languageList`（固定字典）+ 当前 `cacheTranslationLanguage`（`''` 未选择）。
- `msg.translate`：复用 `dialog/msg/translation`（`:2173`）；成功后 `saveTranslation`，并把该消息的 `translation` 字段写入 `toNativeMsg`；**务必把 `translation` 的 `language + content` 加入 `msgSignature`**，否则 `dialog.msgs` 不会重推。
- 隐藏翻译 = 清空当前语言 / 删除缓存后重推消息（`translation: undefined`）。

### 4.7 已读名单

`msg.readList` 复用 `dialog/msg/readlist`（`:1935`），按 `read_at` 拆两组并排除自己；`percentage` 用 `$A.getMsgReadPercentage` 同口径。

> 实现备注（d3-web）：网页侧没有 `$A.getMsgReadPercentage`，`readlist` 每行已带服务端算好的 `percentage`，直接取当前消息行的 `percentage`（`$A.runNum`）返回，口径与服务端一致。

### 4.8 待办

`msg.todoMembers` / `msg.todoList` / `msg.todo` / `msg.todoDone` / `msg.todoRemind` 分别复用 `dialog/msg/todolist`（`:2656`）、`dialog/msg/todo`（`:2618` 附近）、`dialog/msg/done`（`:2744`）、`dialog/msg/todoremind`（`:2688`）。成功后 `saveDialogMsg(update)`，系统消息照网页现有逻辑保存。

> 实现备注（d3-web）：`dialog/msg/done` 的返回只有系统消息 `add` / `update`，原消息的 `todo/todo_done` 由服务端走 WebSocket 推送，原生层收不到。网页侧在完成后重新拉一次 `dialog/msg/todolist` 计算 0/1/2 并写回消息再 `flush`；拉取失败时保留消息现有状态，不回滚完成结果。

### 4.9 转发

- `msg.forwardRecent`：`cacheDialogs` 过滤 AI / bot / 已删 / 非群（按需），排序 置顶 → 待办数 → 最后消息时间；群输出 `kind:'dialog'`，单聊输出 `kind:'user'`（`userid` 或 `d:<dialogId>` 由网页决定，原生只认 `ForwardTarget` 字段）。
- `msg.forwardSearch`：contact 用 `users/search`（带 `dialog_id`、`with_department:1`、分页 100）；project 用 `project/lists`（`type:'team'`、`getuserid:'yes'`），返回整组 `userIds`，原生选中时展开。
- `msg.forward`：single 归一为 `msgIds=[id] + oneByOne`；`mode='merge'` 调 `mergeforward`。成功后退出多选（原生侧由 d3-forward 调用 `exit()`）。

### 4.10 新建任务（重要：层可见性）

原生页盖在共享 WebView 上时，网页弹窗不可见；没有通用的“原生页上打开网页面板”接口，也不能由网页命令原生返回（`d4-grounding.md §11.3`）。因此采用**两段式**：

1. 网页收到 `msg.newTask` 后，立即复用现有流程 `emitter.emit('addTask', {owner, content})` 打开 `TaskAdd` 弹窗（`DialogWrapper.vue:3630-3636`；`manage.vue:1741-1757`），然后返回 `{opened:true}`。
2. 原生收到 `{opened:true}` 后**立即 `router.back()`** 退出会话页，露出下面的网页层；任务弹窗随即可见。用户取消弹窗则停留在网页会话窗口（不是原生页），可再次进入原生页。
3. 返回 `{opened:false}` 或抛错时，原生留在会话页并提示 `operationFailed` / 错误原文。

> 这是有意取舍：不重写 TaskAdd 表单，也不引入第二个 WebView；代价是新建任务后原生页关闭。d3-core 在 `DialogScreen` 处理 `msg.newTask` 时必须遵守此顺序。

---

## 5. 原生接口桩（本次已创建）

| 文件 | 导出 |
| --- | --- |
| `src/features/dialog/select/selection.ts` | `enter` / `toggle` / `select` / `selectMany` / `beginDrag` / `dragTo` / `endDrag` / `getSelectedIds` / `isSelected` / `exit` / `useSelection`；`SELECT_MAX=100` |
| `src/features/dialog/select/SelectionBar.tsx` | 默认组件；props：`dialogId, labels, palette, bottomInset?, onForward(mode), onCancel, onFavorite?, onNewTask?` |
| `src/features/dialog/forward/openForward.ts` | `openForward({dialogId,msgIds,mode})` |
| `src/features/dialog/forward/MergeForwardBody.tsx` | 默认组件（`body,palette,self,maxWidth,onPress`）；`openMergeDetail({dialogId,msgId})` |
| `src/features/dialog/sheets/store.ts` | `openSheet` / `closeSheet` / `getSheet` / `useSheet`；`SheetState`、`TodoSheetMode` |
| `src/features/dialog/sheets/SheetFrame.tsx` | 面板统一外壳（底部卡片 + 标题栏 + 关闭），d3-sheets 可复用或替换 |
| `src/features/dialog/sheets/ReactionUsersSheet.tsx` | `openReactionUsers({dialogId,msgId,symbol})` + 组件 |
| `src/features/dialog/sheets/ReadListSheet.tsx` | `openReadList({dialogId,msgId})` + 组件 |
| `src/features/dialog/sheets/TodoSheet.tsx` | `openTodo({dialogId,msgId,mode})` + 组件 |
| `src/features/dialog/sheets/TranslateLanguageSheet.tsx` | `openTranslateLanguage({dialogId,msgId})` + 组件 |
| `src/features/dialog/sheets/DialogSheetsHost.tsx` | 默认组件；props：`{labels}` |
| `src/app/dialog-forward.tsx` / `src/app/dialog-merge.tsx` | 路由占位页；`_layout.tsx` 已注册 |

多选模块约定：

- 只有 `meta.selectable === true` 的消息才能传给 `toggle` / `selectMany`；临时消息、系统消息由列表过滤。
- 点按切换用 `toggle`；拖动多选：按下行 `beginDrag(anchorId)`，手指滑过时 `dragTo(rangeIds)`（`rangeIds` 为锚点到当前行的顺序 id），松手 `endDrag()`。
- 退出多选、切会话、离开会话页时调用 `exit()`。
- `useSelection(dialogId)` 在非当前会话返回稳定 `INACTIVE` 快照，可直接参与行组件 memo 比较。

---

## 6. 文件所有权与对接点

### d3-web（网页壳）

- 新建 `resources/assets/js/utils/sharedWebViewMsgOps.js`：`msg.*` 全部处理器；从 `installShellDialogService(store)` 或 `sharedWebViewDialog.js` 注册。
- 修改 `resources/assets/js/utils/sharedWebViewDialog.js`：`toNativeDialog`（top 三字段）、`toNativeMsg`（meta D3 位、emoji.userids、translation、mergeForward body）、`msgSignature`（translation）、`labels()`（D3 文案）。
- 需要时修改 `resources/assets/js/utils/richDoc.js` / `composerDoc.js` 的复用函数调用（不改其公共 API）。
- 语言文件：`language/original-web.txt`、`language/translate.json`、`public/language/web/*.js`（grounding §13 的 MISS 项）。
- 禁止往 `store/actions.js` 新增方法（AGENTS.md 巨型文件冻结）；新逻辑放新 utils 文件，内部 `store.dispatch` 现有 action。

### d3-core（原生会话主体）

- `MsgActionSheet.tsx`：完整菜单，按 `meta` 权限位与 `withdrawUntil/editUntil` 出项；`MsgAction` 扩展 D3 动作。
- `MessageBubble.tsx`：右滑回复（复用 `onReply`）、双击回应（`msg.emoji` 默认 `👍`）、回应胶囊可点（点用户区 → `msg.emojiUsers`，点表情 → toggle）、翻译块（`msg.translation`）、`mergeForward` body（`MergeForwardBody`）、已读样式（风险 #12：群聊未读环与发送中明确区分）、多选勾选 UI。
- `MessageList.tsx`：多选模式（点按切换、长按进入拖动、显示勾选）、`meta.selectable` 过滤、把 `selection` 传给行组件；长按菜单入口在非多选时保持现有 `onLongPressMsg`。
- `DialogScreen.tsx`：动作分发（tag/favorite/top/withdraw/todo/readList/translate/forward/multiSelect/newTask/position）、挂载 `<SelectionBar>`（替换输入区）与 `<DialogSheetsHost labels={labels} />`、离开页面 `exit()` / `closeSheet()`、`msg.newTask` 成功后 `router.back()`。
- `useDialog.ts`：订阅 `msg.favorite` 事件写回 `meta.favorited`；新增必要的 action 包装（读请求 / 写请求），保持返回结构稳定。

### d3-sheets（原生面板）

- 全部 `src/features/dialog/sheets/*`：`SheetFrame` 外壳可用，但四个面板的数据获取、列表渲染、提交逻辑由本实现者完成。
- 与 d3-core 的唯一对接点：`DialogSheetsHost` 的 `{labels}` props 和 `openXxx()` 函数；不要修改 `store.ts` 的公开签名。

### d3-forward（多选 / 转发 / 合并详情）

- `src/features/dialog/select/*`（`selection.ts` 状态机可保留，补 UI 交互）、`src/features/dialog/forward/*`、`src/app/dialog-forward.tsx`、`src/app/dialog-merge.tsx`。
- 对接点：`SelectionBar` 的 `onForward(mode)` 调 `openForward({dialogId, msgIds: getSelectedIds(), mode})`；`MergeForwardBody` 的 `onPress` 调 `openMergeDetail`；转发成功后 `exit()` 并关闭转发页。
- 新路由尚未进入 typedRoutes 生成文件，`router.push` 使用 `as never`（同 `media/gallery.ts:34`）。

### 推荐开工顺序

1. d3-web 先落 meta / labels / 签名（原生可立即联调权限位）。
2. d3-core 与 d3-sheets 并行：core 负责挂载与动作分发，sheets 负责面板内部。
3. d3-forward 最后接入多选与转发页；合并详情依赖 `msg.mergeDetail` 与 `MergeDetailMsg` 契约。
4. 每个实现者只改自己名下文件；跨文件改动先在本契约里补一行约定，再动代码。

---

## 7. 验收清单（对照 grounding §1 菜单矩阵）

- [ ] 临时消息：只有“取消发送 / 删除”，走 `dialog.discard`。
- [ ] 回复 / 编辑 / 转文字 / 翻译 / 复制 / 转发 / 多选 / 撤回 / 查看 / 下载 / 标注 / 收藏 / 新任务 / 待办 / 置顶 / 完整对话：逐项与网页可见条件一致。
- [ ] 撤回、编辑超时：菜单不显示或提交后显示服务端原文错误。
- [ ] 表情：最近 + 固定 9、toggle、名单、自己置顶。
- [ ] 多选：上限 100、拖动多选、逐条 / 合并转发、目标上限 50、留言、显示原发送者、AI 新会话。
- [ ] 翻译：语言列表、重译 `force=true`、隐藏、译文随 `dialog.msgs` 更新。
- [ ] 已读：百分比保留、群聊圆环与发送中区分、名单仅发送人可查。
- [ ] 待办：所有成员 / 指定成员 / 自己、提醒预设与取消、完成行 id、取消待办。
- [ ] 置顶：会话级 toggle，`dialog.info` 同步，菜单以 `topMsgId` 判断。
- [ ] 新建任务：`msg.newTask` → 网页弹窗 → 原生返回；失败留在会话页提示。
- [ ] `npm run check`（`resources/app`）EXIT=0。

---

## 8. 非目标

- 不新增服务端删除消息接口；不实现投票 / 接龙 / 会议 / 位置卡片（D4 范围）。
- 不在 D3 重写任务表单（TaskAdd 仍由网页完成）。
- 不引入第二个 WebView；不通过 `openH5Layer` 打开会话内面板。
- 不改变 `dialog.*` D0–D2 请求语义。
