# D4 Grounding：会话级功能现状（只读调研）

> 对象：网页会话窗口 `DialogWrapper.vue` 及其会话级子组件、`store/actions.js`、后端 `DialogController` / `UsersController` / `SearchController` / `ComplaintController`，以及 App 原生会话页 `resources/app/src/features/dialog/` 的现有契约。
> 行号以当前 `feat/ai-agent` 工作区为准。本文只回答“现在是什么、能不能复用、代价在哪”，不包含实现代码。

## 文件缩写

| 缩写 | 文件 |
|---|---|
| W | `resources/assets/js/pages/manage/components/DialogWrapper.vue` |
| GI | `resources/assets/js/pages/manage/components/DialogGroupInfo.vue` |
| VOTE | `resources/assets/js/pages/manage/components/DialogGroupVote.vue` |
| CHAIN | `resources/assets/js/pages/manage/components/DialogGroupWordChain.vue` |
| VIEW | `resources/assets/js/pages/manage/components/DialogView/index.vue` |
| V-VOTE / V-CHAIN / V-MEET / V-LOC / V-MERGE | `DialogView/vote.vue` / `word-chain.vue` / `meet.vue` / `location.vue` / `merge-forward.vue` |
| CHAT | `resources/assets/js/pages/manage/components/ChatInput/index.vue` |
| MSG | `resources/assets/js/pages/manage/messenger.vue` |
| DETAIL | `resources/assets/js/pages/manage/components/UserDetail.vue` |
| COMPLAINT | `resources/assets/js/pages/manage/components/DialogComplaint.vue` |
| MEET | `resources/assets/js/pages/manage/components/MeetingManager/index.vue` |
| ACT | `resources/assets/js/store/actions.js` |
| BRIDGE | `resources/assets/js/utils/sharedWebViewDialog.js` |
| SHELL | `resources/assets/js/utils/sharedWebViewShell.js` |
| N-TYPES | `resources/app/src/features/dialog/types.ts` |
| N-SCREEN | `resources/app/src/features/dialog/DialogScreen.tsx` |
| N-BUBBLE | `resources/app/src/features/dialog/MessageBubble.tsx` |
| DC | `app/Http/Controllers/Api/DialogController.php` |
| WD | `app/Models/WebSocketDialog.php` |
| WDM | `app/Models/WebSocketDialogMsg.php` |
| UC | `app/Http/Controllers/Api/UsersController.php` |
| SC | `app/Http/Controllers/Api/SearchController.php` |
| CC | `app/Http/Controllers/Api/ComplaintController.php` |
| SYS | `app/Http/Controllers/Api/SystemController.php` |

## 0. 结论速览

1. **右上菜单实际是 12 个命令、14 个可见入口**，不是规格里写的 13 项。`举报投诉` 在单聊、群非群主、个人群群主三个分支各出现一次；`独立窗口` 仅 Electron 主窗口可见。规格括号里的“置顶会话、免打扰、清空”并不在右上菜单：置顶/免打扰/标记已读/不显示该会话/会话颜色在**会话列表右键菜单**；**清空聊天记录和群公告在网页与后端都不存在**（全仓库 grep 无实现）。
2. 现有“会话信息页”只有群成员管理：群名、群 ID、群类型、成员搜索、机器人/成员列表、任命/罢免管理员、踢人、添加成员。**置顶、免打扰、群公告、清空记录都不在这个页面**。
3. 机器人资料、AI 提示词、用户详情分别是三个独立弹窗/抽屉，不在信息页；用户详情依赖 `users/basic + users/extra + dialog/common/list`，字段多、原生没有对应页面，是本批最贵的一项。
4. **网页没有媒体网格**。类型筛选只是给 `dialog/msg/list` 传 `msg_type`，返回扁平消息列表；服务端也没有按月分组接口。原生要网格只能在分页结果上自行分组。`msg_type=image` 的语义是 `mtype=image`，包含“文本里带 `<img>`”的消息和图片文件，但不含普通文件；`msg_type=file` 只含 `mtype=file`。
5. 投票、接龙、会议、位置、合并转发的消息卡片在原生目前**只渲染摘要文本**（`kind:'summary'`），且 `msgSignature` 没有包含这些类型的交互字段，投票结果、接龙新增、会议结束等变化不会推给原生。
6. 会议可以复用现有原生会议页，但**必须由网页侧发起**：原生 `startMeeting` 绑定在 WebView 的 `PageHandle` 上，原生会话页不是 `PageHandle`。建议新增壳写请求，由网页执行 `users/meeting/open` 后调用 `$A.eeuiAppSendMessage({action:'startMeeting'})`。
7. 位置签到在 App 是网页逻辑：打开 `/tools/map/index.html` 子 WebView，选点后经 variate 回传并发送 `dialog/msg/sendlocation`。原生没有地图能力，本批应复用这个子页面，不建议重写地图选点。
8. **“原生页盖住网页”时网页弹窗不可见**；`openH5Layer(route)` 只有原型页在用，没有通用的“原生页上打开某个网页面板”接口。因此 D4 的设置页、成员页、搜索页、线程页、举报页、机器人页必须原生实现，或走独立 `/web` 子页面，不能指望底层网页弹窗。
9. 契约缺口集中在：`NativeDialog` 缺群类型/群主/副群主/免打扰/置顶/has_* 等；快照缺 `top/todos`；事件缺 top/todo/members；请求缺全部 D4 方法；`msgSignature` 缺五类交互消息字段。

---

## 1. 右上菜单逐项与可见条件

### 结论

- 下拉菜单在 `W:75-135`，命令处理在 `onDialogMenu` `W:2985-3113`。
- 12 个唯一命令：`searchMsg`、`single`、`previewDetail`、`modifyNormal`（用户/机器人分支）、`modifyAi`、`openCreate`、`report`、`groupInfo`、`modifyNormal`（群分支）、`previewAvatar`、`exit`、`transfer`、`disband`。按“可见入口”数：12 + `report` 重复 2 次 = 14。
- `modifyAdmin` 在 `onDialogMenu` 有分支（`W:3063-3070`），但模板中没有入口，属于死代码。
- `single` 只在 `$isMainElectron` 时出现（`W:84`）；移动端/普通浏览器永远不会出现。

