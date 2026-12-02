# 原生页 ↔ 网页数据通道（壳协议 RPC）

原生页（会话页，后续的任务页）不直接请求接口，数据都经共享 WebView 向网页的 store 取，和网页共用缓存、WebSocket 推送与发送逻辑。

- 原生端：`src/features/shared-webview/shellRpc.ts`
- 网页端：主仓库 `resources/assets/js/utils/sharedWebViewShell.js`（通道）、`sharedWebViewDialog.js`（会话相关方法）

## 通道

| 方向 | 形式 |
|---|---|
| 请求（原生 → 网页） | 原生 `evaluate` 执行 `window.__shellRequest(id, method, params)` |
| 应答（网页 → 原生） | `{type: 'response', id, ok, data}` 或 `{type: 'response', id, ok: false, error}` |
| 事件（网页 → 原生） | `{type: 'event', name, data}` |

- 网页端用 `registerShellHandler(method, handler)` 注册方法，handler 可返回 Promise；抛错时 `error` 取 `e.msg || e.message`
- 网页端用 `shellEmit(name, data)` 推事件
- 原生端用 `shellRequest(method, params)` 发请求（20 秒超时），用 `onShellEvent(name, fn)` 收事件
- 网页还没装好通道（启动中、旧版网页）时，请求立即以 `shell not ready` 失败，不用等超时
- 网页每次启动（包括重新加载）都会发 `boot`。原生端收到后：
  - 进行中的请求一律以失败结束
  - 经 `onShellBoot` 通知各页面重新订阅，因为网页里的会话已经没了

## 会话（dialog）

原生会话页打开时建一个 session（页面级随机串），网页端为它 `store.watch` 该会话的消息、成员与会话信息，变化时算出差量推过来。

### 方法

| method | params | 返回 |
|---|---|---|
| `dialog.open` | `{session, dialogId, thread?}` | `{userId, language, dialog, users, msgs, draft, emojis}`：缓存里已有的数据，立即可显示；`language` 为网页当前语言（App 语言代码）；`draft` 为网页里的草稿（`Compose`）；`emojis` 为长按菜单的快捷表情（最近用过的 3 个在前，与网页一致） |
| `dialog.close` | `{session}` | — |
| `dialog.loadEarlier` | `{session, prevId}` | —（数据经 `dialog.update` 到达，应答在其后） |
| `dialog.loadNewer` | `{session, nextId}` | 同上，取更新的一页（看跳转后的历史段时） |
| `dialog.loadAround` | `{session, id}` | `boolean` 是否取到目标（已删除的取不到）；目标前后的一页，数据同上 |
| `dialog.filter` | `{session, type}` | —：按消息类型筛选（`tag` / `todo` / `image` / `file` / `link`，空为全部），先推送已缓存的同类消息（带 `filter`），取回第一页后再推送并应答；可选的类型见会话信息的 `msgTypes`（有该类消息才列出）。回复线程里不能筛选 |
| `dialog.read` | `{session, ids}` | — |
| `dialog.members` | `{session}` | `Member[]`：会话成员（@ 候选），顺带更新会话人数 |
| `dialog.mentionSource` | `{session, char, query, exclude}` | `{label, items}[]`：`#` 任务、`~` 文件、`%` 报告候选；`@` 只返回群外成员（`exclude` 为群内成员，仅群主可见） |
| `dialog.emojis` | `{}` | `{type, emojis}[]`：按分类分组的完整 emoji |
| `dialog.emoticons` | `{}` | `{name, icon, items: {name, keys, asset, src}[]}[]`：表情包 |
| `dialog.stickerSearch` | `{key}` | `{name, src, asset}[]`：贴纸搜索结果 |
| `dialog.editorPage` | `{text, mentions, html?}` | `{page, html}`：全屏编辑页（第二个 WebView 加载的完整 HTML，内含与网页输入框同一套格式的编辑器）与转成编辑器格式的初始内容，见下节 |
| `dialog.richPreview` | `{html}` | `Block[]`：带格式草稿（`Compose.html`）在输入栏里的只读预览，与消息气泡同一套块结构 |
| `dialog.saveDraft` | `{session, text, mentions, html?}` | —：存为网页草稿（与网页输入框共用），空文本即清空 |
| `msg.sendText` | `{session, localId?, text, mentions, html?, emoticon?, format?, silence?, replyId?, updateId?}`（`emoticon` 为 `{asset, name, src}` 时发表情，忽略 `text`；带 `localId` 的可用 `msg.cancelSend` 取消）| `{update, id}`：发送或编辑成功后的差量与这条消息的 id |
| `msg.cancelSend` | `{localId}` | `boolean`：中止带这个 `localId` 的 `msg.sendText`、`msg.sendRecord`、`msg.sendQueued` 请求，被中止的请求报错（空信息）；请求已经结束（已发出或失败）返回 `false` |
| `msg.sendQueued` | `{localId?, dialogId, text, mentions, html?, format?, silence?, replyId?}` | `true`：补发断网时排队的文本，不需要会话开着；存入缓存并做发送后的处理，同 `msg.sendText`，正开着的会话经 `dialog.update` 收到 |
| `msg.editContent` | `{session, id}` | `{text, mentions, html?, md}`：编辑时放进输入栏的内容；带格式时另有 `html`，输入栏按富文本草稿处理 |
| `msg.withdrawnContent` | `{session, id}` | `{text, mentions, md}`：撤回占位"重新编辑"放回输入栏的原文；占位已过期（网页保留 5 分钟）报错「记录不存在」 |
| `msg.openFile` | `{session, id}` | —：打开文件消息的详情页（在线预览、下载），与网页点文件消息一样 |
| `msg.uploadTarget` | `{session}` | `{url, headers, fields, maxSize, chunked}`：原生上传文件消息的请求（`dialog/msg/sendfile` 地址、身份与语言等请求头（值均为字符串）、表单字段 `dialog_id`）；`maxSize` 为大小上限（字节，取系统设置）；`chunked` 为大文件的分片接口 `{threshold, baseUrl, sceneParams}`（不小于 `threshold` 字节走分片，`baseUrl` 后接 `init`、`chunk`、`merge`、`cancel`，`sceneParams` 为 `dialog_file` 场景参数） |
| `msg.fileSent` | `{session, data}` | `{update, id}`：原生上传成功，`data` 为接口返回的消息；存入缓存并做发送后的处理，同 `msg.sendText` |
| `msg.react` | `{session, id, symbol}` | `{emojis}`：表情回应（已回应的再点即取消），更新最近使用并返回新的快捷表情 |
| `msg.voice2text` | `{session, id}` | —：语音转文字，结果随消息推送（`body.text`） |
| `msg.translate` | `{session, id, language?, force?, hide?}` | —：翻译，结果随消息推送（`translation`）；`language` 换目标语言并记住，`force` 重新翻译，`hide` 隐藏译文 |
| `msg.translateLanguages` | — | `{languages: [{value, label}], active}`：可选翻译语言与当前语言 |
| `forward.options` | — | `{showSource, aiNew}`：转发、发送任务确认弹窗两个开关的默认值（上次的选择）；选目标走人员选择页（`picker.*` 的 `dialogs`） |
| `msg.forward` | `{session, ids, merge, targets, showSource, message, aiNew?, aiUserids}` | `{msg}`：转发，一条或多条，`merge` 为合并转发；选了 AI 时传 `aiNew`（记住开关），为 true 时先给 `aiUserids` 里的 AI 开启新会话 |
| `msg.tag` | `{session, id}` | —：标注 / 取消标注，结果与新增的提示消息随推送到达 |
| `msg.favorited` | `{session, id}` | `boolean`：是否已收藏 |
| `msg.favorite` | `{session, id}` | `{favorited, msg, remark}`：收藏 / 取消收藏，`msg` 为接口提示，`remark` 为当前收藏备注 |
| `msg.favoriteRemark` | `{session, id, remark}` | 无：网页用 `$A.modalInput`（即原生输入弹窗）修改收藏备注，保存结果由网页提示 |
| `msg.played` | `{session, id}` | —：收到的语音播放过了，去掉未播放红点 |
| `msg.withdraw` | `{session, id}` | —：撤回自己的消息，成功后随推送移除 |
| `msg.top` | `{session, id}` | —：置顶 / 取消置顶（`id` 为当前置顶时即取消），结果随 `dialog.update` 的 `top` 到达 |
| `msg.download` | `{session, id}` | `{url, name}`：文件消息的下载地址（带身份）与文件名，原生下载到缓存后用系统打开或交给系统分享 |
| `msg.newTask` | `{session, id}` | `{content}`：文本消息正文转成的任务描述 HTML（待办、列表改成编辑器的格式），原生带着它打开新建任务页 `/task-add` |
| `msg.todoOptions` | `{session, id}` | `{quick: number[]}`：设待办时默认列出的人（自己、单聊对方（非机器人）、消息里 @ 到的人） |
| `msg.todo` | `{session, id, type, userids?, remind?}` | `{msg}`：`type` 为 `all` 所有成员、`user` 指定成员（`userids`）、`cancel` 取消待办；`remind` 为 `1h` / `tonight` / `tomorrow`，或本机选的 `YYYY-MM-DD HH:mm`，空为不提醒，不传则不动已有成员的提醒（编辑成员）；结果与提示消息随推送到达，`msg` 为接口提示 |
| `msg.todoList` | `{session, id}` | `{undone: TodoUser[], done: TodoUser[]}`：待办名单，`TodoUser` 为 `User` 加 `time`（未完成为提醒时间，已完成为完成时间，毫秒，0 为没有） |
| `msg.todoRemind` | `{session, id, userid, remind}` | `{msg, time}`：设置或取消（`remind` 为空）某人的提醒，`remind` 同 `msg.todo`；`time` 为新的提醒时间 |
| `msg.readList` | `{session, id}` | `{read: User[], unread: User[]}`：自己消息的已读、未读名单（不含自己） |
| `msg.reactionUsers` | `{session, id, symbol}` | `User[]`：回应了该表情的人 |
| `msg.vote` | `{session, id, type, vote?}` | `{update}`：投票、再次发起、结束 |
| `dialog.voteCreate` | `{session, text, list, multiple, anonymous}` | `{update}`：发起投票 |
| `msg.wordChainList` | `{session, id?}` | `{text, list, nickname}`：接龙编辑页的初始内容 |
| `msg.wordChainSend` | `{session, id?, text, list}` | `{update}`：发起或参与接龙 |
| `msg.meetingJoin` | `{session, id, tracks}` | `true`：加入会议消息里的会议，`tracks` 为 `audio` / `video` 的子集（原生弹窗选好）；网页会议组件直接进会（打开原生会议页），失败时 reject 错误信息 |
| `dialog.meetingJoin` | `{session, meetingid, tracks}` | `true`：按会议频道 ID 加入（快捷菜单「加入会议」），`meetingid` 为空时 reject；其余同上 |
| `dialog.meetingStart` | `{session, name, userids, tracks}` | `true`：新会议，`name` 选填（≤50 字），`userids` 为邀请的人（自己总在内）；其余同上 |
| `msg.mergeDetail` | `{id}` | `{msgs, users, language}`：合并转发的原消息，只读，`msgs` 项为 `{id, userid, createdAt, body}` |
| `msg.longDetail` | `{id}` | `{blocks, language}`：长文本消息的全文块结构（全屏阅读页用） |
| `msg.checked` | `{session, id, index, checked}` | `{update}`：勾选 / 取消自己消息里的待办项，`index` 为块结构里待办项的序号（`ListItem.index`） |
| `dialog.todoDone` | `{session, id}` | —：完成待办（`id` 为待办 id），待办列表随推送更新 |
| `dialog.openUser` | `{userid}` | —：打开与某人的单聊（原生再开一层会话页） |
| `dialog.quick` | `{session, key}` | `{update?}`：点快捷消息（`meeting-create` / `meeting-join` 由原生会议弹窗处理，不经这里）。普通快捷消息发出后带 `update`；定位签到立即返回，选点、发送在网页后台完成，消息随推送到达，出错经事件 `dialog.notice` 提示 |
| `i18n.translate` | `{texts}` | 译文数组，按 `$A.L` 翻译，`(*)` 占位由原生 `t()` 替换 |

