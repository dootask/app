# D1 Grounding：会话输入区现状（只读调研）
> 对象：`resources/assets/js` 网页会话窗口（`DialogWrapper.vue` + `ChatInput/index.vue`）。每条结论带 `文件:行号`；HTML 示例由 Quill 输出规则与 mention blot 定义推导。网页里 `msgText`/`value` 都是 **HTML 字符串**。

## 1. 发送接口
### 结论
- 网页正规发送只有两个 `sendtext` 调用点：新消息 `dialog_id, reply_id, text, text_type, silence`（AI bot 额外 `model_name`）；编辑消息 `dialog_id, update_id, text, text_type, silence`。
- 前端 `text_type` 只传 `"text"` 或 `"md"`；`"text"` 在后端按 **HTML** 处理（后端默认 html）。
- 后端还接受 `dialog_ids`、`key`、`update_mark`、`reply_check`、`model_name`（网页不用或仅 bot 用）。
- HTML 清洗 / mention 解析在 `WebSocketDialogMsg::formatMsg()`；白名单是 `strip_tags` + 正则 style 白名单，**无 HTMLPurifier**。
- `md` 存原始 Markdown，`msg.type='md'`，不走 `formatMsg`。
- 发送前只做：首尾空段落裁剪、mention 末尾空格归一、编辑时 `{{RemoteURL}}` 反替换。
- >5000 真实字符（去 `<img>`）后端转 `longtext` 文件消息；前端同阈值临时消息用 `type:'loading'`。
- 长按/右键发送菜单：无声、MD、普通；`auto` 用 `isMarkdownFormat()` 判定。
### 证据
```js
// DialogWrapper.vue:1865-1875 新消息
this.$store.dispatch("call", { requestId: tempMsg.id, url: 'dialog/msg/sendtext',
  data: this.sendDataHandle({ dialog_id: tempMsg.dialog_id, reply_id: tempMsg.reply_id,
    text: textBody, text_type: textType, silence }), method: 'post' })
// :1827-1835 编辑
data: { dialog_id, update_id, text: textBody, text_type: textType, silence }
// :1776-1781 AI bot
if (this.isAiBot) { data.model_name = this.aiModelValue() }
```
- `update_id = this.quoteId`（`DialogWrapper.vue:1819`）；`quoteId` 优先 `msgId`，否则 `quoteData.id`（`:1331-1336`）。
- 通知栏快捷回复只传 `dialog_id, text`（`pages/manage.vue:2053-2060`）；bot 文档展示同一 URL（`DialogView/template/bot-api.vue:358`）。
- 参数含义 `DialogController.php:1002-1021`：`dialog_id/dialog_ids` 单/多会话；`text` 内容；`text_type` html/md；`key` 搜索词；`update_id` 编辑 ID（优先于 `reply_id`）；`update_mark` yes 默认标记已编辑、no 仅 bot；`reply_id` 引用 ID；`reply_check` yes 校验引用有效；`silence` yes 静默；`model_name` AI 模型。
```php
// DialogController.php:1042-1075,1082-1133
$markdown = in_array($text_type, ['md','markdown']);
if ($update_id > 0) { $action = $update_mark ? "update-$update_id" : "change-$update_id"; }
if (!$markdown) { $text = WebSocketDialogMsg::formatMsg($text, $dialog_id); }
$reallen = mb_strlen(preg_replace("/<img[^>]*?>/i", "", $text));
if ($reallen > 5000) { /* 写 uploads/chat/YYYYMM/{dialog_id}/md5(text).htm|.md，发 longtext */ }
else { $msgData = ['text'=>$text]; if ($markdown) $msgData['type']='md'; /* 发 text */ }
```
```php
// WebSocketDialogMsg.php:1227-1265 mention → token（~ 文件/% 报告解析为分享 code）
$text = str_replace($match, "[:{$char}:{$id}:{$value}:]", $text);
// :1306-1320 白名单
$text = strip_tags($text, '<blockquote> <strong> <pre> <ol> <ul> <li> <em> <p> <s> <u> <a>');
// :1329-1332 token → 展示 HTML
[:@:id:name:] -> <span class="mention user" data-id="id">@name</span>
[:#:id:name:] -> <span class="mention task" data-id="id">#name</span>
[:~:code:name:] -> <a class="mention file" href="{{RemoteURL}}single/file/code">~name</a>
[:%:code:name:] -> <a class="mention report" href="{{RemoteURL}}single/report/detail/code">%name</a>
```
- 入库后的 `msg.text` 即上述规范 HTML；`msgJoinGroup()` 再用 `<span class="mention user" data-id="\d+">` 提取被提及人（`:1637-1642`），群主可 @ 群外成员并拉入群（`:1648-1654`）。
- md 原样存 Markdown；长文本 `.md` 文件 + `markdown2html` 仅用于摘要（`DialogController.php:1095-1099`）。
- 发送前处理：`ChatInput/index.vue:1534-1559` `if ($A.filterInvalidLine(this.value) === '') return;` `if (type==='auto') type = isMarkdownFormat(this.value) ? 'md' : ''`。
```js
// ChatInput/index.vue:1808-1812 仅 text 归一化
textBody = textBody.replace(/<\/span> <\/p>$/, "</span></p>")
  .replace(/(<span\s+class="mention"(.*?)>.*?<\/span>.*?<\/span>.*?<\/span>)(\x20)?/, "$1 ");
```
- `filterInvalidLine` 只裁首尾空段落（含 `<p><br></p>`）（`functions/web.js:695-701`）；前端上限 200000（`DialogWrapper.vue:297`、`ChatInput/index.vue:1101-1103`），后端同（`DialogController.php:1079`）。
- md 发送取 `this.$refs.input.getText()`（Quill 纯文本，`DialogWrapper.vue:1796`），会丢编辑器富文本。
- 前端 >5000 判定：`$A.stringLength(textBody.replace(/<img[^>]*?>/g,'')) > 5000` → 临时 `type:'loading'`（`DialogWrapper.vue:1846-1855`）。
- Markdown 自动判定（`utils/markdown.js:487-509`）：含富文本结束标签或 mention 直接 false；否则权重累加 ≥0.3（标题/代码块 0.4，链接/图片 0.3，粗体/删除线 0.2，行内代码 0.15，列表/引用 0.1，`:225-253`）。
- 发送菜单：长按 `ChatInput/index.vue:172`、`:1527-1532`；桌面右键 `:1490-1492`；菜单 `:195-206`。无声 `text_type=text+silence=yes`；MD `text_type=md+getText()`；普通 `text_type=text` 不自动判 md。