| # | 命令 | 文案 | 可见条件 | 网页动作 | 成功后网页状态 | 证据 |
|---|---|---|---|---|---|---|
| 1 | `searchMsg` | 搜索消息 | 始终 | 打开内嵌搜索条并聚焦 | 仅本地状态 | `W:81-83`、`W:2992-2997` |
| 2 | `single` | 独立窗口 | 仅 `$isMainElectron` | `openDialog({single:true})` | 打开独立窗口；非消息页关闭当前弹窗 | `W:84-86`、`W:2987-2990` |
| 3 | `previewDetail` | 查看详情 | `type === 'user'` | `emitter.emit('openUser', dialog_user.userid)` | `UserDetail` 拉 `users/basic` + `users/extra` 后弹窗 | `W:88-90`、`W:3072-3074`、`DETAIL:247-265` |
| 4 | `modifyNormal`（用户） | 修改资料 | `isManageBot`：机器人且（自己是 bot 主或系统管理员） | `users/bot/info` 回填 → 保存走 `editUserBot` → `users/bot/edit` | `saveUserBasic` + `saveDialog(name)` | `W:91-93`、`W:1294-1303`、`W:3007-3044`、`W:3183-3221`、`ACT:954-980` |
| 5 | `modifyAi` | 修改提示词 | `isAiBot`：用户会话且邮箱匹配 `^ai-.*@bot.system` | `dialog/config` 读取 → `dialog/config/save` | `saveDialog(data)`，弹窗关闭 | `W:94-96`、`W:1305-1310`、`W:3046-3061`、`W:3223-3239` |
| 6 | `openCreate` | 创建群组 | `type === 'user'` | `emitter.emit('createGroup', userids)`（自己 + 对方） | 打开创建群组弹窗，提交 `dialog/group/add` | `W:97-99`、`W:2999-3005`、`manage.vue:1764-1786` |
| 7 | `report` | 举报投诉 | 单聊且 `bot == 0`；群且非群主；个人群群主 | 打开 `DialogComplaint` | 提交成功后关闭 | `W:100-102`、`W:115-117`、`W:126-128`、`W:3109-3111` |
| 8 | `groupInfo` | 群组设置 | 群聊 | 打开群信息抽屉 | 无 | `W:105-107`、`W:3084-3086` |
| 9 | `modifyNormal`（群） | 修改资料 | `owner_id == userId`，或 `group_type === 'all' && userIsAdmin` | `dialog/group/edit`（头像/群名） | `saveDialog(data)` | `W:108-110`、`W:3204-3221`；后端 `DC:2945-2994` |
| 10 | `previewAvatar` | 查看头像 | 群且有头像 | `previewImage(avatar)` | 打开图片预览 | `W:111-113`、`W:3076-3082` |
| 11 | `exit` | 退出群组 | 群且 `owner_id != userId` | `dialog/group/deluser`（userids 为空） | `forgetDialog` + 关闭会话 | `W:118-120`、`W:3161-3181`；后端 `DC:3055-3078` |
| 12 | `transfer` | 转让群主 | 群主且 `group_type === 'user'` | 选新群主 → `dialog/group/transfer` | `saveDialog(data)`；后端推送 `groupUpdate` | `W:123-125`、`W:3088-3095`、`W:3115-3136`；后端 `DC:3098-3138` |
| 13 | `disband` | 解散群组 | 群主且 `group_type === 'user'` | 确认 → `dialog/group/disband` | `forgetDialog` | `W:129-131`、`W:3101-3103`、`W:3138-3159`；后端 `DC:3234-3245` |

### 1.1 “13 项”的口径问题

规格 §1.5（`shared-webview-dialog.md:99`）把“置顶会话、免打扰、群设置、退出、转让、解散、举报、清空等”合并成 13 项，但代码里这些能力分散在三处：

- 右上菜单：12 个命令（上表）。
- 会话列表右键菜单：置顶/取消置顶、标记已读/未读、消息免打扰/允许通知、独立窗口、不显示该会话、6 种颜色（`MSG:214-251`；处理 `MSG:1362-1441`）。
- 不存在：清空聊天记录、群公告、单独的“移除成员”菜单项（踢人只在群信息页）。

因此 D4 验收若按“13 项逐项有原生入口”，应先把它拆成 **12 个会话菜单命令 + 5 个会话设置项（置顶、免打扰、标记已读/未读、隐藏、颜色）**；`清空` 若必须保留，需要新增后端接口，不能算作现有能力迁移。

### 1.2 会话设置项的真实接口

| 设置 | 接口 | 参数 | 返回/语义 | 约束 | 证据 |
|---|---|---|---|---|---|
| 置顶会话 | `dialog/top` | `{dialog_id}` | `{id, top_at}`，切换 | 按用户；`hide` 前要求未置顶 | `DC:330-344`、`DC:360-377`；`MSG:1366-1380` |
| 免打扰 | `dialog/msg/silence` | `{dialog_id, type:'set'/'cancel'}` | `{id, silence}`；`set` 同时把未读标已读 | 仅单聊 `user` 或个人群 `group_type==='user'`，其他群返回“此会话不允许设置免打扰” | `DC:2312-2352`；`MSG:1488-1491` |
| 标记已读/未读 | `dialog/msg/mark`（store 封装 `dialogMsgMark`） | `{dialog_id, type:'read'/'unread', after_msg_id?}` | 未读数、`unread_one`、`mention_ids`、`mark_unread` | 已读只处理 `read_at IS NULL` | `DC:2246-2290`、`ACT:4532-4552` |
| 不显示该会话 | `dialog/hide` | `{dialog_id}` | `{id, hide:1}` | 置顶会话拒绝 | `DC:360-377` |
| 会话颜色 | `dialog/msg/color` | `{dialog_id, color}` | 会话数据 | 按用户；列表只展示前 6 色 | `DC:2830-2856`、`MSG:246-251` |
| 清空聊天记录 | 无 | — | — | 网页/后端均无实现 | 全仓库 grep `清空` 仅命中无关文案 |
| 群公告 | 无 | — | — | 规格只要求“信息页位置预留” | 同上 |

### 1.3 会话信息页的真实内容

`GI` 模板 `GI:1-102`：

- 群名展示 + 编辑入口：群主/副群主，或全员群 + 系统管理员（`GI:4-15`）。
- 群组 ID、群类型（`GI:17-21`）。
- 成员搜索：本地按昵称/邮箱过滤（`GI:23-29`、`GI:153-181`）。
- 机器人分组 + 成员分组，群主/群管理员标签（`GI:37-77`）。
- 添加成员按钮：`operableAdd`（`GI:243-249`）；添加弹窗使用 `UserSelect multiple-max=100 show-bot`（`GI:84-101`）。
- 没有置顶、免打扰、公告、清空、颜色。

---

## 2. 成员管理

### 结论

- 成员列表数据来自 `dialog/user`，可带 `getuser=1` 返回完整用户信息与在线状态（`DC:257-284`）。
- 添加成员：`dialog/group/adduser`，参数 `{dialog_id, userids}`；网页限制最多 100 人（`UserSelect` 的 `multiple-max`），**后端没有 100 上限**（`DC:3013-3034`）。
- 移除/退出：同一个接口 `dialog/group/deluser`；`userids` 为空表示自己退出，有值表示移出（`DC:3055-3078`）。
- 任命/罢免副群主：仅**主群主**可操作，且仅个人群（`GI:192-195`、`DC:3146-3179`、`DC:3187-3217`）。
- 踢人规则：主群主可踢除自己外任何人；副群主不能踢主群主和其他副群主；后端还保护群主与 `important` 成员（部门/项目/任务人员）。`GI:285-296`、`WD:527-605`。

### 2.1 权限矩阵

| 操作 | 网页判定 | 后端判定 | 证据 |
|---|---|---|---|
| 改群名/头像 | 群主/副群主；全员群需系统管理员 | `isOwner`（主/副）；全员群改名还需 `admin=1`；名称 2-100 字 | `W:108-110`、`DC:2945-2994` |
| 添加成员 | 有群主时群主/副群主，无群主时任意成员；全员群管理员 | 有群主时 `isOwner`；无群主任意成员 | `GI:243-249`、`DC:3013-3034` |
| 移除成员 | 主群主任意；副群主不能动主群主/其他副群主 | 主/副群主或邀请人；保护群主与重要成员；全员群仅管理员 | `GI:285-296`、`WD:527-605` |
| 任命/罢免副群主 | 仅主群主 | 仅主群主，个人群 | `GI:192-195`、`DC:3146-3217` |
| 转让群主 | 主群主，个人群 | 主群主，个人群；同步 role 0/1 | `W:123-125`、`DC:3098-3138` |
| 解散群组 | 主群主，个人群 | 主群主，个人群 | `W:129-131`、`DC:3234-3245` |
| 退出群组 | 非群主 | 群主/重要成员不可退出 | `W:118-120`、`WD:527-605` |

### 2.2 成员数据形态