`dialog.open` 做的事：
- 会话不在缓存时先取会话信息
- 登记为打开状态（`saveInDialog`），网页因此会处理这个会话的实时消息
- 拉取最新一页，完成后推 `{synced: true, unreadOne}`（第一条未读，无则 0；原生同步后才定位并开始上报已读）；失败时推 `{error}`

回复线程（`thread` 为根消息 id）：
- 消息只有根消息与它的回复（回复的 `reply` 为 null，都引用根消息）；`unreadOne` 恒为 0，不读写草稿，关闭时不按关闭会话裁剪消息
- 线程分页与会话分页无关：网页直接取 `dialog/msg/list?msg_id=thread`，存入 store 时去掉线程相对的 `prev_id`/`next_id`；推给原生的消息只有最早一条回复带 `prevId`（更早一页的锚点），翻到头才带上根消息
- `dialog.loadAround` 只往前翻到取回目标为止；发送（`msg.sendText`、`msg.sendRecord`、上传）由原生带 `replyId = thread`

### 事件 `dialog.update`

```
{session, upsert?: Msg[], remove?: number[], users?: User[], dialog?: Dialog, synced?: true, unreadOne?: number, filter?: string, error?: string}
```

- 差量按消息内容签名比较，只推有变化的消息
- 缺的成员资料由网页端补取，取回后随 `users` 推送
- `synced`：打开后的最新一页已取回，此后原生端才判断"还有更早消息"（当前段最早一条的 `prevId > 0`）
- `filter`：`dialog.filter` 换了筛选，随这批已缓存的同类消息推送（没有变化的消息也会推，好让原生端同一次更新里换筛选）

### 事件 `net.online`

```
{}
```

网络可能恢复了：网页每次连上服务器（含重新加载后），或系统网络恢复时发出（断网期间长连接不一定会断）。原生收到后补发排队的消息。

### 事件 `dialog.notice`

```
{session, message}
```

网页在后台做完的操作出错（如签到位置不在范围内），网页弹窗在原生页下面看不到，由原生弹 toast（`message` 已翻译）。

### 全屏编辑页

`dialog.editorPage` 给的页面在原生全屏编辑页的 WebView 里运行（网页端 `resources/web/src/editor-page/dialog.ts`），只负责编辑，工具栏、候选、链接输入由原生提供。

- 页面 → 原生（`postMessage`，JSON）：`{type: 'boot'}` 脚本就绪；`{type: 'ready'}` 初始化完成且页面里已聚焦，原生让 WebView 获得焦点（Android 同时弹出键盘）；`{type: 'change', html, text, mentions, plain}` 内容变化，`plain` 为没有格式；`{type: 'state', formats}` 光标处的格式；`{type: 'query', query: {char, text, atStart} | null}` 光标前正在输入的候选查询（`@ # ~ %` 与 `/` 菜单），`atStart` 为符号前没有内容（机器人命令只在开头出）
- 原生 → 页面（`window.editor.xxx`）：`init({html, append, placeholder, colors, chars})`、`theme(colors)`、`toggle(name, value)`、`link(url)`、`unlink()`、`mention({char, id, name})`、`replaceQuery(text)`（`/` 菜单选中项：把「/关键词」换成另一种候选的符号或机器人命令）、`focus()`；颜色经 CSS 变量传入，随主题切换
- 收起时没有格式的内容回到输入框（`{text, mentions}`），有格式的带着 `html` 留作输入栏的只读预览

### 数据结构

- `Msg`
  - `id`、`userid`（`-1` 为 AI 助手，此时带 `senderName`）、`type`（网页消息类型）
  - `createdAt`：毫秒时间戳，已换算服务器时区
  - `prevId` / `nextId`：分页边界上才有，指向更早 / 更新的相邻消息；指向的消息没取回时两者之间有缺口。原生按缺口把消息切成连续的段，列表只显示一段（默认最新的，跳转后为目标所在的），非最新段时 `hasNewer`
  - `read`：自己是否已读（收到的消息）；`readPercent`：自己发的消息的已读百分比（单聊 100 即对方已读）；`readCount` / `unreadCount`：自己发的消息的已读、未读人数
  - `text`：纯文本摘要（复制、引用预览用）：文本去 HTML（Markdown 先渲染再去），表情为 `[名称]`，图片为 `[图片]`；其他类型取网页的消息摘要
  - `body`：消息体，见下节
  - `reply`：引用的原消息 `{id, userid, name, text, thumb?}`，`name` 只在原消息是 AI 助手时有值，`thumb` 为图片缩略图
  - `forward`：转发来源 `{userid}`
  - `reactions`：表情回应 `[{symbol, count, mine}]`
  - `unplayed`：收到的语音还没播放（红点）
  - `replyNum`（回复数）、`tag`（标注人 userid，0 为没有标注，标注人在 `users` 里）、`todo`（`'todo'` / `'done'` / `''`）、`todoCount`（待办消息的 `[未完成, 已完成]` 人数）、`modified`（已编辑）
- `Dialog`：`{id, name, type: 'user' | 'group', groupType, avatar, people}`
  - `avatar`：群头像，单聊为对方头像（以用户缓存为准）
  - `canCall`：单聊真人（非机器人、非自己）显示电话按钮；`peerId`：单聊对方 userid，群聊为 0；`mentionIds`：@我 的消息 id
  - `inputBlock`：不能发言时代替输入栏的提示（已是译文，原生原样显示），`''` 为可发言；与网页会话窗口同一套规则，依次为 AI 员工只读、全员禁言（管理员不受限）、账号已停用
  - `enterSend`：键盘回车发送（网页设置项），否则换行
  - `botCommands`：行首输入 `/` 时可用的机器人命令，`'manager'` 机器人管理员会话（多出「我的机器人」「新建机器人」）、`'own'` 自己创建的机器人单聊、`null` 没有
  - `top`：置顶消息 `{id, userid, text, byUserid}` 或 `null`（`byUserid` 为置顶人）
  - `todos`：自己未完成的待办 `[{id, msgId, text}]`
  - `quicks`：快捷消息 `[{key, label}]`（`~` 开头的 AI 快捷项不给，AI 会话的入口在 `ai` 里）
  - `otherUnread`：其他会话未读总数（`''` 为没有，超过 999 为 `'999+'`）
  - `tags`：导航栏标签 `[{text, tone: 'default' | 'success' | 'danger'}]`（全员、部门、机器人与网页的会话标签）
  - `online`：单聊（非机器人）对方在线状态 `{online, text}`，`text` 如「在线」「最后在线于…」；其他会话为 `null`
  - `connecting`：网页 WebSocket 断开、正在重连（随连接状态推送）；原生持续 1.5 秒以上才在导航栏副标题显示「连接中...」