**最终 HTML 示例（编辑器原始值，服务端会再规范化）**
- 普通 `<p>你好</p>`；换行 `<p>第一行</p><p>第二行</p>`；空行 `<p>第一行</p><p><br></p><p>第三行</p>`。
- mention blot：`node_modules/quill-mention-hi/dist/quill.mention.esm.js:502-515`（tag=span、class=mention、data-* 全量写入）；Quill Embed 再把子节点包进 `contenteditable="false"` 的 contentNode，并在两侧插入 FEFF 文本节点（`node_modules/quill-hi/dist/quill.js` 的 Embed 实现）。因此原始 HTML 是 **3 层 span**，服务端 `formatMsg` 正则也按 3 个 `</span>` 匹配（`WebSocketDialogMsg.php:1227`），与 `onUpdate` 回填正则一致（`DialogWrapper.vue:3719-3725`）。
```html
<span class="mention" data-denotation-char="@" data-id="12" data-value="张三"
  data-avatar="https://x/a.png" data-online="true" data-bot="false" data-key="张三 zhang@x pinyin"
>﻿<span contenteditable="false"><span class="ql-mention-denotation-char">@</span>张三</span>﻿</span>
<span class="mention" data-denotation-char="@" data-id="0" data-value="所有人.All"
>﻿<span contenteditable="false"><span class="ql-mention-denotation-char">@</span>所有人.All</span>﻿</span> <!-- ChatInput:2363 -->
<span class="mention" data-denotation-char="#" data-id="345" data-value="写文档" data-tip="已完成"
>﻿<span contenteditable="false"><span class="ql-mention-denotation-char">#</span>写文档</span>﻿</span>
<span class="mention" data-denotation-char="~" data-id="78" data-value="方案.pdf"
>﻿<span contenteditable="false"><span class="ql-mention-denotation-char">~</span>方案.pdf</span>﻿</span>      <!-- % 报告同结构 -->
<img class="emoticon" data-asset="images/emoticon/18/1.gif" data-name="爱你"
  src="https://host/images/emoticon/18/1.gif">                            <!-- ChatInput:1770 -->
<a href="https://example.com" rel="noopener noreferrer" target="_blank">https://example.com</a>
<strong>粗体</strong> <s>删除</s> <em>斜体</em> <u>下划线</u> <blockquote>引用</blockquote>
<ol><li data-list="bullet">项</li></ol> <ol><li data-list="ordered">项</li></ol>
<ol><li data-list="unchecked">项</li></ol>
```
- 服务端最终 @ 成员：`<span class="mention user" data-id="12">@张三</span>`（`:1329`）；@所有人 `data-id="0"`。
- 粘贴图片先以 `data:image/...;base64` 的 `<img>` 进编辑器，服务端保存并替换 `[:IMAGE:...]`（`:1119-1132`）。