- `dialog/user` 默认返回 `web_socket_dialog_users.*` + `users.bot`，过滤离职，按入群顺序（`DC:270-283`）。
- `dialog/user?getuser=1` 返回 `dialogUserBuilder()` 的用户基础字段 + `du.*`，并补 `online`（机器人恒在线）（`DC:264-269`）。
- 原生成员页建议直接使用 `getuser=1`，一次拿到昵称/头像/邮箱/机器人/在线/角色；角色仍以 `owner_id`、`deputy_ids` 判断。

### 2.3 群资料编辑

- 弹窗字段：头像（`ImgUpload` 512×512，`whcut=cover`）、名称（maxlength 20，仅个人群或全员群管理员可改）（`W:462-498`、`W:1050-1067`）。
- 后端：头像 `system/imgupload` 或直传路径；名称 2-100 字；全员群改名必须 `admin=1`（`DC:2945-2994`）。
- 机器人编辑字段：名称、头像、消息保留天数（1-999）、Webhook URL、Webhook 事件；仅 bot 主或系统管理员（`W:477-488`、`W:1294-1303`、`UC:2681-2717`、`UC:2743-2795`）。

### 2.4 机器人资料与 AI 提示词

- 机器人资料：`users/bot/info`（`UC:2681-2717`）→ `users/bot/edit`（`UC:2743+`）；`clear_day` 夹在 1-999；头像路径做 `Base::unFillUrl`，`avatar/` 开头会被清空。
- AI 提示词：`dialog/config` 读取、`dialog/config/save` 保存，字段 `{dialog_id, type:'ai_prompt', value}`（`W:3056-3067`、`W:3223-3239`）。
- 两者都不是信息页的子区块，而是独立弹窗；原生若按规格收进信息页，需要新增对应页面/分组。

### 2.5 单聊“查看详情”

- 网页打开 `UserDetail`：`getUserData`（`users/basic`，`ACT:903-930`）+ `getUserExtra`（`users/extra`，`ACT:729-758`），再拉 `dialog/common/list` 统计共同群（`DETAIL:247-265`、`DETAIL:369-401`）。
- 展示字段：昵称、头像、封面、共同群组数、最后在线、开始聊天、创建群组、职位、部门、邮箱、电话、生日、个人标签、项目与任务入口、标签管理。
- 原生目前**没有**用户资料页；`UserDetail` 是网页 Modal，原生页盖住网页时不可见。这是 D4 中“查看详情”唯一的硬缺口。

---

## 3. 会话内搜索

### 结论

- 网页搜索是“按 id 定位”，不是结果列表：输入 600ms 防抖后调用 `search/message`，`mode:'position'`、`search_type:'text'`，只拿 `data:[msg_id...]`；无结果提示“没有找到相关消息”；`searchLocation` 指针在结果间前后跳（`W:1486-1529`、`W:4522-4545`）。
- 服务端支持三种模式：`position` 只返回 id，`message` 返回消息详情 + `user` + `content_preview`/`relevance`，`dialog` 返回会话级结果；Manticore 优先，MySQL 回退（`SC:422-455`、`SC:467-501`、`SC:511-599`）。
- 搜索会校验 `dialog_id` 权限（`SC:443-445`），默认 `take` 50。
- 原生若要做“结果列表 + 高亮 + 点按定位”，用 `mode:'message'` 一次拿到 `type/msg/created_at/user/content_preview` 更合适；点按后再 `dialog/msg/list` 以 `position_id` 加载上下文。不要沿用网页只取 id 的做法，否则原生还得逐条再查。

### 证据

- 网页搜索框与计数：`W:138-154`；Esc 关闭：`W:4547-4554`。
- 定位加载：`onPositionId` 带 `position_id` 调 `getDialogMsgs`（`W:2330-2395`）。
- `dialog/msg/list` 的 `position_id` 会取前后各半页并补 `prev_id/next_id`（`DC:560-600`）。
- `search/message` 参数与返回模式：`SC:422-455`；`formatMessageResults`：`SC:511-599`。

---

## 4. 类型筛选与媒体/文件/链接/标注/待办列表

### 结论

- 网页头部标签页由 `has_*` 决定：标注 `has_tag`、事项 `has_todo`、图片 `has_image`、文件 `has_file`、链接 `has_link`，再加项目/任务/OKR 入口（`W:1183-1212`）。
- 选择类型后只是设置 `msgType`，列表仍走 `getDialogMsgs`，把 `msg_type` 传给 `dialog/msg/list`（`W:2283-2295`、`W:1712-1718`）。
- 后端允许的 `msg_type`：`tag`、`todo`、`link`、`text`、`image`、`file`、`record`、`meeting`；其他返回“参数错误”（`DC:555-568`）。
- **没有按月分组、没有媒体网格接口**。原生只能对分页结果按 `created_at` 自行分组。
- `mtype` 语义（`WDM:1389-1431`）：
  - 文本含 `<img >` → `mtype=image`（表情图除外为 `emoticon`），消息 `type` 仍是 `text`。
  - 文件扩展名为 jpg/jpeg/webp/png/gif → `mtype=image`，消息 `type=file`。
  - 因此 `msg_type=image` 会混入“文本内嵌图”；`msg_type=file` 不含图片文件。
- 网页还会在客户端补筛：`tag/todo/link` 按字段，其他按 `mtype`；有 `msgId` 时再按 `reply_id`（`W:2297-2321`）。
- `dialog/msg/list` 带 `msg_type` 时 `reDialog=false`，不会返回 `dialog/todo/top`（`DC:555-568`、`DC:624-628`）。

### 证据

- 类型切换：`onMsgType` 对 project/task/okr 直接打开外部页面，其余设置筛选（`W:3499-3521`）。
- 外部打开：项目 `goForward`、任务 `openTask`、OKR `openMicroApp`（`W:2890-2924`）。
- 图片/文件筛选的 `mtype` 定义：`WDM:1389-1431`。
- `has_*` 生成：`WD:386-408`。

---

## 5. 置顶消息条

### 结论

- 顶部条只在默认尺寸、非搜索、无类型筛选且有置顶消息时显示（`W:159-181`、`W:1247-1249`）。
- 数据来自会话 `top_msg_id/top_userid` + `dialogMsgTops`；`getDialogMsgs` 首次加载会带 `top`，也可单独 `dialog/msg/topinfo`（`ACT:4314-4321`、`ACT:3761-3777`、`DC:3704-3711`）。
- 置顶是**会话级**，任何成员都能置顶/取消（后端只 `checkDialog`，无权限判断）；切换后发送一条 `top` 系统消息并推 `updateTopMsg`（`DC:3644-3688`）。
- 返回 `{add, update:{dialog_id, top_msg_id, top_userid}}`；网页保存会话、置顶消息和系统消息（`W:4678-4716`）。
- 点击顶部条定位到原消息（`W:4718-4726`）；取消有确认（`W:4728-4736`）。

### 证据

- 顶部条模板：`W:159-181`。
- `topMsg`：`W:1214-1216`。
- `dialog/msg/top`：`DC:3644-3688`；`topinfo`：`DC:3704-3711`。
- `saveDialogMsgTop`：`ACT:4089-4111`。

---

## 6. 待办 Sheet

### 结论

- 底部条只在有 `todo_num`、默认尺寸、无引用时显示；列出当前用户未完成待办（`W:265-273`、`W:1222-1241`）。
- 点击待办：先看当前消息列表里有没有对应消息，没有就 `dialog/msg/one` 拉取；抽屉里只读展示消息 + “回到原文” + “完成”（`W:2400-2419`、`W:666-696`）。
- 完成：`dialog/msg/done {id}`，返回 `{add,update}`；网页更新待办、会话 `todo_num`、追加系统消息或更新已完成待办消息（`W:2439-2474`、`DC:2744-2805`）。
- 待办列表接口：`dialog/todo` 返回当前用户未完成、最多 50 条；待办结构含 `id/dialog_id/msg_id/userid/done_at/remind_at/msg_data`（`DC:300-314`、`app/Models/WebSocketDialogMsgTodo.php:8-30`）。
- 原生快照目前**没有 todos**，事件也没有 todo 变化；需要新增。

