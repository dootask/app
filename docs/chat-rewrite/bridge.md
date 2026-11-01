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
| `dialog.open` | `{session, dialogId}` | `{userId, language, dialog, users, msgs, draft, emojis}`：缓存里已有的数据，立即可显示；`language` 为网页当前语言（App 语言代码）；`draft` 为网页里的草稿（`Compose`）；`emojis` 为长按菜单的快捷表情（最近用过的 3 个在前，与网页一致） |
| `dialog.close` | `{session}` | — |
| `dialog.loadEarlier` | `{session, prevId}` | —（数据经 `dialog.update` 到达，应答在其后） |
| `dialog.loadNewer` | `{session, nextId}` | 同上，取更新的一页（看跳转后的历史段时） |
| `dialog.loadAround` | `{session, id}` | `boolean` 是否取到目标（已删除的取不到）；目标前后的一页，数据同上 |
| `dialog.read` | `{session, ids}` | — |
| `dialog.members` | `{session}` | `Member[]`：会话成员（@ 候选），顺带更新会话人数 |
| `dialog.saveDraft` | `{session, text, mentions}` | —：存为网页草稿（与网页输入框共用），空文本即清空 |
| `msg.sendText` | `{session, text, mentions, format?, silence?, replyId?, updateId?}` | `{update}`：发送或编辑成功后的差量 |
| `msg.editContent` | `{session, id}` | `{text, mentions, md}`：编辑时放进输入栏的内容；不能无损转换时报错「该消息不支持编辑」 |
| `msg.openFile` | `{session, id}` | —：打开文件消息的详情页（在线预览、下载），与网页点文件消息一样 |
| `msg.uploadTarget` | `{session}` | `{url, headers, fields, maxSize, chunked}`：原生上传文件消息的请求（`dialog/msg/sendfile` 地址、身份与语言等请求头（值均为字符串）、表单字段 `dialog_id`）；`maxSize` 为大小上限（字节，取系统设置）；`chunked` 为大文件的分片接口 `{threshold, baseUrl, sceneParams}`（不小于 `threshold` 字节走分片，`baseUrl` 后接 `init`、`chunk`、`merge`、`cancel`，`sceneParams` 为 `dialog_file` 场景参数） |
| `msg.fileSent` | `{session, data}` | `{update}`：原生上传成功，`data` 为接口返回的消息；存入缓存并做发送后的处理，同 `msg.sendText` |
| `msg.react` | `{session, id, symbol}` | `{emojis}`：表情回应（已回应的再点即取消），更新最近使用并返回新的快捷表情 |
| `msg.voice2text` | `{session, id}` | —：语音转文字，结果随消息推送（`body.text`） |
| `msg.translate` | `{session, id, hide?}` | —：翻译成网页设置的翻译语言，结果随消息推送（`translation`）；`hide` 为隐藏译文 |
| `msg.tag` | `{session, id}` | —：标注 / 取消标注，结果与新增的提示消息随推送到达 |
| `msg.favorited` | `{session, id}` | `boolean`：是否已收藏 |
| `msg.favorite` | `{session, id}` | `{favorited, msg}`：收藏 / 取消收藏，`msg` 为接口提示 |
| `msg.withdraw` | `{session, id}` | —：撤回自己的消息，成功后随推送移除 |
| `i18n.translate` | `{texts}` | 译文数组，按 `$A.L` 翻译，`(*)` 占位由原生 `t()` 替换 |

`dialog.open` 做的事：
- 会话不在缓存时先取会话信息
- 登记为打开状态（`saveInDialog`），网页因此会处理这个会话的实时消息
- 拉取最新一页，完成后推 `{synced: true}`；失败时推 `{error}`

### 事件 `dialog.update`

```
{session, upsert?: Msg[], remove?: number[], users?: User[], dialog?: Dialog, synced?: true, error?: string}
```

- 差量按消息内容签名比较，只推有变化的消息
- 缺的成员资料由网页端补取，取回后随 `users` 推送
- `synced`：打开后的最新一页已取回，此后原生端才判断"还有更早消息"（当前段最早一条的 `prevId > 0`）

### 数据结构

- `Msg`
  - `id`、`userid`（`-1` 为 AI 助手，此时带 `senderName`）、`type`（网页消息类型）
  - `createdAt`：毫秒时间戳，已换算服务器时区
  - `prevId` / `nextId`：分页边界上才有，指向更早 / 更新的相邻消息；指向的消息没取回时两者之间有缺口。原生按缺口把消息切成连续的段，列表只显示一段（默认最新的，跳转后为目标所在的），非最新段时 `hasNewer`
  - `read`：自己是否已读（收到的消息）；`readPercent`：自己发的消息的已读百分比（单聊 100 即对方已读）
  - `text`：纯文本摘要（复制、引用预览用）：文本去 HTML（Markdown 先渲染再去），表情为 `[名称]`，图片为 `[图片]`；其他类型取网页的消息摘要
  - `body`：消息体，见下节
  - `reply`：引用的原消息 `{id, userid, name, text, thumb?}`，`name` 只在原消息是 AI 助手时有值，`thumb` 为图片缩略图
  - `forward`：转发来源 `{userid}`
  - `reactions`：表情回应 `[{symbol, count, mine}]`
  - `replyNum`（回复数）、`tag`（已标注）、`todo`（`'todo'` / `'done'` / `''`）、`modified`（已编辑）
- `Dialog`：`{id, name, type: 'user' | 'group', groupType, people}`
- `User`：`{userid, nickname, userimg}`
- `Member`：`User` 加 `bot`、`online`、`key`（搜索用的拼音等关键词）
- `Compose`：原生输入栏内容 `{text, mentions: [{char: '@' | '#', id, name}]}`
  - mention 在 `text` 里是「符号 + 名称」，`mentions` 按出现顺序排列；网页依次在文本里认领后转成编辑器的 mention 标签，认领不到的忽略（`utils/sharedWebViewCompose.js`）
  - `@` 的 `id` 为 0 即 @所有人