## 2. 候选源 `getMentionSource`
### 结论
入口是 Quill mention 的 `source`（触发字符 `@ # ~ % /`，`ChatInput/index.vue:1225`），统一过滤后调 `getMentionSource(mentionChar, searchTerm, callback)`（`:1284`）。返回分组数组 `[{label:[{id:0,value,disabled}], list:[{id,value,tip/avatar/online/bot}]}]`。
| 触发 | 来源 | 接口/缓存 | 分组 | 排序/防抖 |
| --- | --- | --- | --- | --- |
| `@` | 会话成员 + 群外成员 | `dialog/user {dialog_id,getuser:1}`；群外 `users/search {keys:{key,bot:2},state:1,take:30}` | 所有人.All、群内成员、群外成员；无群外时群成员 | 群内 API 顺序；群外按最近 5 个单聊 `last_at` 倒序；群外请求 600ms（首次 0） |
| `#` | 当前项目任务 + 我的待完成 + 我协助 | `getTaskForProject`/`cacheTasks`；`dashboardTask`、`transforTasks`、`assistTask` | 项目任务、我的待完成任务、我协助的任务、搜索补其他任务 | 各 100 条；待办按 `end_at` 升序；搜索 `project/task/lists` 300ms |
| `~` | 文件分享 | `searchFiles(searchTerm)` | 文件分享查看（过滤 folder） | 按 searchTerm 缓存；300ms |
| `%` | 我的/收到的报告 | `report/my`、`report/receive`（`keys.key`） | 我的报告、收到的报告 | 两请求都返回才缓存；300ms |
| `/` | 静态快捷菜单 + bot 命令 | 组件内静态数组 | 快捷菜单；bot 另加机器人命令 / 我的机器人 | 无请求、无防抖 |
- “所有人”仅在群内成员 `list.length>2` 时插入（`:2360-2364`、`:2373-2388`），id=0。
- 群外成员仅在 `taskId>0` 或 `(group 且 owner_id ∈ [0,userId])` 时请求（`:2833-2868`）。
- `/` 的 bot 命令仅当：斜杠在首行行首（总文本 ≤100 且 `mentionCharPos` 前无换行，`:2814-2831`），且会话是 bot 且 `bot==userId` 或 `email==='bot-manager@bot.system'`（`:2701-2705`）。命令静态（`:2707-2804`）；选 `tip='@/#!/~/%'` 改为打开对应菜单，其余插入文本（`:1248-1265`）。
### 证据
```js
// :2393-2438 @ 群内成员
if (this.dialogData.people && $A.arrayLength(this.userList) !== this.dialogData.people) { ... }
this.$store.dispatch("call", { url: 'dialog/user', data: { dialog_id: this.dialogId, getuser: 1 } })
// :2344-2355 群外成员按最近单聊 last_at 排序
cacheDialogs.filter(h => h.type=="user" && h.bot==0 && h.last_at).sort(...).filter((h,i)=>i<5)
// :2833-2868
const permission = type === 'group' && [0, this.userId].includes(owner_id)
url: 'users/search', data: { keys: {key, bot: 2}, state: 1, take: 30 }, setTimeout(..., this.userCache===null ? 0 : 600)
// :1288-1294 统一过滤
/^\d+$/.test(searchTerm) && id && id==searchTerm || $A.strExists(key||value, searchTerm)
```
- 任务 `:2504-2613`；文件 `:2616-2640`；报告 `:2642-2697`；斜杠 `:2699-2806`。
- 与 this 的耦合：`mentionChar/searchTerm`、`dialogId/taskId`、`dialogData{type,people,owner_id,bot,email}`、`userId`、`$L`、`cacheDialogs/cacheTasks/cacheUserBasic`、getters `dashboardTask/transforTasks/assistTask`、`store.dispatch('call'|'getTaskForProject'|'searchFiles')`、缓存与定时器 `userList/userCache/taskList/taskSearchList/fileList/reportList/taskSearchKey/moreTimer/taskSearchTimer/fileTimer/reportTimer`、`getProjectId()`（`:2317-2335`）、编辑器 `mentionCharPos/cursorPos`（`:2814-2831`）、`resultCallback` 与 `mentionMode`（仅类名，`:1268-1282`）。