---

## 7. 回复线程页

### 结论

- 网页右侧抽屉复用 `DialogWrapper` 自身：传 `msgId=replyListId`、`isChildComponent`，输入框仍在，回复发到同一会话（`W:628-642`）。
- 子会话加载时把 `msg_id=root` 传给 `getDialogMsgs`，后端按 `reply_id` 过滤；客户端再按 `reply_id == msgId` 兜底（`W:1712-1718`、`W:2315-2319`、`DC:561-564`）。
- 回复数来自 `reply_num`，显示在消息底部（`V:76-79`）；点击 `onReplyList` 拿 `msg_id` 打开抽屉（`W:4187-4193`）。`reply_num` 在发送回复时 `increment`、撤回时 `decrement`（`WDM:1518`、`WDM:751-760`）。
- 原生可以直接复用“只读会话内核 + 输入框”的思路：`dialog.thread({rootId})` 拉该根消息的回复，发送时带 `replyId`。现有 `dialog.send` 没有显式 `replyId` 参数，靠 `dialog.quote` 设置引用；线程页需要新增可选的 `replyId`，否则会先出现引用条。

---

## 8. 合并转发详情

### 结论

- 卡片本身只展示标题、前 4 条预览、总数（`V-MERGE:1-33`）。
- 点击后 `dialog/msg/mergedetail {msg_id}` 拉原始消息列表，再用只读 `DialogWrapper`（`staticMsgs`）渲染（`W:698-716`、`W:4275-4293`、`DC:2482-2517`）。
- 后端返回 `msgs[{id,userid,type,msg,created_at}]`，包含已删除消息（`withTrashed`），不返回用户昵称/头像；原生需要按 `userid` 从成员或用户基础信息里补。
- 合并转发消息体由 `mergeForwardMsg` 生成：`sender_names/sender_total/msg_ids/preview[4]/count/forward_data`（`WDM:634-700`）。
- 原生当前只渲染摘要 `[聊天记录] 标题`，没有详情入口；需要新增卡片 body 和详情页。

---

## 9. 投票 / 接龙 / 会议 / 位置

### 9.1 投票

- 创建：`VOTE:1-68`（主题、选项至少 2、单选/多选、匿名/实名）；提交 `dialog/msg/vote POST {dialog_id,text,list,uuid,multiple,anonymous}`，成功 `saveDialogMsg(data)`（`VOTE:177-210`）。
- 消息体：`{text, list:[{id,text}], userid, uuid, multiple, anonymous, votes:[{userid,votes:number[]}], state}`（`DC:3618-3628`）。
- 渲染：头部“投票 / 多选|单选 / 匿名|实名”；未投票显示单选/多选；已投票显示进度条和（实名时）投票人头像；发起人且 `state==1` 时显示“再次发送/结束投票”（`V-VOTE:1-68`）。
- 交互：`dialog/msg/vote POST {dialog_id,uuid,vote,type}`，`type=vote/again/finish`；返回**所有同 uuid 消息**的更新数组，逐条 `saveDialogMsg`（`V:721-759`、`DC:3535-3628`）。
- 后端限制：同 uuid 只能投一次（“不能重复投票”）；`finish` 把 `state` 置 0；`again` 复制最近一条同 uuid 消息重新发送（`DC:3563-3605`）。
- 原生需要：可交互卡片（选项/进度/发起人操作）+ `msg.vote` 写请求；`msgSignature` 必须包含 `list/votes/uuid/state/multiple/anonymous`，否则投票结果不会刷新。

### 9.2 接龙

- 创建：`CHAIN:1-65`；默认主题 `#接龙`，列表首条 `type:'case'` 示例 + 当前用户 `type:'text'`；提交 `dialog/msg/wordchain POST {dialog_id,text,list,uuid}`，成功 `saveDialogMsg(data)`（`CHAIN:182-240`）。
- 消息体：`{text, list:[{id,type,userid,text}], userid, createid, uuid}`；`type='case'` 是示例行（`DC:3490-3508`）。
- 后端按 uuid 合并：新增条目生成毫秒级 id，只允许修改自己的条目；返回单条最新消息（`DC:3445-3512`）。
- 渲染：正文、示例行、条目折叠（第 3 条后显示“展开”）、底部“参与接龙”（`V-CHAIN:1-40`）。
- 交互：点击“参与接龙”把 `dialogDroupWordChain` 置为 `{type:'participate', dialog_id, msgData}`，由全局组件重新打开编辑（`V:713-719`）；创建入口由输入框加号设置 `{type:'create',dialog_id}`（`CHAT:1877-1912`）。
- 原生需要：可展开卡片 + 参与编辑 Sheet；同样需要 `msgSignature` 包含 `list/uuid/createid`。

### 9.3 会议

- 消息卡片：会议主题、创建人、频道 ID、已结束或点击加入（`V-MEET:1-38`）。
- 点击加入：`emitter.emit('addMeeting', {type:'join', name, meetingid, meetingdisabled:true})`（`V:616-626`）。
- 网页发起：加号“新会议” → `addMeeting {type:'create', dialog_id, userids?}`（`CHAT:1882`）；`MeetingManager.onAdd` 从 `dialog/user` 取非机器人成员并加上自己（`MEET:253-295`），确认后 `users/meeting/open`（`MEET:329-350`）；App 端拿到 token 后调用 `$A.eeuiAppSendMessage({action:'startMeeting', meetingParams:{name,token,channel,uuid,appid,avatar,username,video,audio,meetingid,sharelink,alert}})`（`MEET:351-380`）。
- 后端 `users/meeting/open`：`type=create/join`；create 生成 11 位 meetingid/channel、创建 Meeting、通过 `meeting-alert` bot 给受邀人发 `meeting` 消息；join 校验会议存在/未结束；返回会议 + `appid/uid/token/userimg/nickname/msgs`（`UC:1538-1632`）。
- 原生 `startMeeting` 已存在：`registerMessage('startMeeting', (page,payload)=>startMeeting(page,payload.meetingParams))`（`resources/app/src/features/meeting/index.ts:4-5`）；`startMeeting` 解析参数、去重、创建 `MeetingSession` 并推 `/meeting`（`registry.ts:39-73`）；`MeetingSession` 绑定 `PageHandle`，通过 `page.invokeWindow('__onMeetingEvent')` 回调（`session.ts:55-65`、`session.ts:89`）。
- **关键约束**：`PageHandle` 只由 WebView 注册（`resources/app/src/bridge/pages.ts`），原生会话页不是 PageHandle。因此原生会话页不能直接调用 `startMeeting(nativePage, ...)`；应由网页侧壳请求执行 `users/meeting/open` + `$A.eeuiAppSendMessage`，web 层虽然被原生页盖住但仍是唯一 WebView，PageHandle 仍然有效。
- 会议页本身在 `_layout.tsx:31-35` 注册，Android 使用 `transparentModal` 避免下层 WebView 卸载；不需要为 D4 重写。

### 9.4 位置