- `User`：`{userid, nickname, userimg, bot}`
- `Member`：`User` 加 `bot`、`online`、`key`（搜索用的拼音等关键词）
- `Compose`：原生输入栏内容 `{text, mentions: [{char: '@' | '#', id, name}]}`
  - mention 在 `text` 里是「符号 + 名称」，`mentions` 按出现顺序排列；网页依次在文本里认领后转成编辑器的 mention 标签，认领不到的忽略（`utils/sharedWebViewCompose.js`）
  - 带格式时另有 `html`（网页编辑器格式，全屏编辑写的或网页草稿、撤回原文带格式），此时 `text` 只是它的纯文本（预览、判空用），网页发送、存草稿直接用 `html`。`dialog.open` 的 `draft`、`msg.withdrawnContent`、`msg.editContent` 转纯文本会丢东西时带上 `html`
  - `@` 的 `id` 为 0 即 @所有人
- `Msg.translation`：译文 `{label, text}`，`label` 为目标语言名称，`text` 为纯文本（Markdown 先渲染再去 HTML）；没有译文时不带
- `Msg.editable`：自己发的文本消息能编辑（与网页一致）；带格式的放进输入栏为富文本草稿，在全屏编辑器里改
- `Msg.reEdit`：自己刚撤回的文本消息占位（`type: withdraw`，系统消息样式），可以"重新编辑"，原文经 `msg.withdrawnContent` 取
- `Msg.regenerate` / `Msg.question`：AI 员工私聊当前分段的最后一轮（我发起、已结束；不含筛选、线程）。回复带 `regenerate`，长按菜单有「重新生成」；文本提问带 `question`（问题原文，不含图片），长按菜单有「编辑问题」。两者都调 `ai.regenerate`

### 消息体 `body`

按 `kind` 区分，原生只按 `kind` 渲染，不再看网页的 `type`：

| kind | 字段 | 来源 |
|---|---|---|
| `rich` | `blocks`、`long?`（长文本，正文只是开头，全文经 `msg.longDetail` 取）、`sticker?`（只有一张表情图，不套气泡） | text、longtext |
| `typing` | — | AI 回复还没有内容（正文为 `...`） |
| `image` / `video` | `src`、`width`、`height`（显示比例，过长的图已换成裁剪缩略图）、`url`（原图 / 视频文件） | file |
| `file` | `name`、`ext`、`size`（字节） | file |
| `record` | `url`（音频文件）、`duration`（毫秒）、`text`（转写文字） | record |
| `location` | `title`、`address`、`lng`、`lat` | location |
| `meeting` | `name`、`ended` | meeting |
| `vote` | `blocks`（题目）、`multiple`、`anonymous`、`options [{id, text, voters, count, percent}]`、`voted`（自己已投）、`active`（进行中）、`own`（自己发起） | vote |
| `wordChain` | `blocks`（题目）、`example`、`entries [text]`、`creatorId` | word-chain |
| `mergeForward` | `title`、`lines [{userid, text}]`（最多 3 条）、`count` | merge-forward |
| `template` | `blocks` | template（机器人、审批、任务列表、文件下载等：网页模板组件渲染后解析，内容与网页一致） |
| `system` | `parts [{userid} \| {text}]`，原生按成员资料把 `userid` 换成名字后拼成一句 | tag、top、todo、notice、withdraw |
| `unknown` | — | 其它 |

消息体里用到的用户（引用、转发、系统消息、合并转发里的人）与发送人一起经 `users` 推送。

#### 块结构 `blocks`

文本与 Markdown 统一先成 HTML（Markdown 经网页的 `MarkdownConver`），再解析成块：

| t | 字段 |
|---|---|
| `p` | `runs` |
| `h` | `level`、`runs` |
| `quote` / `reasoning`（思考过程） | `blocks` |
| `list` | `items [{mark, num?, indent?, index?, blocks}]`：`mark` 为 `ordered` / `bullet` / `checked` / `unchecked`，`num` 为有序项的编号，`indent` 为缩进级数（网页编辑器的列表靠缩进表示层级，Markdown 的子列表在 `blocks` 里），`index` 为待办项在整条消息里的序号（勾选用，与后端 `dialog/msg/checked` 一致） |
| `code` | `lang`、`text` |
| `math` | `text`（公式源码）、`mathml`（KaTeX 渲染出的 MathML，原生在 WebView 里显示）；没有 MathML 时退回 `code` |
| `table` | `head`（首行是表头）、`rows`（行 → 单元格 → `runs`） |
| `img` | `src`、`width`、`height`、`url?`（原图，表情没有）、`emoticon?`、`alt?` |
| `hr` | — |

行内片段 `run`：`{text, b?, i?, u?, s?, code?, href?, mention?: 'user' | 'me' | 'task', id?, app?, fill?}`。

- `app` 为微应用配置（网页 `open-micro-app` 元素、`#OKR` 提及），点了调 `dialog.openMicroApp`
- `fill` 为快捷命令（`/help` 卡片里的命令）：`set` 替换输入栏内容，`insert` 插入光标处

- 普通文本消息里网页编辑器是每行一个段落，相邻段落合并成一段、用换行分隔；Markdown 的段落保留为独立的块
- 图片总是自成一块，带显示比例，原生先按比例占位，图片晚到不会改变高度
- 纯文本里的网址已转成链接

### 发送

- 原生端先插入一条发送中的本地消息（`local-N`）
- `msg.sendText` 成功时，应答里的 `update` 与本地消息的移除在同一次状态更新里完成，不会出现重复或闪烁；发出的消息沿用本地消息的行键（按应答的 `id` 对应），列表里是同一行，进场动画不中断、半透明渐变回不透明
- 失败时该消息标为失败，点击后用同一个 localId 重发
- 断网：`msg.sendText` 发文本（不含表情、编辑）时网络不通，报错 `offline`。原生把这条转入排队（写到文件，App 重启后还在），照常显示为发送中；收到 `net.online`、网页（重新）加载好，或停下 30 秒后，按排队先后用 `msg.sendQueued` 补发。超过 24 小时的转为失败，由用户重发或丢弃；接口拒绝的也转为失败并提示原因。请求超时、网页未就绪或重新加载时不算失败，留着下次再发——请求已到服务器但应答丢了的话会重复发出一条
- 网页端发送后走与网页输入框相同的后续处理：更新会话列表、最后一条消息、任务消息数、回复数
- `format`：`auto`（默认，与网页一样按内容判断是否 Markdown）、`md`、`text`；`silence` 为无声发送；`replyId` 为回复的消息
- 文件（相册、拍摄、文件）：每个文件一条本地消息，原生直接上传到 `msg.uploadTarget` 给的地址（multipart，文件字段 `files`，另带 `filename` 原名、`reply_id`），显示本地预览与上传进度，可取消；成功后把返回的消息交给 `msg.fileSent`，与 `msg.sendText` 一样在同一次更新里换掉本地消息。失败时标为失败，点击重传，也可丢弃。大文件走分片：算 MD5 后 `init`，3 片并发上传（网络问题每片重试 3 次），`merge` 返回的消息同样交给 `msg.fileSent`；`scene_params` 带 `client_attempt`（localId），重传时服务端按 hash + 目标续传已收的分片，取消或丢弃时调 `cancel` 清掉服务端会话
- 语音：`msg.sendRecord {session, localId?, base64, duration, replyId}` 发送（`base64` 带 `data:audio/m4a;base64,` 前缀，`duration` 毫秒），本地消息与重发同文本；`msg.convertRecord {session, base64, duration, translate}` 只转文字不发送，返回识别结果（`translate` 为语言代码时返回译文，空为原文），由原生填进输入框
- 编辑（`updateId`）：不插本地消息，原消息提交中半透明；成功后只更新这条消息，不动最后一条消息、任务消息数、回复数；失败时原生提示错误。Markdown 原文用 `format: 'md'` 提交

## AI 会话（ai）

`dialog.update` 的 `dialog` 带 `ai`（模型列表、当前模型、是否支持多会话）和 `aiCompose`（输入区 AI 生成是否可用）。AI 回复的时间线由网页算好，放在消息体里给原生显示。结束后的回复体还可带：`proactive {source, key, project, answer}`（主动消息来自哪一项；`project` 为项目职责发到项目群的，只显示来源，`answer` 时前面加「AI 回答，仅供参考」；个人的可「不再提醒这类」，用 `key` 调 `ai.proactiveToggle`，关掉后可撤销）、`quota`（今天还能找 TA 几次的说明，有上限且快用完时才有）。