## 3. 回复与编辑
### 结论
- 引用状态在 Vuex `dialogQuotes`：`{id,type:'reply'|'update',content:<整条消息>,time}`，IndexedDB `dialogQuotes`，`getDialogQuote(dialogId)` 读取。
- `onReply()` 置 `replyMsgAutoMention=true` 再 `setQuote`；群聊、非编辑、非自己、非 AI(-1)、未 @ 过时，引用条头像加载后自动在光标插入 `@原发送者`。
- 编辑只对**自己的 `type==='text'` 消息**开放（`longtext` 不行；md 消息 type 仍是 text，可编辑）。`update_id` 即引用状态里的消息 id。
- 编辑回填：md `setText`；HTML 先把服务端旧 mention 结构转 blot、去 img 宽高、`<p></p>`→`<p><br/></p>`、`{{RemoteURL}}`→真实地址，再写 `msgText`，由 watcher `setContent` 走 Quill clipboard 还原（临时关粘贴清洗）。
- 撤回前把 `{type,text}` 预存 `dialogWithdraws`（本地、5 分钟过期）；“重新编辑”从这里取，**不带 update_id**，按新消息发。
### 证据
```js
// DialogWrapper.vue:3702-3706
onReply(type) { this.replyMsgAutoMention = true; this.setQuote(this.operateItem.id, type); this.inputFocus() }
// ChatInput/index.vue:2206-2219
const content = this.dialogMsgs.find(item => item.id == id && item.dialog_id == this.dialogId)
this.$store.dispatch("saveDialogQuote", { id: this.dialogId, type: type==='update'?'update':'reply', content });
// :2258-2278 自动 @ 条件
if (this.dialogData.type!=='group' || this.quoteUpdate || !this.quoteData || !this.replyMsgAutoMention
    || userData.userid===-1 || this.userId===userData.userid || this.quoteData.userid!==userData.userid) return
this.addMention({ denotationChar:"@", id:userData.userid, value:userData.nickname })   // :2304-2314
```
- 引用存储 `store/mutations.js:329-349`（`quote/set`、`quote/remove`，`$A.IDBSave("dialogQuotes", ...)`）；发送带 `reply_id`，临时气泡 `msg.reply_data=quoteData`（`DialogWrapper.vue:1850-1857`）；`sendSuccess`/`cancelQuote` 收尾（`:2653`）。
```js
// DialogWrapper.vue:353 编辑入口
<li v-if="operateItem.userid == userId && operateItem.type === 'text'" @click="onOperate('update')">
// :3708-3733 回填
this.onReply(type === 'text' ? 'update' : 'reply')
if (type === 'md') this.$refs.input.setText(text)
else { /* 旧 mention→blot；去 img width/height；<p></p>→<p><br/></p> */ this.msgText = $A.formatMsgBasic(text) }
```
- `formatMsgBasic` 只做 `{{RemoteURL}}`→`apiUrl('../')`（`functions/web.js:359-375`）；保存时本站地址反替换（`DialogWrapper.vue:1817`）。
- 后端 `update-<id>` 校验：消息属于自己、类型 `text|template`（`WebSocketDialogMsg.php:1475-1482`），普通用户编辑限频（`DialogController.php:1050-1054`）。
- 撤回预存 `DialogWrapper.vue:3900-3912`；持久化 `store/mutations.js:358-368`；5 分钟过期 `store/actions.js:12-23`；入口 `DialogItem.vue:42-44,282-283`。
```js
// DialogWrapper.vue:3934-3945 重新编辑
if (type === 'md') this.$refs.input.setText(text)
else this.$refs.input.setContent(text.replace(/\{\{RemoteURL\}\}/g, $A.mainUrl()))
```
- 占位来源本地 `dialogWithdraws`（`DialogWrapper.vue:1110`）。