- 消息卡片：标题、地址、地图缩略图背景（`V-LOC:1-35`）。
- 发送：`dialog/msg/sendlocation POST {dialog_id,type,lng,lat,title,distance,address,thumb}`；`type` 只接受 `baidu/amap/tencent`（`DC:1883-1919`）。
- 签到入口来自机器人 `quick_msgs`：`locat-checkin` 仅在 App、签到功能开启、`modes` 含 `locat`、对应地图 key/point 配置齐全时下发；`manual-checkin` 是普通快捷文本（`app/Models/UserBot.php:201-215`）。
- App 选点流程：`openAppMapPage` 打开 `/tools/map/index.html` 子 WebView，写入 variate `location::channel`，监听子页 `pause`，读取选点并做半径校验，再 `dialog/msg/sendlocation`（`ACT:1371-1410`、`W:2070-2091`、`W:2006-2031`）。
- 原生没有地图选点页；本批建议复用 `/web` 子页面（`resources/app/src/bridge/navigation.ts:40-50`、`resources/app/src/app/web.tsx`），或至少不要把地图能力列为原生重写项。

---

## 10. 电话 / 匿名 / 举报 / 禁言停用

### 10.1 拨打电话

- 入口仅单聊、非机器人、App 环境（`CHAT:626-628`），“+”面板的“拨打电话”（`CHAT:124-127`）。
- 流程：确认 → `dialog/tel {dialog_id}` → 返回 `{tel, add}`；若 `add` 存在则保存系统提示消息；随后 `$A.eeuiAppSendMessage({action:'callTel', tel})`（`W:2719-2746`、`DC:393-426`）。
- 后端限制：仅单聊、对方有电话、自己不是临时用户；会向会话发一条“查看了联系电话”的 `notice`（`DC:393-426`）。
- 原生已有 `callTel` → `Linking.openURL('tel:')`（`resources/app/src/bridge/messages/index.ts:21-24`）。原生会话页只需要拿到 `tel`，可由壳请求 `dialog.action tel.get` 返回。

### 10.2 匿名消息

- 入口仅单聊、非机器人（`CHAT:630-632`）；弹窗最多 2000 字（`W:2748-2783`）。
- 接口：`dialog/msg/sendanon POST {userid,text}`；要求系统 `anon_message=open`、对方不是机器人且未离职、1-2000 字；通过 `anon-msg` 机器人发送到对方会话（`DC:1625-1664`）。
- 注意：发送成功后**当前会话不会出现消息**；网页只提示成功。原生不能期待本地消息回显。
- 原生需要独立输入 Sheet；成功后关闭即可。

### 10.3 举报

- 7 种类型：10 诈骗诱导转账、20 引流下载其他APP付费、30 敲诈勒索、40 照片与本人不一致、50 色情低俗、60 频繁广告骚扰、70 其他问题（`COMPLAINT:48-57`）。
- 原因 maxlength 500（`COMPLAINT:19-21`）；图片最多 5 张（`COMPLAINT:23`），走 `ImgUpload` → `system/imgupload`（`resources/assets/js/components/ImgUpload.vue:112`、`SYS:1039-1070`）。
- 提交：`complaint/submit {dialog_id,type,reason,imgs:[{path}]}`；后端校验类型/原因，写入 Complaint 并通知管理员（`COMPLAINT:70-95`、`CC:107-150`）。
- 原生需要表单页 + 图片上传；图片可复用 D2 的上传/压缩能力，最终仍以 `{path}` 数组提交。

### 10.4 禁言 / 账号停用

- 会话数据里的 `dialog_mute` 由群类型决定：单聊 `user_private_chat_mute`、个人群 `user_group_chat_mute`、全员群 `all_group_mute`（`WD:347-377`）。
- 网页判定：`dialog_mute === 'close' && !userIsAdmin` 为禁言；否则看 `is_disable`（`W:1312-1321`、`W:284-290`）。
- 原生已实现：`toNativeDialog.inputDisabled` 输出“禁言发言”或“此账号已停用”（`BRIDGE:202-219`），`DialogScreen` 传给输入区（`N-SCREEN:315`）。
- D4 只需在信息页展示/切换免打扰时保证 `dialog.info` 能刷新；`inputDisabled` 本身不需要新逻辑。

---

## 11. 实现代价与回退方案

### 11.1 可以复用、代价低

| 能力 | 复用方式 |
|---|---|
| 会议 | 原生会议页已存在；网页壳请求执行 `users/meeting/open` + `eeuiAppSendMessage('startMeeting')`，原生只负责发起和失败提示 |
| 电话 | 网页壳请求拿 `tel`；原生 `callTel` 已接通 `tel:` |
| 位置消息卡片 | 原生渲染标题/地址/缩略图；点击可打开地图链接或只读页 |
| 位置签到 | 复用网页 `/tools/map/index.html` 子 WebView（`/web` 子页），不重写地图 |
| 合并转发详情 | 原生只读消息列表渲染，数据由 `dialog/msg/mergedetail` 提供 |
| 投票/接龙卡片 | 原生渲染 + 两个写请求，不需要新后端 |
| 举报 | 原生表单 + 复用上传，后端接口现成 |
| 机器人资料 | 原生表单，接口现成；字段不多 |

### 11.2 代价高、本批应谨慎

| 能力 | 代价 | 建议 |
|---|---|---|
| 用户详情（查看详情） | 字段多（共同群、标签、项目与任务、在线、邮箱/电话），网页是独立复杂弹窗；原生无对应页 | D4 先做“轻量资料页”（基础信息 + 开始聊天 + 创建群组 + 举报），共同群/标签/项目入口后置；或明确此项仍走网页（但原生页盖住网页时不可见，需 `/web` 子页） |
| 媒体网格 | 网页没有网格，只有扁平分页；需按月分组、处理文本内嵌图、图片文件、视频 | 先做“图片/视频列表 + 月分组”，不要一次做完整网格；链接/文件/标注/待办仍用列表 |
| 搜索页 | 网页只给 id，无结果列表；要做高亮需用 `mode=message` 并自行渲染 | 原生搜索页用 `mode=message`，点按后 `dialog/msg/list position_id` 定位；不要逐条再查 |
| 群公告 | 后端无字段、无接口 | 只预留 UI 行，不实现读写 |
| 清空聊天记录 | 后端无接口 | 从 D4 验收删除，或单独立项加接口 |

### 11.3 网页层能否盖在原生页上

- 原生页之间是 Stack 路由；H5 层由 `openH5Layer(route)` 推入（`coordinator.ts:284-292`），目前只有 `shared-native-test` 调用。没有“从原生页打开某个网页面板”的通用 API。
- 网页会话窗口是 iView Modal，不是路由；原生页压在上面时，Modal 仍在底层 WebView 中，用户看不到（`shared-webview.md:20`）。
- 因此 D4 不能采用“原生页上再开网页弹窗”的方案。可行替代只有：
  1. 原生页面/Sheet；
  2. `/web` 子页面（`eeuiAppOpenPage` / bridge `openPage`），它是独立 WebView，能盖在原生页上，但不是共享 WebView，状态与网页主页面不共享；
  3. `openH5Layer` 仅适合“原生页 → 新 H5 层”的原型场景，不适合作为 D4 的通用面板机制。

---

## 12. 原生契约缺口

### 12.1 实体