| method | params | 返回 |
|---|---|---|
| `ai.cancel` | `{session, id}` | —：停止生成 |
| `ai.resume` | `{session, id, confirmId, approved}` | —：确认或拒绝 |
| `ai.cardAction` | `{session, id, cardId, action}` | —：卡片动作（如 `dismiss`） |
| `ai.proactiveToggle` | `{session, key, enabled}` | —：关掉 / 重新打开这类主动消息（`key` 为回复体 `proactive.key`） |
| `ai.regenerate` | `{session, id, text?}` | —：最后一轮重新生成（`id` 为回复）或改问题再问（`id` 为提问，带 `text`，图片保留）；不是最后一轮时报 Invalid params |
| `ai.batchCreate` | `{session, id, cardId, rows}` | `{created, errors}`：勾选的行逐条建任务，`errors` 为各行失败原因 |
| `ai.cardRun` | `{session, id, cardId, action, text?, confirmed?}` | `{msg?, confirm?}`：带操作的卡片（`report` 汇报草稿 submit / edit / view、`routine` 定时事项 create、`followup` 跟进 remind / delay / ignore / locate、`risk` 项目风险 remind / delay / claim / locate、`memory` 已记住 forget）；网页做完再写回卡片，新状态随消息推送；`remind` 带改过的 `text`；`delay` 返回 `confirm {title, content}` 时原生确认后带 `confirmed` 再调；`msg` 为成功提示 |
| `ai.setModel` | `{session, model}` | — |
| `ai.sessionCreate` | `{session}` | —：完成后网页已换成新会话的消息 |
| `ai.sessionList` | `{session, page}` | `{list, hasMore}`：`list` 为 `{id, title, current, unread, createdAt}`，`unread` 为该分段的未读数 |
| `ai.sessionOpen` | `{session, id}` | —：同 `ai.sessionCreate` |
| `ai.sessionRename` | `{session, id, title}` | `{title}` |
| `ai.composeModels` | `{session}` | `{groups, current}` |
| `ai.compose` | `{session, prompt, model, draft, replyId?, conversationId?, regenerateId?, edited?, images?}` | `{id, conversationId, messageId}`：`id` 为生成 id，内容经事件 `ai.compose` 推送。第一轮不带 `conversationId`（新建生成类会话），追问带上返回的 `conversationId`；重新生成最后一轮带 `regenerateId`（那轮返回的 `messageId`），`prompt` 给那轮的要求，`edited` 为改过要求（同网页「编辑问题」，图片保留）；`images` 为这轮的图片路径（`compose.upload` 返回，最多 5 张），只带图片时 `prompt` 可空 |
| `compose.upload` | `{image}` | `{path, url}`：上传 AI 生成要带的图片（带前缀的 base64，原生已压缩到最长边 1568），`path` 发送时放进 `images` |
| `ai.composeCancel` | `{session, id}` | — |

事件 `ai.compose`：`{session, id, text, process, status, error?}`，`status` 为 `running` / `done` / `error` / `cancelled`；`process` 为执行过程组（思考、工具调用，结构同 AI 回复消息体里的 `process` 块），没有时为空数组。

## AI 助手（assistant）

原生 AI 助手整页（方案见 `docs/ai-assistant/plan.md`）。状态都在网页的 `useAiAgent`（会话、事件流、Socket 对账、历史），网页端 `resources/web/src/shared-webview/assistant.ts`。`session` 由原生生成，一个原生页一个。

| method | params | 返回 |
|---|---|---|
| `assistant.open` | `{session, sessionId?, dialogId?, taskId?, url?}` | `{language, context, prompts, 状态, keys, upsert}`：进入和 AI 助手私聊里 2 小时内的当前分段（超过 2 小时开新分段），带 `sessionId` 时打开那个历史分段；`context` 为打开时所在页面 `{label, type}`（没有时 null；`type` 为 `task` / `dialog` / `project` / `file` / `report`，没有具体对象时 `page`，原生按它选标签图标），带 `dialogId` / `taskId`（原生会话页、任务详情里点浮动图标）时为那个会话 / 任务，带 `url`（二级网页页面里点浮动图标，为那个页面的当前地址）时按它的路由（外站为 null），否则按网页当前路由；`prompts` 为欢迎页建议 `[{text, icon}]`（`icon` 为网页图标名）；其余同事件 `assistant.update`，`upsert` 为全部轮次 |
| `assistant.close` | `{session}` | —：原生页关闭 |
| `assistant.models` | `{session}` | `{groups, current}`：AI 助手私聊可选的模型，`current` 为这个私聊记住的选择（按人记，网页浮窗、私聊共用） |
| `assistant.selectModel` | `{session, model}` | —：切换模型并记到私聊上；失败时报错，原生回退到原来的选择 |
| `assistant.send` | `{session, text?, images?, context?}` | —：发送（用私聊记住的模型），`text` 与 `images` 至少有一个；`context` 为带上打开时的页面上下文（`page_context`） |
| `assistant.regenerate` | `{session, messageId, text?}` | —：重新生成当前分段的最后一轮（`messageId` 为回复消息 ID）；`text` 有值时为改了问题（编辑问题） |
| `assistant.stop` | `{session}` | —：停止生成 |
| `assistant.resume` | `{session, messageId, confirmId, approved}` | —：确认或拒绝 |
| `assistant.cardAction` | `{session, messageId, cardId, action}` | —：卡片动作（如 `dismiss`） |
| `assistant.batchCreate` | `{session, messageId, cardId, rows}` | `{created, errors}`：同 `ai.batchCreate` |
| `assistant.cardRun` | `{session, messageId, cardId, action, text?, confirmed?}` | `{msg?, confirm?}`：同 `ai.cardRun` |
| `assistant.feedback` | `{session, messageId, value, reason?}` | —：`value` 为 `like` / `dislike` / `''`（取消），`reason` 为没帮助的原因 |
| `assistant.loadMore` | `{session}` | —：加载更早的消息 |
| `assistant.newSession` | `{session}` | —：新会话 |
| `assistant.history` | `{session}` | `[{id, title, time, unread, current}]`：最近 50 个分段，`time` 为最后一条消息的时间，`unread` 为分段里的未读数 |
| `assistant.load` | `{session, sessionId}` | —：切换到历史分段 |
| `assistant.delete` | `{session, sessionId?, all?}` | —：删除一个分段（私聊里的这段消息一起删），`all` 为清空全部 |
| `assistant.floatVisible` | — | `{visible, unread}`：`visible` 为全局浮动图标该显示（已登录、装了 AI 应用、用户没在 ai 插件「个人偏好」里关掉），`unread` 为显示红点（和 AI 助手的私聊有未读）；变化经事件 `assistant.floatVisible` `{visible, unread}` 推送 |

事件 `assistant.update`：`{session, sessionId, loading, hasMore, loadingMore, busy, historyUnread, keys, upsert}`，变化合并 100ms 推一次。`loading` 为正在打开会话（显示骨架）；`busy` 为有回复在生成；`historyUnread` 为历史里还有未读的分段（历史按钮的红点）；`keys` 为全部轮次的 key（从早到晚），`upsert` 为变了的轮次 `{key, last, user, assistant}`：`user` 为 `{id, text, images}`，`assistant` 为 `{id, status, body, text, model, time, feedback}`，`body` 同 AI 回复消息体（`mine` 为 true），`text` 为复制用的纯文本，`model` 为模型名。

## AI 生成弹窗（aiGenerate）

网页 `ai.assistant` 的生成类场景（新建项目、汇报整理、汇报分析、微应用 compose 类 sessionKey）在 App 竖屏时改开原生页 `aiGenerate`（竖屏的新建项目已是原生弹窗，自带 AI 生成 `projectAdd.ai`，不走这里）（透明页，下面仍是网页）。调用方的 `onBeforeSend` / `onRender` / `onApply` 留在网页，网页端 `resources/web/src/shared-webview/ai-generate.ts`。`session` 由网页打开时生成，经 `shellOpenNative('aiGenerate', {session})` 传入；每次打开都是新的生成会话。

| method | params | 返回 |
|---|---|---|
| `aiGenerate.init` | `{session}` | `{title, description, examples, applyText, autoSubmit}`：介绍区标题（调用方 title）、说明（调用方 placeholder）、示例、应用按钮文字（空为默认「应用此内容」）、是否打开即生成；session 不存在时报错，原生直接退回 |
| `aiGenerate.models` | — | 同 `ai.composeModels` |
| `aiGenerate.start` | `{session, model, prompt?, conversationId?, regenerateId?, edited?, images?}` | `{id, conversationId, messageId}`：同 `ai.compose`，`prompt` 可空（留空直接生成） |
| `aiGenerate.cancel` | `{session, id}` | —：停止一轮 |
| `aiGenerate.apply` | `{session, id}` | —：把这一轮的结果交给调用方 `onApply`；没有内容或 `onApply` 失败时报错，原生弹窗保留；提示由网页给 |
| `aiGenerate.close` | `{session}` | —：弹窗关了，停掉还在生成的并丢掉请求 |

事件 `aiGenerate.update`：`{session, id, status, process, blocks, error?}`，`blocks` 为展示文字（调用方 `onRender`，没有时为原文）转成的块结构，`process` 同 `ai.compose` 的执行过程。

## 新建项目（projectAdd）

网页命令 `project.add`（应用页「创建项目」、项目列表「+」等）在 App 竖屏时改开原生弹窗 `projectAdd`（透明页，下面仍是网页）。表单在原生，网页端 `resources/web/src/shared-webview/project-add.ts`。

| method | params | 返回 |
|---|---|---|
| `projectAdd.init` | — | `{templates, ai}`：任务列表模板 `[{name, columns}]`（不含空白模板，原生自己放最前）；`ai` 为 AI 可用 |
| `projectAdd.submit` | `{name, columns, flow}` | `{projectId, msg}`：`columns` 为列表名数组（空为空白模板），`flow` 为是否开启工作流；建好后网页存进项目列表，失败抛服务器提示 |
| `projectAdd.open` | `{projectId}` | —：网页打开项目页（原生弹窗收起后调） |
| `projectAdd.aiModels` | — | 同 `ai.composeModels` |
| `projectAdd.ai` | `{model, prompt?, name, columns, conversationId?, regenerateId?, edited?, images?}` | `{id, conversationId, messageId}`：按要求与已填的名称、列表生成（提示词同网页）；`prompt` 可空 |
| `projectAdd.aiCancel` | `{id}` | — |