- `Msg.translation`：译文 `{label, text}`，`label` 为目标语言名称，`text` 为纯文本（Markdown 先渲染再去 HTML）；没有译文时不带
- `Msg.editable`：自己发的文本消息能在原生输入栏编辑——Markdown 消息，或 HTML 只含段落、换行、文字、@成员、#任务、文字与地址相同的链接（转换不丢东西）

### 消息体 `body`

按 `kind` 区分，原生只按 `kind` 渲染，不再看网页的 `type`：

| kind | 字段 | 来源 |
|---|---|---|
| `rich` | `blocks`、`long?`（长文本，正文只是开头）、`sticker?`（只有一张表情图，不套气泡） | text、longtext |
| `typing` | — | AI 回复还没有内容（正文为 `...`） |
| `image` / `video` | `src`、`width`、`height`（显示比例，过长的图已换成裁剪缩略图）、`url`（原图 / 视频文件） | file |
| `file` | `name`、`ext`、`size`（字节） | file |
| `record` | `url`（音频文件）、`duration`（毫秒）、`text`（转写文字） | record |
| `location` | `title`、`address` | location |
| `meeting` | `name`、`ended` | meeting |
| `vote` | `blocks`（题目）、`multiple`、`anonymous`、`options [{id, text}]`、`voted`（自己已投） | vote |
| `wordChain` | `blocks`（题目）、`example`、`entries [text]` | word-chain |
| `mergeForward` | `title`、`lines [{userid, text}]`（最多 3 条）、`count` | merge-forward |
| `template` | `title` | template（机器人、审批等模板消息，先只显示标题） |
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
| `list` | `items [{mark, num?, indent?, blocks}]`：`mark` 为 `ordered` / `bullet` / `checked` / `unchecked`，`num` 为有序项的编号，`indent` 为缩进级数（网页编辑器的列表靠缩进表示层级，Markdown 的子列表在 `blocks` 里） |
| `code` | `lang`、`text`（公式块的 `lang` 为 `latex`，`text` 为公式源码） |
| `table` | `head`（首行是表头）、`rows`（行 → 单元格 → `runs`） |
| `img` | `src`、`width`、`height`、`url?`（原图，表情没有）、`emoticon?`、`alt?` |
| `hr` | — |

行内片段 `run`：`{text, b?, i?, u?, s?, code?, href?, mention?: 'user' | 'me' | 'task', id?}`。

- 普通文本消息里网页编辑器是每行一个段落，相邻段落合并成一段、用换行分隔；Markdown 的段落保留为独立的块
- 图片总是自成一块，带显示比例，原生先按比例占位，图片晚到不会改变高度
- 纯文本里的网址已转成链接

### 发送

- 原生端先插入一条发送中的本地消息（`local-N`）
- `msg.sendText` 成功时，应答里的 `update` 与本地消息的移除在同一次状态更新里完成，不会出现重复或闪烁
- 失败时该消息标为失败，点击后用同一个 localId 重发
- 网页端发送后走与网页输入框相同的后续处理：更新会话列表、最后一条消息、任务消息数、回复数
- `format`：`auto`（默认，与网页一样按内容判断是否 Markdown）、`md`、`text`；`silence` 为无声发送；`replyId` 为回复的消息
- 文件（相册、拍摄、文件）：每个文件一条本地消息，原生直接上传到 `msg.uploadTarget` 给的地址（multipart，文件字段 `files`，另带 `filename` 原名、`reply_id`），显示本地预览与上传进度，可取消；成功后把返回的消息交给 `msg.fileSent`，与 `msg.sendText` 一样在同一次更新里换掉本地消息。失败时标为失败，点击重传，也可丢弃。大文件走分片：算 MD5 后 `init`，3 片并发上传（网络问题每片重试 3 次），`merge` 返回的消息同样交给 `msg.fileSent`；`scene_params` 带 `client_attempt`（localId），重传时服务端按 hash + 目标续传已收的分片，取消或丢弃时调 `cancel` 清掉服务端会话
- 语音：`msg.sendRecord {session, base64, duration, replyId}` 发送（`base64` 带 `data:audio/m4a;base64,` 前缀，`duration` 毫秒），本地消息与重发同文本；`msg.convertRecord {session, base64, duration}` 只转文字不发送，返回识别结果，由原生填进输入框
- 编辑（`updateId`）：不插本地消息，原消息提交中半透明；成功后只更新这条消息，不动最后一条消息、任务消息数、回复数；失败时原生提示错误。Markdown 原文用 `format: 'md'` 提交

## 打开原生页

网页 `openDialog` 在以下条件都满足时，交给原生页打开，不再打开网页会话窗口：
- App 竖屏
- 安装包声明了原生 `dialog` 页（`__shellSetup` 的 `nativePages`）
- 不是"定位到某条消息"（这种情况暂时仍由网页处理）

## Android：原生页盖住时 WebView 冻结

Android 上，WebView 所在的 H5 层被原生页盖住后，页面脱离窗口，WebView 停止运行，通道也随之失效。

处理方式：
- 原生页入场动画结束后调用 `coverTopLayer()`（`useCoverTopLayer` hook），WebView 挪到 park 宿主，保持在窗口里继续运行
- 原生页出场前（`beforeRemove`）挪回 H5 层
- 判断 WebView 该在哪个宿主时（`targetHostId()`），只要有覆盖记录的层数等于当前 H5 层数，就停在 park