| 缺口 | 现状 | 需要 |
|---|---|---|
| `NativeDialog` 缺字段 | 只有 id/type/name/avatar/peopleNum/bot/online/inputDisabled/unreadOneId/unread/mentionIds/otherUnread（`N-TYPES:214-235`） | `groupType`、`ownerId`、`deputyIds`、`botOwnerId`、`email`、`silence`、`topAt`、`topMsgId`、`quickMsgs`、`hasTag/hasTodo/hasImage/hasFile/hasLink`、`dialogUser`（单聊对方） |
| `DialogSnapshot` 缺置顶/待办 | 只有 dialog/msgs/hasMore/loading/me/labels/composer（`N-TYPES:293-304`） | `top: NativeMsg | null`、`todos: NativeTodo[]`；`me.isAdmin` |
| `DialogLabels` 无 D4 文案 | D0-D2（`N-TYPES:237-291`） | 信息页/成员/搜索/置顶/待办/举报/会议/投票/接龙等字段 |
| 消息 body 无交互卡片 | `buildBody` 对 vote/word-chain/meeting/location/merge-forward 全部走 `summary`（`BRIDGE:340-407`） | 新增 `vote`、`wordchain`、`meeting`、`location`、`mergeForward` kind 及字段 |
| `msgSignature` 缺交互字段 | 只含通用字段与 text/path/thumb/name 等（`BRIDGE:229-248`） | 增加 vote 的 `list/votes/uuid/state/multiple/anonymous`、word-chain 的 `list/uuid/createid`、meeting 的 `meetingid/end_at`、location 的 `title/address`；merge-forward 的 `count/preview/sender_names` 创建后不再变化，可只在首次转换时读取，不必入签名 |

### 12.2 请求与事件

- `DialogRequests` 只有 D0-D2（`N-TYPES:309-389`），没有成员、搜索、列表、线程、合并详情、top、todos、机器人、用户资料、举报、会议、电话、匿名、投票、接龙、签到。
- `DialogEvents` 只有 msgs/info/composer/gone（`N-TYPES:392-401`），没有 top/todo/members 变化。
- `dialog.watch` 的 `dialog.info` 只推 `NativeDialog`；`dialog.info` 的签名也不含 `top_msg_id`、`silence`、`has_*` 等，所以信息页/置顶条无法实时更新（`BRIDGE:202-225`、`BRIDGE:973-1001`）。
- `dialog.loadPrev` 只支持“当前最旧消息的 prev_id”，不支持按 `position_id` 定位（`BRIDGE:1019-1051`）。搜索结果跳转需要新请求。
- `dialog.send` 不带显式 `replyId`（`N-TYPES:321`）；线程页需要扩展。

### 12.3 渲染

- 原生摘要图标只映射 file/video/record/vote/meeting/unknown（`N-BUBBLE:440-444`）；word-chain/location/merge-forward 会落到 `unknown`。
- 摘要只在 `body.kind==='summary'` 时渲染文本（`N-BUBBLE:401-404`），没有卡片结构。
- 加号面板只有相册/拍摄/文件（`PlusPanel.tsx:129-133`），D4 的会议/电话/匿名/接龙/投票/签到入口都还没有。
- 导航栏右侧为空（`N-SCREEN:257`），标题区不可点；信息页入口、搜索按钮、电话按钮都缺失。

---

## 13. 建议的 D4 壳协议

> 以下为建议，不是现有实现。命名沿用以 `dialog.` 开头、读请求返回数据、写请求走 `dialog.action` 的风格。

### 13.1 快照与实体扩展

```ts
NativeDialog {
  // 现有字段...
  groupType?: 'user' | 'project' | 'task' | 'okr' | 'all' | 'department'
  ownerId?: string
  deputyIds?: string[]
  botOwnerId?: number     // 会话数据里的 bot 字段：机器人会话为 bot 主 userid，0 表示非机器人
  email?: string           // 用于 isAiBot 判断
  silence?: boolean
  topAt?: string
  topMsgId?: string
  quickMsgs?: QuickMsg[]
  hasTag?: boolean; hasTodo?: boolean; hasImage?: boolean; hasFile?: boolean; hasLink?: boolean
  dialogUser?: { userid: string; nickname: string; userimg: string } | null
}

DialogSnapshot {
  // 现有字段...
  top: NativeMsg | null
  todos: NativeTodo[]
  me: { userid: number; isAdmin: boolean }
}

NativeMsgBody +=
  | { kind: 'vote'; text: string; list: VoteOption[]; votes: VoteRecord[]; uuid: string; multiple: boolean; anonymous: boolean; state: 0 | 1; mine: boolean; myVotes: string[] }
  | { kind: 'wordchain'; text: string; list: ChainItem[]; uuid: string; createId: string }
  | { kind: 'meeting'; name: string; meetingId: string; userId: string; endAt: string | null }
  | { kind: 'location'; title: string; address: string; thumb: string; lng: number; lat: number; mapType: string }
  | { kind: 'mergeForward'; title: string; preview: MergePreview[]; count: number; msgIds: string[] }
```

### 13.2 读请求

| 方法 | 参数 | 返回 | 网页实现 |
|---|---|---|---|
| `dialog.members` | `{dialogId}` | `{members: DialogMember[]}`（userid/nickname/avatar/bot/online/owner/deputy/email） | `dialog/user?getuser=1`（`DC:264-283`） |
| `dialog.memberCandidates` | `{dialogId, key}` | `{users}` | 复用 `users/search`（`UserSelect.vue:696-748`：`keys:{key,dialog_id,bot}`） |
| `dialog.search` | `{dialogId, key, take?}` | `{items:[{id,userid,type,createdAt,preview}]}` | `search/message mode=message`（`SC:511-599`） |
| `dialog.position` | `{dialogId, msgId}` | `{msgs, hasMore}` | `dialog/msg/list position_id`（`DC:560-600`） |
| `dialog.list` | `{dialogId, filter, beforeId?}` | `{items, hasMore}` | `dialog/msg/list msg_type` + `prev_id`（`DC:522-605`） |
| `dialog.thread` | `{dialogId, rootId, beforeId?}` | `{root, msgs, hasMore}` | `dialog/msg/list msg_id=rootId`（`DC:561-564`） |
| `dialog.mergeDetail` | `{msgId}` | `{msgs}` | `dialog/msg/mergedetail`（`DC:2482-2517`） |
| `dialog.bot` | `{dialogId}` | `{bot, aiPrompt}` | `users/bot/info` + `dialog/config`（`UC:2681-2717`、`W:3056-3067`） |
| `dialog.top` | `{dialogId}` | `{top: NativeMsg | null}` | `dialog/msg/topinfo`（`DC:3704-3711`） |
| `dialog.todos` | `{dialogId}` | `{todos: NativeTodo[]}` | `dialog/todo`（`DC:300-314`） |
| `dialog.user` | `{userid}` | `{basic, extra, commonDialogTotal}` | `users/basic` + `users/extra` + `dialog/common/list only_count`（`ACT:903-930`、`ACT:729-758`、`DETAIL:369-389`） |

### 13.3 写请求（统一 `dialog.action`）