事件 `projectAdd.ai`：`{id, status, process, name, columns, error?}`，生成中为已写出的名称与列表；完成时解析不了改为 `status: 'error'`。

## 任务（task）

| method | params | 返回 |
|---|---|---|
| `task.open` | `{id}` | —：打开任务详情，走网页 `openTask`（竖屏为原生任务页，见「打开原生页」；横屏为网页任务弹窗） |
| `task.watch` | `{session, id}` | `{taskId, focusId, receive, userId, language, defaultTime, colorList, handoff, task, content, users}`：订阅任务详情。`id` 为子任务时改订它的主任务，`focusId` 为该子任务（否则 0）；`receive` 为要弹出领取（网页刚点了「领取任务」）；`language` 为日历用的语言；`defaultTime` 为系统设置的默认开始、结束时刻（如 `['09:00', '18:00']`）；`colorList` 为可选任务颜色 `[{name, value, swatch}]`（`value` 存进任务 `color`，空为默认）；`handoff` 为系统开启了任务流转（有「流转」记录与指派）；`task` 为 null 表示任务已不在；`content` 为描述的块结构（同消息体 `blocks`，待办项带 `index`），null 表示还没取回。先回缓存，再取最新数据，变化经事件 `task.update` 推送；取不到任务时抛错（服务器提示） |
| `task.unwatch` | `{session}` | — |
| `task.refresh` | `{session}` | `true`：下拉刷新，重新取任务及描述、附件、子任务、关联任务，变化经事件 `task.update` 推送；取不到任务时抛错 |
| `task.statusMenu` | `{id}` | 有工作流时 `{flow, current}`（`current` 为 0 表示没有），否则 `{complete}` |
| `task.setStatus` | `{id, flowItemId?, complete?}` | `{msg}`；有多个结束（或开始）状态时 `{choose}`，选一个后带上 `flowItemId` 与 `complete` 再调用 |
| `task.update` | `{id, name?, color?}` | `{msg}`：改名、改颜色 |
| `task.setTimes` | `{id, start, end, desc?, confirmed?}` | `{msg}`，或需要确认时 `{confirm: {title, content}}`（原生弹确认后带 `confirmed: true` 再调用）；时间为毫秒时间戳，0 为清除 |
| `task.receive` | `{id, start, end, confirmed?}` | 同 `task.setTimes`：领取任务（自己成为负责人并设计划时间） |
| `task.archive` | `{id, restore}` | `{msg}`：归档（仅已完成的任务）/ 还原归档 |
| `task.remove` | `{id}` | `{msg}` |
| `task.upgrade` | `{id}` | `{msg}`：子任务升级为主任务 |
| `task.favorited` | `{id}` | 是否已收藏 |
| `task.favorite` | `{id}` | `{favorited, msg}`：切换收藏 |
| `task.editorPage` | `{id}` | `{page, html, base}`：描述编辑页（第二个 WebView 以 `base` 为 baseUrl 加载 `page`，脚本见网页端 `resources/web/src/editor-page/task.ts`，`base` 为服务器站点，描述里的相对地址按它解析）与要编辑的描述原文；`id` 为 0 时是新建任务，`html` 为空，原文由原生自带 |
| `task.saveContent` | `{id, content}` | `{msg}`：保存描述 HTML，成功后同步内容缓存（订阅中的原生页经 `task.update` 更新） |
| `task.check` | `{id, index, checked}` | `{msg}`：勾选 / 取消描述里的待办，`index` 为块结构里待办项的 `index` |
| `task.contentHistory` | `{id, page}` | `{list: [{id, createdAt, desc, userid}], users, hasMore}`：描述历史版本，新的在前，第一页第一条为当前版本 |
| `task.contentVersion` | `{id, historyId}` | 某个历史版本的描述块结构 |
| `task.tags` | `{id}` | `[{name, desc, color}]`：任务所在项目的标签 |
| `task.saveTag` | `{id, name, desc?, color}` | `{tag: {name, desc, color}, msg}`：新建项目标签 |
| `task.exampleTags` | — | `[{name, desc, color}]`：新建标签可用的示例标签 |
| `task.setTags` | `{id, tags}` | `{msg}`：`tags` 为 `[{name, color}]`，按名称识别 |
| `task.priorities` | — | `[{level, name, color, days, isDefault}]`：系统设置的优先级；`days` 为新建任务选它时自动设的计划天数（0 为不限时），`isDefault` 为新建任务的默认项 |
| `task.setPriority` | `{id, level}` | `{msg}` |
| `task.members` | `{id?, projectId?}` | `[{userid, nickname, userimg, bot, ai, online, key}]`：任务所在项目（传 `projectId` 时为该项目，移动、复制选人用；新建任务只传 `projectId`）的成员（选负责人、协助人员、可见成员用），`ai` 为 AI 员工，`key` 为搜索用的昵称、邮箱、拼音 |
| `task.setOwners` | `{id, owners}` | `{msg}`：空数组为清空负责人 |
| `task.setAssists` | `{id, assists}` | `{msg}`：空数组为清空协助人员 |
| `task.assignEmployee` | `{id, employee}` | `{msg}`：把任务交给 AI 员工（`employee` 为 `task.employee.options` 里的 userid）；任务页须在订阅中，结果随 `task.update` 推送 |
| `task.reviewEmployee` | `{id, action, feedback?}` | `{msg}`：审阅交给员工的任务，`action` 为 `approve` 通过 / `revise` 再改改（`feedback` 必填，员工按意见重做）/ `retry` 重试（没做成时） |
| `task.recallEmployee` | `{id}` | `{msg}`：收回交给员工的任务，员工停止干活并退出讨论区 |
| `task.setVisibility` | `{id, visibility, users?}` | `{msg}`：1 项目人员 / 2 任务人员 / 3 指定成员（`users` 为指定的人） |
| `task.setLoop` | `{id, loop}` | `{msg}`：`never` / `day` / `weekdays` / `week` / `twoweeks` / `month` / `year`，或每几天（数字字符串） |
| `task.conflicts` | `{id, start, end}` | `{list: [{userid, projects: [{name, tasks: [{id, name, startAt, endAt}]}]}], users}`：负责人在这段时间里已有的其他任务，`list` 为空即没有冲突 |
| `task.fileUrl` | `{id}` | `{url, name}`：附件（`id` 为附件 id）的下载地址，已带身份 |
| `task.openFile` | `{id}` | —：用网页的文件预览页打开附件 |
| `task.deleteFile` | `{id}` | 是否成功：先从附件列表移除，失败时重新取回 |
| `task.uploadTarget` | `{id}` | 同 `msg.uploadTarget`：上传附件即往任务对话发文件消息，任务还没有对话时先创建 |
| `task.fileSent` | `{data}` | —：原生上传成功后把接口返回的消息存入网页缓存（附件随之刷新） |
| `task.dialog` | `{id}` | `{dialogId}`：任务对话，还没有时先创建（讨论栏进会话页用） |
| `task.discussion` | `{id}` | `{list, users}`：任务对话最新的 3 条消息（不含系统消息，按时间先后；还没有对话时为空，不创建对话）。`list` 每条 `{id, userid, at, body}`，`body` 同「消息体」；`users` 为发送人及消息里引用到的成员 |
| `task.logs` | `{id, page}` | `{list, users, hasMore}`：任务动态（新的在前，每页 10 条）。`list` 每条 `{id, userid, at, detail, changes, historyId, subtask, resetTo}`：`userid` 0 为系统；`changes` 为变化的各项 `{type: 'value', text} \| {type: 'tags', tags: [{name, color}]} \| {type: 'users', ids, names}`（两项为前后值，更多项并列）；`historyId` 为修改描述时的历史版本（0 为没有）；`subtask` 为关联的子任务 `{id, name}` 或 null；`resetTo` 为可重置回的工作流状态名（空为不可重置）；`users` 为记录里出现的成员 |
| `task.resetFromLog` | `{logId}` | `{msg}`：按动态把工作流状态重置回当时 |
| `task.handoffs` | `{id, beforeId}` | `{list, users, hasMore, canAssign}`：流转记录（新的在前，每页 10 条），`beforeId` 为已加载的最后一条（0 为第一页）。`list` 每条 `{id, userid, at, label, owners, flow, states, note}`：`label` 为来源（已翻译）；`owners` 为负责人变化 `{before, after}`（`before` 为 null 即新建时）或 null；`flow` 为状态变化 `[前, 后]` 或 null；`states` 为完成、归档的变化（已翻译）；`note` 为留言。`canAssign` 为可以指派 |
| `task.handoffOptions` | `{id}` | `{owners, protected, members, noteRequired, version}`：指派负责人的选项。`protected` 为管理范围外不可移除的负责人；`members` 为可选成员（含当前负责人，结构同 `dialog.members` 的成员）；`version` 为并发校验值，指派时带回 |
| `task.assign` | `{id, owners, version, note}` | `{msg}`：指派负责人，`owners` 为完整的目标负责人（含不可移除的） |
| `task.addSub` | `{id, name}` | `{id}`：添加子任务，返回新子任务 id |
| `task.removeRelated` | `{id, relatedId}` | 是否成功：解除与关联任务的关联 |
| `task.send` | `{id, targets, message, aiNew?, aiUserids}` | `{msg}`：发送任务到会话，`targets` 同 `msg.forward`（`u:用户id` / `d:会话id`），`message` 为附言；`aiNew`、`aiUserids` 同 `msg.forward` |
| `file.send` | `{fileId, targets, message}` | `{msg}`：发送文件到会话，`targets`、`message` 同 `task.send`；失败抛服务器提示 |
| `report.share` | `{ids, targets, message}` | `{msg, dialogId}`：分享工作报告到会话，`ids` 为报告 id 数组；`dialogId` 为最后发到的会话，原生弹窗收起后打开它 |
| `task.moveFlow` | `{id, projectId}` | `[{id, name, color, status}]`：目标项目的工作流状态，没有工作流时为空 |
| `task.move` | `{id, copy, projectId, columnId, flowItemId, complete?, owners, assists}` | `{msg}`：移动（`copy` 为复制）任务；目标项目有工作流时 `flowItemId` 必填，没有时 `complete` 改完成 / 未完成，不传为不变 |
| `taskAdd.init` | `{projectId?, columnId?}`（网页入口带来的项目 / 列表，有效时优先） | `{place, userId, users, defaultTime, language, ai}`：新建任务的默认值。`place` 为 `{projectId, projectName, columnId, columnName}`（当前项目 → 上次新建用的 → 第一个项目，列表为上次用的 → 第一个），没有项目时为 null；`users` 为自己（结构同 `task.members`）；`defaultTime`、`language` 同 `task.watch`；`ai` 为能否用 AI 生成（同网页显示 AI 入口的条件） |
| `taskAdd.places` | — | `{projects, recent}`：新建任务可放、移动 / 复制任务可去的项目与列表。`projects` 每个 `{id, name, columns}`（`columns` 为 `[{id, name}]`，不含部门只读项目）；`recent` 为最近用过的 `[{projectId, columnId}]`（新的在前，最多 3 个，`taskAdd.submit` 成功时记入） |
| `taskAdd.templates` | `{projectId}` | `{list, more, defaultId}`：名称下一排的模板，本项目有模板时列全部，否则其他项目使用最多的前 3 个（项目关闭共享模板时只列本项目的）。`list` 每条 `{id, name, title, content, projectId, projectName}`（`title` 填名称、`content` 为描述 HTML）；`more` 为还有没列出的（显示「更多」）；`defaultId` 为本项目的默认模板（0 为没有） |
| `taskAdd.searchTemplates` | `{projectId, keyword, page}` | `{list, hasMore}`：「更多」里搜索可用模板，`page` 从 1 开始，每页 20 个 |
| `taskAdd.conflicts` | `{owners, start, end}` | 同 `task.conflicts`：这些负责人在这段时间里已有的任务 |
| `taskAdd.submit` | `{projectId, columnId, name, content?, owners?, assists?, start?, end?, priority?, visibility?, visibilityUsers?, subtasks?, templateId?}` | `{msg, id}`：添加任务，成功后记住本次的项目与列表。`priority` 为优先级 `level`（0 为不设）；`visibility` 1 / 2 / 3 同 `task.setVisibility`（3 时 `visibilityUsers` 为指定的人）；`subtasks` 每条 `{name, owner, start, end}`（`owner` 0 为不设，没有时间时跟主任务）；`templateId` 为用了的模板（统计使用次数，0 为没用） |
| `taskAdd.aiModels` | — | 同 `ai.composeModels`：可选模型与上次用的 |
| `taskAdd.ai` | `{prompt, model, name, content, templateId, hasOwner, hasTimes, priorityName, projectName, columnName, subtasks, conversationId?, regenerateId?, edited?, images?}` | `{id, conversationId, messageId}`（追问、重新生成、图片同 `ai.compose`）：按要求与表单上已填的内容生成标题、描述与子任务（提示词与背景同网页 TaskAdd），内容经事件 `taskAdd.ai` 推送。`prompt` 可空（名称、描述至少有一个时按已填的内容直接生成）；`content` 为描述 HTML；`subtasks` 为已有子任务的名称 |
| `taskAdd.aiCancel` | `{id}` | — |