## 4. 草稿
### 结论
- 草稿是 **HTML 字符串**（编辑器 value），不是纯文本。
- 存 Vuex `dialogDrafts: [{id,content,time,tag}]`，IndexedDB `dialogDrafts`；`id` 为 `dialogId` 或 `t_${taskId}`。
- 写入：`value` watcher → `saveDialogDraft`，**600ms 防抖**；内容为空立即写（0ms），并裁首尾空段落。
- 读取：`getDialogDraft(id).content`；进入会话/任务时 `loadInputDraft()` 回填。
- 会话列表“草稿”标记读 `tagDialogDraft(id)`（即 `draft.tag`）；离开会话时 `closeDialog` 触发 `draft/tag`，非当前会话且内容非空则 true。
### 证据
```js
// ChatInput/index.vue:739-778
draftId() { return this.dialogId || `t_${this.taskId}` }
draftData() { return this.getDialogDraft(this.draftId)?.content || '' }
value(val) { ... if (!this.simpleMode) this.$store.dispatch("saveDialogDraft", {id: this.draftId, content: val}) }
// store/actions.js:4130-4146
setTimeout(() => { commit('draft/set', {id, content}) }, (immediate || !content) ? 0 : 600)
// store/mutations.js:291-316
const item = { id, content: $A.filterInvalidLine(content), time: Date.now() }
item.tag = state.dialogId == id ? (旧 tag) : !!item.content; $A.IDBSave("dialogDrafts", state.dialogDrafts)
```
- getters `store/getters.js:256-269`；列表 `pages/manage/messenger.vue:125-126`；离开会话打标 `store/actions.js:4009-4016`；任务草稿清理 `TaskDetail.vue:2008`。