| `name` | 参数 | 对应现有接口 | 成功后的网页状态 |
|---|---|---|---|
| `conversation.pin` | `{dialogId}` | `dialog/top` | `saveDialog` |
| `conversation.mute` | `{dialogId, silence}` | `dialog/msg/silence` | `saveDialog` |
| `conversation.mark` | `{dialogId, type:'read'/'unread'}` | `dialogMsgMark` / `dialog/msg/mark` | 会话未读字段 |
| `conversation.hide` | `{dialogId}` | `dialog/hide` | `saveDialog`；当前会话则关闭 |
| `conversation.color` | `{dialogId, color}` | `dialog/msg/color` | `saveDialog` |
| `group.update` | `{dialogId, name?, avatar?}` | `dialog/group/edit` | `saveDialog` |
| `group.addMembers` | `{dialogId, userids}` | `dialog/group/adduser` | 重新拉成员 |
| `group.removeMember` | `{dialogId, userid}` | `dialog/group/deluser` | 重新拉成员 |
| `group.addDeputy` / `group.removeDeputy` | `{dialogId, userid}` | `dialog/group/adddeputy` / `deldeputy` | 重新拉成员 |
| `group.transfer` | `{dialogId, userid}` | `dialog/group/transfer` | `saveDialog` |
| `group.disband` | `{dialogId}` | `dialog/group/disband` | `forgetDialog` + 关闭 |
| `group.exit` | `{dialogId}` | `dialog/group/deluser`（空 userids） | `forgetDialog` + 关闭 |
| `group.create` | `{name, userids, avatar?}` | `dialog/group/add` | 打开新会话 |
| `bot.update` | `{dialogId, name, avatar, clearDay, webhookUrl, webhookEvents}` | `users/bot/edit` | `saveUserBasic` + `saveDialog(name)` |
| `bot.aiPrompt` | `{dialogId, value}` | `dialog/config/save` | `saveDialog` |
| `complaint.submit` | `{dialogId, type, reason, imgs}` | `complaint/submit` | 关闭表单 |
| `meeting.start` | `{dialogId?, type:'create'/'join', name?, meetingid?, userids?}` | `users/meeting/open` + `eeuiAppSendMessage` | 保存 `data.msgs`、更新最后消息 |
| `tel.get` | `{dialogId}` | `dialog/tel` | 保存 `add`、更新最后消息 |
| `checkin.start` | `{dialogId, config}` | `openAppMapPage` + `dialog/msg/sendlocation` | 发送消息 |
| `msg.sendAnon` | `{dialogId, userid, text}` | `dialog/msg/sendanon` | 无本地消息 |
| `msg.sendLocation` | `{dialogId, type,lng,lat,title,distance,address,thumb}` | `dialog/msg/sendlocation` | 发送成功 |
| `msg.vote` | `{dialogId, uuid?, text?, list?, multiple?, anonymous?, vote?, type}` | `dialog/msg/vote` | 逐条 `saveDialogMsg` |
| `msg.wordchain` | `{dialogId, uuid?, text, list}` | `dialog/msg/wordchain` | `saveDialogMsg` |
| `msg.top` | `{dialogId, msgId}` | `dialog/msg/top` | `saveDialog` + `saveDialogMsgTop` + `saveDialogMsg(add)` |
| `msg.todoDone` | `{id}` | `dialog/msg/done` | `saveDialogTodo` + `saveDialog(todo_num)` + 系统消息 |
| `dialog.send` 扩展 | 增加可选 `replyId` | 现有 `dialog.send` | 线程页发送 |

### 13.4 事件

| 事件 | 载荷 | 触发 |
|---|---|---|
| `dialog.top` | `{dialogId, top: NativeMsg | null}` | 置顶/取消置顶，或收到 `updateTopMsg` |
| `dialog.todos` | `{dialogId, todos: NativeTodo[]}` | 待办新增/完成/删除 |
| `dialog.members` | `{dialogId, members}` | 成员加入/移出/角色变化 |
| `dialog.info` 扩展 | 增加 `topMsgId/ownerId/deputyIds/silence/has_*` | 会话本体或成员变化 |

### 13.5 原生页面

| 页面 | 用途 | 是否必须原生 |
|---|---|---|
| `/dialog-info` | 会话信息页（群设置 / 单聊资料 / 机器人入口 / 置顶 / 免打扰 / 颜色 / 公告占位 / 举报 / 退出/转让/解散） | 是 |
| `/dialog-members` | 成员列表/多选/移除/副群主 | 是 |
| `/dialog-search` | 搜索页（结果列表 + 高亮 + 定位） | 是 |
| `/dialog-media` | 图片/视频网格（按月分组），可扩展文件/链接/标注/待办 tab | 是（可先做列表） |
| `/dialog-thread` | 回复线程页（只读内核 + 输入框） | 是 |
| `/dialog-merge` | 合并转发详情（只读消息列表） | 是 |
| `/dialog-complaint` | 举报表单 | 是 |
| `/dialog-bot` | 机器人资料 / AI 提示词 | 是 |
| `/dialog-user` | 单聊对方资料（轻量版） | 建议原生；完整版可后置 |
| 投票/接龙编辑 Sheet | 创建/参与 | 原生 Sheet，可挂在 `/dialog` 内 |
| 待办 Sheet / 置顶条 | 会话内浮层 | 原生，`/dialog` 内 |
| 会议 | 复用 `/meeting` | 已存在 |
| 地图签到 | 复用 `/web` 子页 | 不原生 |

注册方式参照 `NATIVE_PAGES`（`coordinator.ts:33-39`）。注意 `dialog` 本身目前只在开发包注册；D4 新增页面也应在开发包先验证，正式包保留网页回退。

### 13.6 文案

网页 `labels()` 目前只下发 D0-D2（`BRIDGE:56-116`），D4 字段需要同步加到 `DialogLabels`（`N-TYPES:237-291`）和 `labels()`。以下为精确匹配 `language/original-web.txt` 的结果：

**已登记，可直接 `$L` 使用：**

群组设置、群成员、添加群成员、确定添加、群主、群管理员、任命群管理员、罢免群管理员、转让群主、转让群主身份、选择新的群主、确定转让、解散群组、退出群组、举报投诉、举报类型、请输入举报原因、举报成功、搜索消息、消息免打扰、允许消息通知、标记已读、标记未读、不显示该会话、置顶、取消置顶、置顶人员、在线、群名、群组 ID、群类型、搜索成员、选择成员、新增成员、没有符合条件的数据、修改资料、查看头像、查看详情、创建群组、修改提示词、机器人设置、消息保留、Webhook事件、群机器人、会话管理、更多、图片、文件、链接、标注、事项、消息、待办、待办消息、完成、回到原文、回复消息、聊天记录、投票、接龙、会议、位置、会议主题、会议创建人、频道ID、会议已结束、点击加入会议、新会议、加入会议、拨打电话、匿名消息、发送匿名消息、定位签到、签到、手动签到、发起投票、发起接龙、立即投票、结束投票、再次发送、参与接龙、展开、多选、单选、匿名、实名、共(*)条消息、请选择后投票、确定结束投票？、再次发送投票？、已发送、禁言发言、此账号已停用、发送失败、版本过低、服务器版本过低，请升级服务器。、温馨提示、会议设置、邀请成员、取消、确定、删除、保存、提交、发送、搜索、选择、返回、关闭、完成。

**需要新增登记（建议文案）：**

会话信息、用户信息（单聊标题；群聊可直接复用已登记的“群组设置”）、移除成员、移出群组、群公告、清空聊天记录、会话颜色、媒体、置顶消息、离线、已投票、你已投票、投票成功、群名称至少2个字、对方未设置联系电话、确定要移出该成员吗？、确定要退出群组吗？、确定要解散群组吗？、最多(*)人、语音会议、视频会议、参会人、顶部的消息。

其中后端错误文案“群名称至少2个字”“对方未设置联系电话”会直接展示，建议原样登记；确认框若沿用网页的“你确定要退出群组吗？”等已有文案，可少新增 3 条。

---

## 14. 分批建议

### D4a：入口与设置（先满足“菜单每一项有原生入口”）

- 导航栏：标题区点击进入信息页；右侧加搜索按钮；单聊加电话按钮。
- 信息页：群名/头像、成员宫格、置顶、免打扰、颜色、公告占位、举报、退出/转让/解散；单聊：对方资料入口、创建群组、举报、机器人资料/AI 提示词。
- 成员页：列表、添加（多选 + 搜索，最多 100）、移除、副群主。
- 搜索页：`search/message mode=message` + 定位。
- 置顶条、待办 Sheet。
- 举报页、电话、匿名、机器人资料。
- 这一批完成后，12 个菜单命令和 5 个会话设置项都有原生入口；不包含“清空记录/群公告读写”。