网页端 `utils/sharedWebViewTaskSession.js`（订阅）、`utils/sharedWebViewTaskOps.js`（操作）、`utils/sharedWebViewTaskProps.js`（属性）、`utils/sharedWebViewTaskContent.js`（描述）、`utils/sharedWebViewTaskItems.js`（附件、子任务、关联任务）、`utils/sharedWebViewTaskMove.js`（发送、移动、复制）、`utils/sharedWebViewTaskLogs.js`（动态、流转、指派）与 `utils/sharedWebViewTaskAdd.js`（新建任务 `taskAdd.*`）。事件 `taskAdd.ai`：`{id, status, process, title, blocks, subtasks, content?, error?}`，`status`、`process` 同 `ai.compose`；生成中推送已写出的标题、描述（`blocks` 块结构，预览用）与写完的子任务名称，完成或停止时另带 `content`（描述 HTML，应用时填进描述）；结果不是约定的 JSON 时 `status` 为 `error`。事件 `task.receive`：`{session}`，已打开的原生页里网页点了「领取任务」，要弹出领取。事件 `task.update`：`{session, task?, content?, users?, error?}`，只带变化的部分；`task` 每次整份推送（为 null 表示被删除），`users` 为任务里用到的成员（负责人、协助人、可见成员、附件上传人、子任务负责人）中变化或新取回的；`error` 为打开后刷新失败。

`task` 字段（时间均为毫秒时间戳，0 为未设置）：`id`、`name`、`projectId`、`projectName`、`columnId`、`columnName`、`color`、`completeAt`、`archivedAt`、`startAt`、`endAt`、`flow {id, name, color, status}|null`、`priority {name, color, level}|null`、`tags [{name, color}]`、`owners`、`assists`（userid 数组）、`visibility`（1 项目人员 / 2 任务人员 / 3 指定成员）、`visibilityUsers`、`loop`（空为不重复）、`loopAt`、`msgNum`、`dialogId`、`fileNum`、`readonly`（部门只读）、`projectInvalid`（`deleted` / `archived` / 空）、`files [{id, name, ext, size, path, thumb, userid, createdAt}]`（新的在前）、`subtasks [{id, name, completeAt, startAt, endAt, flow, owners}]`、`related [{id, name, projectId, projectName, columnName, completeAt, archivedAt, flow, mention, mentionedBy}]`、`employee {assignment, options}`（交给 AI 员工：`assignment` 为 `{userid, name, avatar, assigner, status, error}`，没交时为 null，`assigner` 为指派人，`status` 为 `working` 干活中 / `review` 待审阅 / `help` 需要帮助 / `failed` 没做成，`error` 为没做成的原因；`options` 为能交给的员工 `[{userid, name, avatar}]`，已有指派、不能交（子任务、已完成、没有修改权限、没装 AI 应用）时为空；网页收到 `aiTask` 推送就地更新）。

## 会话信息与成员（dialog.info / group.*）

网页端 `utils/sharedWebViewDialogInfo.js`。改设置的方法统一返回 `{info, msg?}`：`info` 为改完后的 `dialog.info`，`msg` 为后端提示。

`dialog.info` `{dialogId}` 返回：
- `id`、`me`（当前用户）、`type`、`groupType`、`name`、`avatar`（单聊为对方头像）、`peer {userid, bot, ai, tags}`（仅单聊；`ai` 为 AI 员工；`tags` 为网页资料缓存里的个性标签，格式同 `user.tags` 的列表项，没缓存过为空，原生页先显示再经 `user.tags` 刷新）
- `people`、`ownerId`、`deputyIds`
- `mediaTypes`（有内容的媒体分类，见 `dialog.media`）、`linked`（项目群 / 任务群 / OKR 群关联的对象：`project / task / okr`，没有为空）、`language`（图片预览的界面语言）
- `top`、`silence`、`silenceLocked`（系统群不能免打扰）、`unread`、`color`、`colors`（可选颜色 `{value, name, primary?}`）
- `can`：`avatar`、`rename`、`addMember`、`manageDeputy`、`transfer`、`disband`、`exit`、`report`、`anon`、`createGroup`、`editBot`、`editPrompt`。权限由网页按后端规则算好，原生只照着显示