## 5. 表情
### 结论
- **Unicode emoji**：`public/js/emoji.all.js`（`window.emojiData`），字段 `name/unicode/shortname/code_decimal/category/emoji_order`；按 `emoji_order` 排序，分类 p/n/d/s/a/t/o/f；选中把 `event.target.innerText`（emoji 字符）插入 Quill。
- **本地表情包**：`public/js/emoticon.all.js`（`window.emoticonData`），结构 `{name,path,icon,list:[{name,key,path}]}`；基址 `$A.mainUrl("images/emoticon")`。点选**立即作为独立消息发送**。
- **在线贴纸**：`GET dialog/sticker/search?key=`，分组 `emosearch`；后端转搜狗图片搜索（关键词 + " 表情"）。点选同样立即发送。
- 表情包发送参数：`on-send` 传 HTML `<img class="emoticon" data-asset=... data-name=... src=...>`，仍走 `sendtext(text_type=text)`。
- **快捷表情**：输入纯文本（去标签、去 `&nbsp;`）长度 1–8、无空格、不含 `<img>` 时，用 `name` 或 `key` 按空格拆分精确匹配；每包最多 2 个、总计最多 20 个，100ms 去抖浮出；点击立即发送并清空输入。
### 证据
```js
// ChatInput/emoji.vue:152-182
$A.loadScriptS(['js/emoji.all.js','js/emoticon.all.js'])
this.emojiData = window.emojiData.sort((a,b)=>$A.sortFloat(a.emoji_order,b.emoji_order))
  .map(item => ({type:'emoji', name:item.name, category:item.category, html:item.code_decimal}))
asset: `images/emoticon/${data.path}/${item.path}`, src: `${baseUrl}/${data.path}/${item.path}`
// :194-224 搜索
url: 'dialog/sticker/search', data: { key: this.emosearchKey }   // 300ms
// :232-240 选中
item.type==='emoji' ? {type:'emoji', text:event.target.innerText} : item
```
```js
// ChatInput/index.vue:1766-1774 快捷表情点击即发
this.$emit('on-send', `<img class="emoticon" data-asset="${item.asset}" data-name="${item.name}" src="${item.src}"/>`)
// :1777-1797 普通表情：emoji 插文本；emoticon 立即发
quill.insertText(this.rangeIndex, item.text)
// :1335-1392 快捷表情匹配
text = text.replace(/&nbsp;/g," ").replace(/<[^>]+>/g,"")
if (text && text.indexOf(" ")===-1 && text.length>=1 && text.length<=8 && $A.isArray(window.emoticonData))
  const arr = [item.name, ...(`${item.key}`).split(" ")]; if (arr.includes(text)) ...
```
- 在线贴纸后端 `DialogController.php:3741-3747` → `app/Module/Extranet.php:73-110`（搜狗 `pic.sogou.com/napi/wap/searchlist`，返回 `name/src/height/width`）。
- 服务端表情本地化 `WebSocketDialogMsg.php:1133-1177`（`data-asset` 或 `emosearch` 下载，失败替换 `images/other/imgerr.jpg`）。

## 6. 设置项
### 结论
相关设置只在 `cacheKeyboard`（Vuex state，来自 localStorage `__system:keyboardConf__`）：
| 键 | 取值 | 默认 | 影响 |
| --- | --- | --- | --- |
| `send_button_app` | `button`/`enter` | `button` | App：`enter` 回车发送（enterkeyhint=send），否则显示发送按钮 |
| `send_button_desktop` | `button`/`enter` | `enter` | 桌面：`enter` 直接回车发送；`button` 需 Ctrl/⌘+Enter |
| `screenshot_key` | 字符串 | 空 | 截图快捷键，与输入区无关 |
判定 `$isEEUIApp ? send_button_app : send_button_desktop`；快捷键 handler 据此决定是否 `onSend()`。设置页 App `开启=button/关闭=enter`，桌面二选一。
### 证据
```js
// store/state.js:139
cacheKeyboard: {},
// store/actions.js:1104-1111
data.send_button_app = data.send_button_app || 'button'
data.send_button_desktop = data.send_button_desktop || 'enter'
window.localStorage.setItem("__system:keyboardConf__", $A.jsonStringify(data)); state.cacheKeyboard = data
// ChatInput/index.vue:611-617
return this.$isEEUIApp ? cacheKeyboard.send_button_app === 'enter' : cacheKeyboard.send_button_desktop === 'enter'
// :994-1017 enter 绑定；:1171-1176 enterkeyhint；设置 UI keyboard.vue:41-54,93-97,133
```