### D4b：内容列表与线程

- 媒体页（先图片/视频网格 + 月分组，再文件/链接/标注/待办 tab）。
- 回复线程页、合并转发详情页。
- 投票/接龙卡片与创建/参与 Sheet。
- 这一批依赖 `msgSignature` 扩展和 `body` 新 kind。

### D4c：会议、位置与边角

- 会议发起/加入（网页壳请求 + 原生会议页）。
- 位置签到（复用 `/web` 地图子页）与位置卡片。
- 快捷消息条（`quick_msgs`）、加号面板补全（会议/电话/匿名/接龙/投票）。
- 轻量用户资料页；完整共同群/标签/项目入口后置。

### 顺序理由

- D4a 先打通“有入口”，避免验收被菜单项卡住；搜索、成员、设置都能独立验证。
- D4b 需要先补契约（签名/body），并且会改动消息渲染核心，放在设置页稳定之后。
- D4c 依赖外部页面（会议、地图）和较低频入口，风险最高，最后做。

---

## 附录 A：接口总表

| 能力 | 方法/URL | 类型 | 关键参数 | 返回 | 证据 |
|---|---|---|---|---|---|
| 成员列表 | `dialog/user` | GET | `dialog_id, getuser?` | 成员数组；`getuser=1` 含用户基础信息/online | `DC:257-284` |
| 待办列表 | `dialog/todo` | GET | `dialog_id?` | 未完成待办 ≤50 | `DC:300-314` |
| 会话置顶 | `dialog/top` | GET | `dialog_id` | `{id,top_at}` | `DC:330-344` |
| 隐藏会话 | `dialog/hide` | GET | `dialog_id` | `{id,hide}` | `DC:360-377` |
| 电话 | `dialog/tel` | GET | `dialog_id` | `{tel,add}` | `DC:393-426` |
| 消息列表 | `dialog/msg/list` | GET | `dialog_id,msg_id,position_id,prev_id,next_id,msg_type,take` | list + time；reDialog 时含 dialog/todo/top | `DC:522-630` |
| 单条消息 | `dialog/msg/one` | GET | `msg_id` | 消息 | `DC:712-725` |
| 标记读/未读 | `dialog/msg/mark` | GET | `dialog_id,type,after_msg_id?` | 未读字段 | `DC:2246-2290` |
| 免打扰 | `dialog/msg/silence` | GET | `dialog_id,type` | `{id,silence}` | `DC:2312-2352` |
| 颜色 | `dialog/msg/color` | GET | `dialog_id,color` | 会话 | `DC:2830-2856` |
| 匿名消息 | `dialog/msg/sendanon` | POST | `userid,text` | 发送结果 | `DC:1625-1664` |
| 位置消息 | `dialog/msg/sendlocation` | POST | `dialog_id,type,lng,lat,title,distance,address,thumb` | 消息 | `DC:1883-1919` |
| 合并详情 | `dialog/msg/mergedetail` | GET | `msg_id` | `{msgs}` | `DC:2482-2517` |
| 待办完成 | `dialog/msg/done` | GET | `id` | `{add,update}` | `DC:2744-2805` |
| 创建群 | `dialog/group/add` | POST | `chat_name,userids,avatar?` | 会话 | `DC:2882-2943` |
| 群资料 | `dialog/group/edit` | POST | `dialog_id,avatar?,name?/chat_name?,admin?` | `{id,name,avatar}` | `DC:2945-2994` |
| 加成员 | `dialog/group/adduser` | GET | `dialog_id,userids` | 成功 | `DC:3013-3034` |
| 移出/退出 | `dialog/group/deluser` | GET | `dialog_id,userids?` | 成功 | `DC:3055-3078` |
| 转让 | `dialog/group/transfer` | GET | `dialog_id,userid` | 成功 | `DC:3098-3138` |
| 副群主 | `dialog/group/adddeputy` / `deldeputy` | POST | `dialog_id,userid` | 成功 | `DC:3146-3217` |
| 解散 | `dialog/group/disband` | GET | `dialog_id` | 成功 | `DC:3234-3245` |
| 接龙 | `dialog/msg/wordchain` | POST | `dialog_id,text,list,uuid?` | 消息 | `DC:3445-3512` |
| 投票 | `dialog/msg/vote` | POST | `dialog_id,text,list,uuid?,multiple,anonymous,type,vote?` | 消息数组 | `DC:3535-3628` |
| 置顶消息 | `dialog/msg/top` | GET | `msg_id` | `{add,update}` | `DC:3644-3688` |
| 置顶信息 | `dialog/msg/topinfo` | GET | `dialog_id` | 消息或 null | `DC:3704-3711` |
| 搜索 | `search/message` | GET | `key,search_type,take,mode,dialog_id` | position→ids；message→详情 | `SC:422-455`、`SC:511-599` |
| 会议 | `users/meeting/open` | GET | `type,meetingid,name,userids,sharekey,username,userimg` | 会议 + Agora 凭据 | `UC:1538-1632` |
| 机器人信息 | `users/bot/info` | GET | `id` | `{id,name,avatar,clear_day,webhook_url,webhook_events,system_name}` | `UC:2681-2717` |
| 机器人编辑 | `users/bot/edit` | POST | `id?,name,avatar,clear_day,webhook_url,webhook_events,session?` | 机器人 | `UC:2743+` |
| 用户基础 | `users/basic` | GET | `userid` | 基础字段数组 | `UC:854-885` |
| 用户扩展 | `users/extra` | GET | `userid` | birthday/address/introduction/tags/works_visible | `UC:896-950` |
| 举报 | `complaint/submit` | POST | `dialog_id,type,reason,imgs` | 成功 | `CC:107-150` |
| 图片上传 | `system/imgupload` | POST | `image64` 或 multipart `image` | `{url,path,thumb}` | `SYS:1039-1070` |

## 附录 B：菜单覆盖映射

| 规格里的菜单项 | 真实位置 | D4 建议入口 |
|---|---|---|
| 置顶会话 | 会话列表右键 `MSG:215-220` | 信息页“置顶” |
| 免打扰 | 会话列表右键 `MSG:228-233` | 信息页“消息免打扰” |
| 群设置 | 右上 `groupInfo` `W:105-107` | 信息页 |
| 退出 | 右上 `exit` `W:118-120` | 信息页底部 |
| 转让 | 右上 `transfer` `W:123-125` | 信息页底部（仅群主/个人群） |
| 解散 | 右上 `disband` `W:129-131` | 信息页底部（仅群主/个人群） |
| 举报 | 右上 `report`（3 个分支） | 信息页“举报投诉” |
| 清空 | **不存在** | 不做或新增后端接口 |
| 搜索消息 | 右上 `searchMsg` `W:81-83` | 导航栏搜索按钮 |
| 独立窗口 | 右上 `single`（Electron） | 原生无此概念，不迁移 |
| 查看详情 | 右上 `previewDetail` `W:88-90` | 单聊信息页/资料页 |
| 修改资料 | 右上 `modifyNormal` | 信息页 |
| 修改提示词 | 右上 `modifyAi` | AI 会话信息页 |
| 创建群组 | 右上 `openCreate` `W:97-99` | 单聊信息页 |
| 查看头像 | 右上 `previewAvatar` `W:111-113` | 信息页头像 |
| 标记已读/未读 | 会话列表右键 `MSG:221-227` | 信息页或会话菜单 |
| 不显示该会话 | 会话列表右键 `MSG:240-245` | 信息页“不显示” |
| 会话颜色 | 会话列表右键 `MSG:246-251` | 信息页“颜色” |