| method | params | 返回 |
|---|---|---|
| `dialog.setTop` | `{dialogId}` | `{info, msg}`：切换置顶 |
| `dialog.setSilence` | `{dialogId, silence}` | `{info, msg}` |
| `dialog.setColor` | `{dialogId, color}` | `{info, msg}`：空字符串为默认 |
| `dialog.markUnread` | `{dialogId}` | `{info, msg}`：已读未读互换 |
| `dialog.media` | `{dialogId, type, prevId?}` | `{list, prevId, language}`：`type` 取 `image / file / link / tag / todo`；`list` 项 `{id, time, text, images:[{src, url}], file?:{name, size}, href?}` |
| `dialog.openFile` | `{id, name, size}` | 打开网页文件页（长按「在线预览」） |
| `dialog.fileUrl` | `{id}` | `{url}`：文件消息的下载地址（带身份），不依赖会话页；合并转发、聊天内容里的文件下载后用系统打开 |
| `dialog.openLinked` | `{dialogId}` | `{leave}`：打开关联的项目、任务或 OKR（与网页标题下的入口一致）。项目页与 OKR 微应用在原生页上面叠一层 H5 打开（见「叠层打开网页内容」），任务开原生任务页，`leave` 都为 false |
| `dialog.tel` | `{dialogId}` | `{tel}`：取对方电话，后端在会话里留一条提示 |
| `dialog.reportImage` | `{image64}` 等上传参数 | `{path}`：上传举报图片 |
| `dialog.report` | `{dialogId, type, reason, paths}` | `true` |
| `dialog.sendAnon` | `{userid, text}` | `{msg}` |
| `dialog.searchMsgs` | `{dialogId, key}` | `[{id, userid, nickname, userimg, bot, text, time}]`：文本消息搜索，最多 50 条 |
| `dialog.hide` | `{dialogId}` | `true`：不显示该会话（置顶的不能隐藏，原生不给入口） |
| `group.rename` | `{dialogId, name}` | `{info, msg}` |
| `group.setAvatar` | `{dialogId, image64}` | `{info, msg}`：网页上传后设为群头像，超时放宽到 60 秒 |
| `group.members` | `{dialogId}` | `[{userid, nickname, userimg, bot, ai, online, role, key}]`：群主、副群主在前；`ai` 为 AI 员工（标签显示「AI 员工」）；`role` 为 `owner` / `deputy` / 空；`key` 为搜索用的昵称、邮箱、拼音 |
| `group.addMembers` | `{dialogId, userids}` | `{msg}` |
| `group.removeMember` | `{dialogId, userid}` | `{msg}` |
| `group.setDeputy` | `{dialogId, userid, deputy}` | `{info, msg}` |
| `group.transfer` | `{dialogId, userid}` | `{info, msg}` |
| `group.exit` | `{dialogId}` | `{msg}`：网页同时移除该会话 |
| `group.disband` | `{dialogId}` | `{msg}`：同上 |

## 用户资料（user.*）

| 方法 | 参数 | 返回 |
|---|---|---|
| `user.profile` | `{userid}` | 基本资料（网页缓存里有就不请求）：`nickname`、`userimg`、`bot`、`ai`（AI 员工）、`online`、`profession`、`department`、`email`、`tel`、`self`、`chat`（能否与其聊天）、`language` |
| `user.profileMore` | `{userid}` | 要另外请求的部分：`birthday`、`introduction`、`tags`、`tagTotal`、`groups`（共同群组数）、`works`（能否看其项目与任务）；资料页先显示基本资料，这部分到了再补上 |
| `user.tags` / `user.tagAdd` / `user.tagUpdate` / `user.tagDelete` / `user.tagRecognize` | `{userid, name?, tagId?}` | `{list, total, msg}`：都回完整列表，同时更新网页资料缓存 |
| `user.groups` | `{userid, page}` | `{list, hasMore}` |
| `user.workCounts` | `{userid, owner}` | `{project, todo, done}`；`owner` 为 1 负责、0 协作、null 全部（只影响任务数） |
| `user.workProjects` | `{userid, page}` | `{list, hasMore}`，项为 `{id, name, role, taskDone, taskTotal}`，`role` 为 `owner / deputy / member` |
| `user.workTasks` | `{userid, done, owner, page}` | `{list, hasMore}`，项为 `{id, name, complete, flowName, flowStatus, flowColor, owner, project, end, overdue}` |
| `user.openProject` | `{projectId}` | `{leave: false}`：项目页叠一层 H5 打开 |
| `user.openDialog` | `{dialogId}` | 打开会话，原生再开一层会话页 |
| `user.createGroup` | `{userids, name?, image64?}` | `{dialogId, msg}`：直接建群（自己总在群里，头像为带前缀的 base64，带头像时超时放宽到 60s），原生在建群弹窗滑出后用 `user.openDialog` 打开 |
| `user.self` | — | `{userid, nickname, userimg, bot}`：自己的基本信息（取不到为 `null`）；建群弹窗把自己排在成员第一位 |
| `user.basics` | `{userids}` | `[{userid, nickname, userimg, bot}]`：一组用户的基本信息（没缓存的向服务器取），取不到的不返回；网页「创建群组」预选的成员、「发起会议」默认邀请的人用 |
| `user.meetingStart` | `{name, userids, tracks}` | `true`：网页「发起会议」开的原生新会议弹窗点开始，参数同 `dialog.meetingStart`，不需要会话 |
| `user.meetingJoin` | `{meetingid, tracks}` | `true`：网页「加入会议」开的原生弹窗点加入，参数同 `dialog.meetingJoin`，不需要会话 |
| `user.meetingInvite` | `{meetingid, userids}` | 成功提示：原生会议页「邀请」选好的人，经会议机器人发会议卡片（最多 20 人，网页同时存下发出的消息） |
| `user.meetingLink` | `{meetingid}` | 会议邀请链接：原生会议页「邀请」里的「复制链接」 |

## 人员选择（picker.*）

人员选择页（`src/features/user/UserPicker.tsx`，建群、邀请开会、群里加人、转发、发送任务、网页选择会员共用）的数据，与网页 UserSelect 同一套来源（网页端 `resources/web/src/shared-webview/user-picker.ts`）。列表里的人都是 `{userid, nickname, userimg, bot, ai, sub, az, self}`：`ai` 为 AI 机器人，`sub` 为部门（多个用 · 连接，没有时为职位或邮箱），`az` 为拼音首字母（全部成员按它分组），`self` 为自己（原生锁定显示为已选，不计数、不交回）；App 隐藏 AI 时不含 AI 机器人；`humans` 为真时不含机器人。

| 方法 | 参数 | 返回 |
|---|---|---|
| `picker.recents` | `{humans, target}` | 最近联系，按置顶、待办、最近消息排序；`target` 为 `users`（只列单聊对象）、`dialogs`（转发、发送任务选会话，群也列出）、`groups`（只列群，群投票 / 群接龙选群）；群为 `{dialogId, name, avatar, groupType, people, match}`（`match` 为原生搜群用的名字与拼音，小写） |
| `picker.sources` | — | `{total, departments, projects}`：`total` 为全部成员数（在职、不含机器人，与 `picker.members` 同口径，同网页）；`departments` 为深度优先的扁平列表 `{id, name, level, count, ids}`（`count`、`ids` 含下级部门，没分部门的人在最后的「默认部门」，`id` 为 0）；`projects` 为我参与的团队项目 `{id, name, userids}` |
| `picker.members` | `{departments?, projectId?, scope?, page}` | `{list, page, last, total}`：按拼音排序，每页 100 人，不含机器人（同网页，机器人只在搜索和最近里出现）；`departments` 为部门 ID 数组（含下级）；`scope` 为网页选择会员的选人范围 `{projectId?, noProjectId?, dialogId?}`（见下「网页选择会员」）；都不给为全部成员 |
| `picker.search` | `{key, humans, showDisable?, scope?}` | 按名字、邮箱、拼音、职位搜成员，最多 50 人；`showDisable` 为真时含离职成员；`scope` 同 `picker.members`，不给为全部成员 |

### 网页选择会员（userSelect.*）

网页 `UserSelect` / `UserSelectModal`（项目成员、负责人、协助人、审批人、可见范围等所有网页选人入口）在 App 竖屏时改开原生页 `userSelect`（透明页，下面仍是网页），用同一个人员选择页。选项与已选值按打开时的 `session` 存在网页（`resources/web/src/shared-webview/user-select.ts`），确定后网页照常走 `beforeSubmit`、更新值、触发 submit。选项键：成员 `u:用户id`，群 `d:会话id`。

| 方法 | 参数 | 返回 |
|---|---|---|
| `userSelect.init` | `{session}` | `{title, max, target, humans, showDisable, selectAll, scope, locked, disabled, initial}`：`max` 为 0 不限；`target` 同 `picker.recents`；`scope` 为指定名单时是成员数组（原生不翻来源页，直接列这些人、本地过滤），为项目 / 会话范围时是 `{projectId?, noProjectId?, dialogId?}`（原生只列范围内成员，搜索也带上），都没有为 null；`locked` 为不可取消的选项键（锁标、点了提示不可取消）；`disabled` 为不能选的用户 id（灰显）；`initial` 为已选的成员 / 群（同 `picker.recents` 的格式）。不锁定自己 |
| `userSelect.submit` | `{session, keys}` | `boolean`：`keys` 为已选选项键；false（网页 `beforeSubmit` 不通过，网页自己提示）时原生页不关 |
| `userSelect.close` | `{session}` | —：原生页关了（确定或取消），网页收起选人状态 |

## 机器人（bot.*）

| 方法 | 参数 | 返回 |
|---|---|---|
| `bot.info` / `bot.save` | `{dialogId, ...改动字段}` | 资料与可选事件；保存只传改动的字段，带头像时超时放宽到 60s |
| `bot.prompt` / `bot.savePrompt` | `{dialogId, value?}` | 当前会话的 AI 提示词 |

入口由 `dialog.info` 的 `can.editBot`、`can.editPrompt` 决定。

## 链接（dialog.openLink）