## 7. 禁言 / 停用
### 结论
- 网页判定：`isMute = dialog.dialog_mute==='close' && !userIsAdmin`；`isDisable = dialog.is_disable ?? false`；任一真则**不渲染 ChatInput**，改为静态提示。
- 服务端兜底：`checkMute()` 按会话类型读系统设置，**机器人/管理员不受禁言**；发消息前 `checkChatInformation()`（系统要求昵称/电话时必须已设置）。
- `sharedWebViewDialog.js` 的 `inputDisabled` 已复刻网页 `isMute/isDisable` 文案（`:147`），但没覆盖：昵称/电话必填、服务端 bot/管理员禁言豁免、原生发送前拦截。
### 证据
```js
// DialogWrapper.vue:1312-1321
isMute() { if (this.dialogData.dialog_mute === 'close') return !this.userIsAdmin; return false }
isDisable() { return this.dialogData.is_disable ?? false }
// :284-306
<div v-if="isMute" class="chat-mute">{{$L('禁言发言')}}</div>
<div v-else-if="isDisable" class="chat-mute">{{$L('此账号已停用')}}</div><ChatInput v-else .../>
// sharedWebViewDialog.js:137-147
const mute = dialog.dialog_mute === 'close' && !state.userIsAdmin;
inputDisabled: mute ? $L('禁言发言') : (dialog.is_disable ? $L('此账号已停用') : ''),
```
- `checkMute`：`app/Models/WebSocketDialog.php:785-819`（user / group_type=user|all 三处系统开关；bot 或管理员直接 return `:811-814`）。
- `checkChatInformation`：`app/Models/User.php:353-371`（bot 跳过；required 时缺 nickname/tel 抛 -2/-3）。
- `is_disable` 来源：单聊取对方用户 `User::isDisable(true)`，用户不存在为 1（`WebSocketDialog.php:339,343`）。

## 8. 全屏编辑与格式
### 结论
- 全屏是第二个 Quill（`editorFull`），打开复制普通编辑器 `innerHTML`，关闭复制回来，输出格式一致。
- 普通编辑器 `formats: ['bold','strike','italic','underline','blockquote','list','link','image','mention']`；全屏未传 `formats`（Quill 默认全部），但 UI 工具栏同为 9 项：加粗、删除线、斜体、下划线、引用、链接、有序/无序/待办列表。
- 工具栏只对**选中文本**生效（`length===0` 提示“请选择文字后再操作”）。
- 输出标签：段落 `<p>`、空行 `<p><br></p>`；加粗 `<strong>`、斜体 `<em>`、下划线 `<u>`、删除线 `<s>`；引用 `<blockquote>`；列表统一 `<ol><li data-list="bullet|ordered|checked|unchecked">`；链接 `<a href rel="noopener noreferrer" target="_blank">`；图片 `<img>`；mention `<span class="mention" data-denotation-char data-id data-value>`。
- 没有标题/代码块/表格/颜色入口；普通编辑器粘贴只保留 bold/strike/italic/underline/list/blockquote/link（`ChatInput/index.vue:1111-1133`）。**注意**：这两个 clipboard matcher 只挂在普通实例，全屏实例没有，且全屏未设 `formats` 白名单，粘贴外部富文本可能带入工具栏之外的标签。
### 证据
```js
// ChatInput/index.vue:986-990
theme: 'bubble', formats: ['bold','strike','italic','underline','blockquote','list','link','image','mention']
// :494-540 工具栏；:2156-2203 onMenu 对选中文本 format(...)
// :2123-2138 全屏实例 + innerHTML 复制；:2147-2153 关闭复制回
this.$refs.editorFull.firstChild.innerHTML = this.$refs.editor.firstChild.innerHTML
```
- 列表序列化为 `<ol><li data-list="..."`（`node_modules/quill-hi/dist/quill.js` 的 list blot / CSS `li[data-list=...]`）。
- 链接 blot 固定 `rel="noopener noreferrer"`、`target="_blank"`，协议白名单 `http/https/mailto/tel/sms`（同文件 link blot）。
- 服务端收口：`li` 只留四种 `data-list`（`WebSocketDialogMsg.php:1277-1285`），链接转 token 再还原（`:1287-1297`），style 只留 color/font-size/background-color/font-weight/font-family/text-decoration/font-style（`:1307-1320`）。