`dialog.openLink` `{href}` 返回 `{leave, toast?, external?, file?}`：原生页里点的链接都先交给它（`openHref`）。处理 `dootask://` 链接（link、task、project、file、contact、message），以及 AI 建议的采纳 / 忽略按钮（`dootask://ai-apply/...`、`dootask://ai-dismiss/...`，在网页执行完，`toast` 为成功提示，失败走错误）。网页页面（项目、文件、日历、设置等）叠一层 H5 打开，`leave` 为 false；只有目的地是主页面底栏那几页（仪表盘、消息、应用、项目列表）时网页跳主页面路由，`leave` 为 true，原生页要退出才看得到。`dootask://file/<分享码>` 指向上传的文件时 `file` 为 `{id, url, name, size}`，原生下载后用系统打开；在线文档（没有文件实体）网页用单文件页打开，`file` 为 null。本站会议链接（`/meeting/<频道ID>/<分享码>`）开原生加入会议弹窗；其他网址 `external` 为 true，`http(s)://` 由原生用应用内浏览器（`expo-web-browser`，iOS SafariViewController / Android Custom Tabs）打开，其余协议交给系统（网页不可用时同样直接打开）。

`dialog.openMicroApp` `{config}` 返回 `{leave: false}`：用富文本 `run.app` 的配置打开微应用，叠一层 H5 显示；未安装时以「应用未安装」失败，由原生提示。

## 应用条（microApp.*）

应用页胶囊「···」顶部的应用条，列表规则同网页（网页 `microapp/switcher.ts`：正在运行的在前、再补最近打开的，不含当前应用，最多 20 个）。

| 方法 | 参数 | 返回 |
|---|---|---|
| `microApp.switcher` | `{current, running: [{name, title, lastOpenAt}]}` | `[{name, id, key, title, icon, running}]`；`running` 为原生这边打开着的应用（后台的、页面栈里的） |
| `microApp.open` | `{id, key}` | `true`；网页照常打开应用，经 `openMicroApp` 消息回到原生。正在运行的原生自己切回，不调这个 |

## 叠层打开网页内容

原生页里打开网页内容时，网页在 park 上的 WebView 里把内容打开，壳在原生页上面推入一层 H5（`/web-layer`），原生页不退出；这一层返回到底时退回原生页。网页端入口 `shellOpenLayer(open, {overlay})`、`shellOpenRoute(route)`。

| 消息（网页 → 壳） | 说明 |
|---|---|
| `{type: 'openLayer', token, history, dialogId, taskId, microApps, overlay}` | 壳立即记下新层（之后的 `state` 回报记到新层上），等同一 `token` 的 `ready` 再推入层页面，1.5 秒没等到也推 |
| `{type: 'ready', token, cancel}` | 内容已打开并绘制。`cancel` 为 true 时（微应用没打开，如外链类应用另开了窗口）壳撤掉新层不推入，网页自己恢复下层状态 |

- 新层以当前路由为底，先关掉下层打开的微应用（下层记录不变，返回时按记录重新打开）
- `overlay` 层为微应用叠的：微应用全部关掉（返回键、胶囊关闭按钮）且层内无历史、无会话 / 任务时壳自动退出这一层
- iOS 侧滑：`overlay` 层只开着自己那个微应用也算到底，由原生侧滑直接退出本层（不经微应用的关闭前确认）；Android 返回键经网页，会走关闭前确认
- 层状态里的 `microApps` 为打开的微应用名称，换层时 `__shellNavigate` 按它开关微应用（`observeMicroApp:restore`）

## 打开原生页

网页 `openDialog` / `openTask` 在以下条件都满足时，交给原生页打开，不再打开网页会话窗口 / 任务弹窗：
- App 竖屏
- 安装包声明了对应的原生页（`__shellSetup` 的 `nativePages` 含 `dialog` / `task`）

会话页路由参数 `{dialogId, msgId}`：`msgId` 为要定位的消息（搜索结果、消息链接、推送），没有时为 0。
任务页路由参数 `{taskId}`：可为子任务 id，原生页经 `task.watch` 换成主任务并定位到该子任务。

同样条件下（竖屏、`nativePages` 含对应名称）网页其他入口也改开原生页：
| 网页入口 | 原生页 | 参数 |
|---|---|---|
| 「添加任务」（命令 `task.add`：应用页、项目页、日历、加号菜单等） | `taskQuickAdd` → `/task-quick-add`（新建任务小窗，「展开」换成 `/task-add`）；原生没有小窗时退回 `taskAdd` → `/task-add` | `{preset}` |
| 点头像、通讯录长按「查看详情」（`openUser` 事件，网页资料弹窗 `UserDetail`） | `userProfile` → `/user-profile` | `{userid}` |
| 「创建群组」（加号菜单、应用页、通讯录长按、网页资料弹窗；`createGroup` 事件） | `groupCreate` → `/group-create` | `{userids}`：预选成员，逗号分隔，不含自己；原生用 `user.basics` 取资料 |
| 应用页「群投票」「群接龙」 | `groupPick` → `/group-pick` | `{compose}`：`compose` 为 `vote` / `wordChain`；原生选人器只选群（`target: groups`，单选），选好后换成 `/dialog` `{dialogId, compose}`，会话载入后直接弹出发起投票 / 接龙（不是群或不能发言时不弹；会话页已在栈顶时就地弹出），取消直接退回 |
| 任务长按菜单「移动」「复制」（看板、列表、仪表盘等，`TaskOperation`） | `taskMove` → `/task-move` | `{taskId, copy}`：`copy` 为 1 时是复制；任务经首屏数据带来（`toNativeTask` 同 `task.watch` 的 `task`），没带到直接退回 |
| 任务长按菜单「发送」 | `taskSend` → `/task-send` | `{taskId}`：发送走 `task.send` |
| 「新建项目」（命令 `project.add`：应用页、项目列表「+」等） | `projectAdd` → `/project-add` | —：见「新建项目」 |
| 网页所有选择会员（`UserSelect` / `UserSelectModal`：项目成员、负责人、协助人、审批人、可见范围等） | `userSelect` → `/user-select` | `{session}`：见「网页选择会员」 |
| 文件长按菜单「发送」（文件页） | `fileSend` → `/file-send` | `{fileId, name}`：`name` 为文件全名（确认时显示）；发送走 `file.send` |
| 工作报告「收到的汇报」批量「分享到消息」 | `reportShare` → `/report-share` | `{ids, titles}`：`ids` 逗号分隔，`titles` 换行分隔（确认时显示）；分享走 `report.share`，弹窗收起后打开最后发到的会话 |
| 「新会议」（加号菜单、应用页、通讯录长按「发起会议」；不在会话里发起的才改） | `meetingCreate` → `/meeting-create` | `{self, userids}`：自己与默认邀请的人（逗号分隔，不含自己）；开始走 `user.meetingStart` |
| 「加入会议」（加号菜单、应用页、本站会议链接） | `meetingJoin` → `/meeting-join` | `{meetingid?}`：会议链接带来的频道 ID（只读显示），没有时在弹窗里填；加入走 `user.meetingJoin` |
| AI 助手（`ai.open`：浮动按钮、搜索里「继续问」、微应用 `openAIAssistantGlobal`） | `aiAssistant` → `/ai-assistant` | `{sessionId?}`：要打开的历史分段，没有时进入当前分段 |
| AI 生成（`ai.assistant` 生成类：新建项目、汇报整理与分析、微应用） | `aiGenerate` → `/ai-generate` | `{session}`：见「AI 生成弹窗」 |

`/group-create`、`/project-add`、`/task-quick-add`、`/group-pick`、`/user-select`、`/file-send`、`/report-share`、`/task-move`、`/task-send`、`/meeting-create`、`/meeting-join` 是透明页，只有底部弹窗，下面露出网页，不盖 WebView。

### 首屏数据 `preload`

`openNative` 消息可带 `preload`：网页缓存里现成的首屏数据，原生页挂载时直接用来渲染第一帧，不必等一次通道往返（入场动画期间就有内容）。网页用 `registerShellPreload(name, build)` 按原生页登记，`build(params)` 返回 null 表示缓存里没有，原生页照常等数据、先显示占位。
- 原生端只留最近一次打开带来的那份，由页面按名称与参数取走（`takeNativePreload`），取一次即清
- 页面之后照常订阅（`task.watch` / `dialog.open`），返回的数据替换首屏数据

| 原生页 | `preload` |
|---|---|
| `task` | 同 `task.watch` 的返回（不含 `receive`）；任务与主任务都在缓存里才有 |
| `dialog` | 同 `dialog.open` 的返回；有 `msgId`（要定位消息）时不带 |
| `userProfile` | `{userid, nickname, userimg, bot}`：头像、名字先显示。原生页之间打开资料页时由原生自己带上 |

## 原生页盖住时 WebView 冻结

WebView 所在的 H5 层被原生页盖住后，页面脱离窗口：
- Android：WebView 停止运行，通道也随之失效
- iOS：不再绘制（requestAnimationFrame 不触发）、计时器被限流、网页进程可能被挂起，AI 流式回复卡住后一下子冒出来

处理方式：
- 原生页入场时调用 `coverTopLayer()`（`useCoverTopLayer` hook），WebView 挪到 park 宿主，保持在窗口里继续运行。Android 在入场动画结束后挪；iOS 在动画开始时挪，因为动画结束后下层已移出窗口、截不到图
- 从 H5 层挪走时原生在原位贴截图，出场动画与 iOS 侧滑返回期间下层不露空
- 原生页出场前（`beforeRemove`）挪回 H5 层
- 判断 WebView 该在哪个宿主时（`targetHostId()`），只要有覆盖记录的层数等于当前 H5 层数，就停在 park