## 9. `sharedWebViewDialog.js` 的 `dialog.send` 缺什么
### 结论
现有 `dialog.send`（`:683-704`）只覆盖「纯文本/简单 Markdown + 可选静默」，与网页正规流程相比缺：
1. **无引用/回复**：无 `reply_id`、`reply_data`、引用状态、取消引用、自动 @ 原发送者。
2. **无编辑**：无 `update_id/update_mark`，无法回填原 HTML；也无“仅自己 text 可编辑”约束。
3. **无 Markdown 自动判定**：`params.md` 由原生显式传；网页 `auto` 会跑 `isMarkdownFormat()`，且网页 md 取 Quill 纯文本。
4. **无发送前 HTML 归一化**：缺 mention 末尾空格修正、`</span> </p>` 修正、编辑时本站 URL→`{{RemoteURL}}` 反替换。
5. **无富文本构造**：`textToHtml()` 只按行 `<p>` + HTML 转义（`:28-32`），不产生 mention span、表情 `<img class="emoticon">`、链接、图片 base64、列表/引用。
6. **无候选/快捷输入**：@/#/~/%、`/` 命令、Unicode emoji、本地表情包、在线贴纸、快捷表情、输入历史全无。
7. **无草稿**：不写 `saveDialogDraft`，退出即丢，也不参与会话列表“草稿”标记。
8. **无 AI bot 参数**：不传 `model_name`（网页 `sendDataHandle` 会传）。
9. **无长文本前端占位**：网页 >5000 临时消息 `type:'loading'`；原生一律 `type:'text'` 直到服务端返回 `longtext`（服务端仍会自动转，不会出错）。
10. **无本地禁言/停用拦截**：`dialog.send` 不检查 `inputDisabled`，只能等服务端 `checkMute()` 报错；原生 UI 必须自己禁用并展示 `dialog.info.inputDisabled`。
11. **无文件/图片/录音/投票/接龙/匿名/会议等多消息类型**；**无多会话群发**（`dialog_ids`、`key`、`reply_check`）。
12. **silence 与 md 可同时传**：网页菜单二选一；原生 `{md:true,silence:true}` 会同时发 `text_type=md&silence=yes`（服务端支持，但语义不同）。
13. **错误恢复更粗**：原生失败仅 `dialog.resend` 重发同一临时消息；网页弹窗支持重新发送/取消，编辑失败单独 `modalError`。
### 证据
```js
// sharedWebViewDialog.js:683-704
const text = typeof params.text === 'string' ? params.text : '';
const temp = { id: String(tempSeq++), dialogId, text, html: params.md ? text : textToHtml(text),
  md: !!params.md, silence: !!params.silence, ... }
// :498-521 只发四个参数
data: { dialog_id: Number(temp.dialogId), text: temp.md ? temp.text : temp.html,
        text_type: temp.md ? 'md' : 'text', silence: temp.silence ? 'yes' : 'no' }
// :29-32 textToHtml
String(text).split('\n').map(line => `<p>${line ? escapeHtml(line) : '<br>'}</p>`).join('')
```
- 对比网页参数 `DialogWrapper.vue:1827-1835 / 1865-1875`（`reply_id/update_id/model_name`）。
- 对比网页收尾 `sendSuccess` 还会替换临时消息、清理 img src、`cancelQuote`（`:2620-2655`）；shared 仅合并 store 与删临时消息（`:477-495`）。
- 原生已能渲染 `longtext`/`md`（`buildBody`，`:235-250`），缺的是“生成与编辑输入内容”，不是展示。

### 附：5 个最关键结论
1. **协议别自造**：最终仍走 `sendtext(dialog_id, text, text_type, silence, reply_id?, update_id?, model_name?)`；`text` 必须是网页同款 HTML（或 md 原文），否则服务端 mention/图片/链接规则不生效。
2. **mention 线格式是 `<span class="mention" data-denotation-char data-id data-value>`**，服务端再规范为 `mention user|task` 或 `mention file|report` 链接；@所有人 `data-id="0"`。
3. **回复、编辑、撤回重编辑是三套独立状态**：`dialogQuotes`（持久化）、`update_id`、`dialogWithdraws`（5 分钟）；原生至少要把 `reply_id`、`update_id` 透传。
4. **草稿是 HTML、600ms 防抖、IndexedDB**；原生输入若不同步，会破坏“退出再进恢复”和会话列表草稿标记。
5. **`inputDisabled` 只复刻展示条件**；服务端还有昵称/电话必填、bot/管理员禁言豁免，原生必须本地禁用 + 服务端错误兜底。
