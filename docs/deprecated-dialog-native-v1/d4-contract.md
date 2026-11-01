# D4 契约：会话信息、内容列表与卡片

> 权威类型：`resources/app/src/features/dialog/types.ts`（本文件只解释，不重复定义）。
> 总规格：`resources/app/docs/shared-webview-dialog.md`；现状调研：`resources/app/docs/d4-grounding.md`；D3 先例：`resources/app/docs/d3-contract.md`。
> 原则：**网页算状态与文案，原生只渲染**；所有 id 为字符串；写请求一律独立命名（不引入统一的 `dialog.action`）；D0–D3 已有字段、请求与页面保持不变。

---

## 1. 范围与不变量

### 1.1 覆盖范围

- **D4a（入口与设置）**：导航栏入口（标题进信息页、搜索、电话）、会话信息页、成员页、会话内搜索页、举报页、机器人资料 / AI 提示词、轻量用户资料页、匿名消息输入、顶部置顶条、底部待办条。
- **D4b（内容与卡片）**：媒体页（图片 / 视频 / 文件 / 链接 / 标注）、回复线程页、投票卡片与面板、接龙卡片与面板。
- **D4c（会议、位置与边角）**：会议发起 / 加入与会议卡片、位置卡片、定位签到、快捷消息条、加号面板补全、禁言 / 停用提示。

### 1.2 不变量

- 所有写操作由网页执行（`store.dispatch('call')` / `$A` / WebSocket）；成功后网页先更新 store，再由 watcher 经 `dialog.msgs` / `dialog.info` / `dialog.members` / `dialog.top` / `dialog.todos` 回推。原生不直接调后端接口。
- 权限位全部由网页计算（群主 / 副群主 / 群类型 / 系统管理员 / App 环境），原生不推断角色，只看 `NativeDialog.permissions` 的布尔值。
- 文案一律由网页 `$L` 翻译后经 `dialog.labels` / 消息 body / 事件下发；原生禁止拼接翻译，模板里的 `(*)` 由原生 `replace` 替换。
- 页面全部为原生整页（`src/app/dialog-*.tsx`），不复用网页 Modal；唯一的外部子页是地图签到复用的 `/tools/map/index.html` 子 WebView。
- **不做**：清空聊天记录、群公告（网页与后端均无接口）；Electron 独立窗口。会话级设置（会话置顶 / 免打扰 / 标记已读未读 / 不显示该会话 / 颜色）**纳入 D4a 信息页**（2026-10-31 拍板：D5 是 AI 批次，不后置）。
- 不新增后端 PHP 接口；不改 `app/Module/Base.php`、`resources/assets/js/store/actions.js` 等冻结文件（网页新逻辑放新的 utils 文件，内部调用现有 action）。

---

## 2. 数据契约增量

### 2.1 `NativeDialog`（`types.ts:429-482`）

| 字段 | 含义 | 网页来源 |
| --- | --- | --- |
| `groupType` | `user` 个人群 / `project` / `task` / `okr` / `all` 全员群 / `department` | `dialog.group_type` |
| `ownerId` | 主群主 userid，0 表示无 | `dialog.owner_id` |
| `deputyIds` | 副群主 userid 列表 | `dialog.deputy_ids` |
| `botOwnerId` | 机器人主 userid，0 表示非机器人会话 | `$A.runNum(dialog.bot)` |
| `email` | 机器人邮箱，用于 `isAiBot` 判定 | `dialog.email` |
| `topUser` | 置顶人昵称头像 | `dialog.top_userid` 经 `senderOf` 解析 |
| `quickMsgs` | 底部快捷消息条 | `dialog.quick_msgs` 原样（`W:1219`、`UserBot.php:201-215`） |
| `hasTag/hasTodo/hasImage/hasFile/hasLink` | 类型页签可用性 | `dialog.has_*`（`WD:386-408`） |
| `dialogUser` | 单聊对方 userid / 昵称 / 头像 | `dialog.dialog_user` |
| `permissions` | 权限位（见 2.7） | 网页计算 |
| `topAt` | 会话置顶时间，空串未置顶 | `dialog.top_at` |
| `silence` | 是否免打扰 | `!!dialog.silence` |
| `color` | 会话颜色，空串默认 | `dialog.color` |
| `colorOptions` | 可选颜色列表 `{color,label}[]`（含默认） | 网页会话列表右键颜色菜单的同一数据源 |

`topSummary`（D3 已加）继续由网页计算，供顶部置顶条单行展示。

### 2.2 `DialogSnapshot`（`types.ts:796-811`）

```ts
me: { userid: number; isAdmin?: boolean };  // D4：isAdmin 供原生隐藏管理员入口（仍以 permissions 为准）
top?: NativeMsg | null;                     // D4：置顶消息本体
todos?: NativeTodoEntry[];                  // D4：当前用户未完成待办（≤50）
```

- `top` 由 `dialog/msg/topinfo` 或 `dialog/msg/list` 首屏的 `top` 转换（`DC:3704-3711`、`DC:624-628`）。
- `todos` 由 `dialog/todo` 转换（`DC:300-314`）：`msg_data` 的 `type` / `getMsgSimpleDesc` 生成 `msgType` / `summary`，用户资料用 `senderOf` 补齐。

### 2.3 新 body kind（`types.ts:89-159`）

固定字段集合（原生只读，不再二次拼装）：

```ts
| { kind: 'vote'; doc: RichDoc; options: VoteOption[]; uuid: string;
    multiple: boolean; anonymous: boolean; state: 0 | 1; mine: boolean;
    myVotes: string[]; voterTotal: number }
| { kind: 'wordchain'; doc: RichDoc; items: WordChainItem[]; uuid: string; createId: string }
| { kind: 'meeting'; name: string; meetingId: string; creator: MiniUser; endAt: string }
| { kind: 'location'; title: string; address: string; thumb: string;
    lng: number; lat: number; mapType: string; w: number; h: number }
```

- `VoteOption`：`{ id, text, count, voters? }`。`count` / `voters` 由网页按 `msg.votes` 计算；`anonymous=true` 时 `voters` 不下发。`voterTotal = msg.votes.length`（进度分母，与 `DialogView/vote.vue:60-66` 一致）。
- `VoteOption.id` 一律 `String(item.id)`；网页提交时原样回传（历史消息的 id 是数字，新消息由原生生成时间戳字符串，比较时统一 `String`）。
- `WordChainItem`：`{ id, type:'case'|'text', userid, name, avatar, text }`；`type='case'` 为示例行，其余按顺序编号（`DialogView/word-chain.vue:1-40`）。
- `meeting.creator` 用 `MiniUser`；`endAt` 为 `''` 表示进行中（`DC:1611-1614`、`DialogView/meet.vue`）。
- `location.mapType` 取 `msg.type`（`baidu|amap|tencent`，`DC:1883-1919`）；服务端位置消息不带尺寸，`w/h` 允许为 0，原生按 `maxWidth` 兜底。

### 2.4 `msgSignature` 扩展（`sharedWebViewDialog.js:401-421`）

| body | 必须加入签名的字段 |
| --- | --- |
| vote | `data.uuid`、`data.state`、`data.multiple`、`data.anonymous`、`data.list` 的 `id:text`、`data.votes` 的 `userid:votes.join('.')` |
| wordchain | `data.uuid`、`data.createid`、`data.list` 的 `id:type:userid:text` |
| meeting | `data.meetingid`、`data.name`、`data.end_at` |
| location | `data.title`、`data.address`、`data.thumb`、`data.lng`、`data.lat`、`data.type` |

`location` 的 `type` 与 vote/wordchain 的 `list` 已部分存在于基础签名（`data.type`），但 `lng/lat/title/address` 与 `list/votes` 必须显式加入，否则卡片不会随投票 / 接龙 / 位置更新重推。

### 2.5 新实体（`types.ts:893-1026`）

| 实体 | 用途 | 约束 |
| --- | --- | --- |
| `DialogMember` | 成员页 / 添加候选 / 成员宫格 | `owner/deputy/removable/deputyEditable` 由网页算好 |
| `NativeTodoEntry` | 待办条 / 待办列表行 | 继承 `NativeTodoItem`，补 `msgType/summary` |
| `UserProfile` | 轻量用户资料页 | 含 `lineAt`（最后在线）、`commonTotal`（共同群数） |
| `BotProfile` | 机器人资料 + AI 提示词 | `systemName` 非空时原生显示“正在修改系统机器人”警示 |
| `SearchItem` | 搜索结果 | `preview` 为纯文本；高亮由原生按输入匹配 |
| `MediaTab` / `MediaItem` | 媒体页 | 按月分组由原生完成，网页只给平铺分页 |
| `TagItem` | 标注列表 | 与 `SearchItem` 同构，摘要字段名 `summary` |
| `ComplaintType` | 举报类型 | 固定 7 项，网页 `$L` 后下发 |

### 2.6 `dialog.send` 增加 `replyId`（`types.ts:1044-1047`）

```ts
'dialog.send': { params: { dialogId: string; doc: ComposerDoc; mode?: SendMode; replyId?: string }; result: true };
```

- `replyId` 非空时，网页直接作为 `reply_id` 发送（`sharedWebViewDialog.js:1053-1054`、`:1088`），**不设置引用条**，也不清空网页侧引用。
- 线程页发送使用该字段；会话页发送不传，行为与 D0–D3 完全一致。

### 2.7 权限位（`DialogPermissions`，`types.ts:386-425`）

网页按下表计算并下发；原生对 `false/undefined` 的入口不渲染。

| 字段 | 网页条件 | 证据 |
| --- | --- | --- |
| `canEditGroup` | 群主 / 副群主，或全员群 + 系统管理员 | `GI:9-15`、`GI:197-200` |
| `canEditGroupName` | 个人群；全员群仅系统管理员；机器人资料由 `canViewBot` 管 | `W:1055-1067` |
| `canAddMember` | 有群主时群主 / 副群主；无群主任意成员；全员群管理员 | `GI:243-249`、`W:108-110` |
| `canManageDeputy` | 主群主且个人群 | `GI:192-195` |
| `canTransfer` | 主群主且个人群 | `W:123-125` |
| `canDisband` | 主群主且个人群 | `W:129-131` |
| `canExit` | 非群主（重要成员由服务端拒绝，原生展示错误原文） | `W:118-120`、`WD:527-605` |
| `canReport` | 单聊非机器人；群内非群主；个人群群主 | `W:99-101`、`W:114-131` |
| `canCall` | 单聊、非机器人、`$isEEUIApp` | `W:626-628` |
| `canAnon` | 单聊、非机器人 | `W:630-632` |
| `canCreateGroup` | 单聊 | `W:97-99` |
| `canViewUserProfile` | 单聊 | `W:87-90` |
| `canViewBot` | 机器人主或系统管理员（`isManageBot`） | `W:1294-1303` |
| `canEditAiPrompt` | `isAiBot && isManageBot` | `W:92-96`、`W:1305-1311` |
| `canMeeting` | 会议能力就绪（`recordReady`）且非 AI 机器人 | `CHAT:120`、`CHAT:1213` |
| `canVote` / `canWordChain` | 群聊且非 AI 机器人 | `CHAT:140-147` |

`DialogMember.removable / deputyEditable` 用同一矩阵逐行计算（`GI:285-296`、`GI:332-362`）。

### 2.8 labels 与登记

`DialogLabels` 的 D4 区段见 `types.ts:661-793`，网页 `labels()` 必须逐字段 `$L` 填充。字段 → 中文原文：

```text
ok 确定 | save 保存 | submit 提交 | close 关闭 | remove 移除 | search 搜索
conversationInfo 会话信息 ★ | userInfo 用户信息 ★ | groupSettings 群组设置 | groupName 群名
groupId 群组 ID | groupType 群类型 | groupOwner 群主 | groupDeputy 群管理员
groupMemberCount 群成员 ((*)人) | addMember 添加群成员 | addMemberShort 添加成员
removeMember 移除成员 ★ | searchMember 搜索成员 | noMemberMatch 没有符合条件的数据
confirmAddMember 确定添加 | memberLimit 最多选择(*)人 ★
removeMemberConfirm 你确定要将【(*)】移出群组吗？ | exitGroupConfirm 你确定要退出群组吗？
disbandGroupConfirm 你确定要解散【(*)】群组吗？ | selectNewOwner 选择新的群主
transferOwnerTitle 转让群主身份 | modifyProfile 修改资料 | avatarLabel 头像 | nameLabel 名称
onlyPersonalGroupRename 仅个人群组可修改名称 | groupBot 群机器人 | editPrompt 修改提示词
prompt 提示词 | bot 机器人 | botSettings 机器人设置 | msgRetention 消息保留 | dayUnit [day_unit].天
webhookEvents Webhook事件 | systemBotAlert 正在修改系统机器人：(*)
promptPlaceholder 例如：你是一个人开发的AI助手 | report 举报投诉 | reportAnonymous 匿名举报
reportType 举报类型 | selectReportType 请选择举报类型 | reportReason 请输入举报原因
reportReasonPlaceholder 请输入填写详细的举报原因，以使我们更好的帮助你解决问题
reportSuccess 举报成功 | online 在线 | offline 离线 ★ | lastOnline 最后在线
justNow 刚刚 | minutesAgo (*)分钟前 | hoursAgo (*)小时前 | daysAgo (*)天前
commonGroups 共同群组 | startChat 开始聊天 | createGroup 创建群组 | personalInfo 个人信息
profession 职位/职称 | department 部门 | email 邮箱 | tel 电话 | birthday 生日
introduction 个人简介 | pinnedBy 置顶人员 | topMessage 顶部的消息 ★ | searchMessage 搜索消息
noSearchResult 没有找到相关消息 | versionLow 版本过低
serverVersionLow 服务器版本过低，请升级服务器。
media 媒体 ★ | imageTab 图片 | videoTab 视频 | fileTab 文件 | linkTab 链接 | tagTab 标注
backToSource 回到原文 | replyMessage 回复消息 | vote 投票 | singleSelect 单选 | anonymous 匿名
realName 实名 | pleaseVote 请选择后投票 | voteNow 立即投票 | sendAgain 再次发送 | finishVote 结束投票
voteUnit [vote_unit].票 | createVote 发起投票 | voteTopicPlaceholder 请输入投票主题
voteOptionPlaceholder 请输入选项内容 | allowMultiple 允许多选 | anonymousVote 匿名投票
finishVoteConfirm 确定结束投票？ | voteAgainConfirm 再次发送投票？ | wordchain 接龙
createWordchain 发起接龙 | joinWordchain 参与接龙 | expand 展开 | collapse 收起
exampleLabel [example_label].例 | wordchainResults 接龙结果 | wordchainTopicPlaceholder 请输入接龙主题
wordchainContentPlaceholder 请输入接龙内容 | wordchainFormatPlaceholder 可填写接龙格式
wordchainJoined 发起，参与接龙目前共(*)人 | duplicateContent 重复内容将不再计入接龙结果
backToEdit 返回编辑 | continueSend 继续发送 | meeting 会议 | newMeeting 新会议
joinMeeting 加入会议 | meetingTopic 会议主题 | meetingCreator 会议创建人 | meetingChannel 频道ID
meetingEnded 会议已结束 | meetingJoinHint 点击加入会议 | meetingChannelId 会议频道ID
meetingChannelPlaceholder 请输入会议频道ID | optional 选填 | inviteMembers 邀请成员
selectInviteMembers 选择邀请成员 | microphone 麦克风 | cameraToggle 摄像头 | startMeeting 开始会议
checkin 定位签到 | manualCheckin 手动签到 | quickUnsupported 当前客户端不支持该指令
selectModel 选择模型 | newSession 新建会话
```

★ 的 7 项目前未登记，**d4-web 必须先追加到 `language/original-web.txt`**：会话信息、用户信息、移除成员、最多选择(*)人、离线、顶部的消息、媒体。其余已在 `original-web.txt` 中；`[day_unit].天` / `[vote_unit].票` / `[example_label].例` 为上下文键，沿用既有 `translate.json` 的 `zh` 规则（填写去掉前缀后的原文），普通键 `zh` 留空。

---

## 3. 壳请求与事件

错误一律透传：网页处理器把服务端 `msg` 包成 `{msg, ret}` 抛出，原生 `shellRequest` 拒绝后展示原文（`Alert` / `showToast`）。读请求失败时页面展示重试；写请求失败保留页面状态，不乐观更新。

### 3.1 D4a 读请求

| 方法 | 参数 | 返回 | 网页实现锚点 |
| --- | --- | --- | --- |
| `dialog.members` | `{dialogId}` | `{members: DialogMember[]}` | `dialog/user?getuser=1`（`DC:257-286`、`WD:94-104`）；角色按 `owner_id/deputy_ids` 补齐 |
| `dialog.memberCandidates` | `{dialogId,key,page?}` | `{list,page,lastPage}` | `users/search` + `dialog_id` 排除群内（`UserSelect.vue:698-704`）；`key` 为空返回空列表 |
| `dialog.search` | `{dialogId,key,take?}` | `{items: SearchItem[]}` | `search/message` `mode:'message'`、`search_type:'text'`（`SC:422-455`、`SC:511-599`）；`content_preview` 去 HTML 标签，缺省用 `getMsgSimpleDesc` |
| `dialog.top` | `{dialogId}` | `{top: NativeMsg\|null}` | `dialog/msg/topinfo`（`DC:3704-3711`）；转 `toNativeMsg` |
| `dialog.todos` | `{dialogId}` | `{todos: NativeTodoEntry[]}` | `dialog/todo`（`DC:300-314`） |
| `dialog.bot` | `{dialogId}` | `{profile: BotProfile}` | `users/bot/info`（`UC:2681-2717`）+ `dialog/config` 读 `ai_prompt`（`W:3049-3067`） |
| `user.profile` | `{userid}` | `{profile: UserProfile}` | `users/basic` + `users/extra` + `dialog/common/list only_count`（`ACT:903-930`、`ACT:729-758`、`DETAIL:369-401`） |
| `user.chat` | `{userid}` | `{dialog: NativeDialog}` | `dialog/open/user`（`DC:442-458`、`ACT:3846+`），成功 `saveDialog` |
| `dialog.reportTypes` | `{dialogId}` | `{types: ComplaintType[]}` | 固定 7 项（`COMPLAINT:48-57`），label 经 `$L` |
| `dialog.aiModel` | `{dialogId}` | `{model}` | IndexedDB `dialogAiModel` 读取（`W:2117-2132`） |

### 3.2 D4a 写请求

| 方法 | 参数 | 返回 | 网页实现 → 回推 |
| --- | --- | --- | --- |
| `dialog.groupUpdate` | `{dialogId,name?,avatar?}` | `{dialog}` | DataURL 经 `system/imgupload`（`SYS:1039-1070`）→ `dialog/group/edit`（`DC:2945-2994`）→ `saveDialog`；`dialog.info` |
| `dialog.memberAdd` | `{dialogId,userIds}` | `{members}` | `dialog/group/adduser`（`DC:3013-3034`）→ 重拉成员；`dialog.members` |
| `dialog.memberRemove` | `{dialogId,userId}` | `{members}` | `dialog/group/deluser`（`DC:3055-3078`）；`dialog.members` |
| `dialog.deputy` | `{dialogId,userId,add}` | `{members}` | `dialog/group/adddeputy` / `deldeputy`（`DC:3146-3217`）；`dialog.members` |
| `dialog.transfer` | `{dialogId,userId}` | `true` | `dialog/group/transfer`（`DC:3098-3138`）→ `saveDialog`；`dialog.info` |
| `dialog.disband` | `{dialogId}` | `true` | `dialog/group/disband`（`DC:3234-3245`）→ `forgetDialog`；`dialog.gone` |
| `dialog.exit` | `{dialogId}` | `true` | `dialog/group/deluser` 空 `userids`（`DC:3055-3078`）→ `forgetDialog`；`dialog.gone` |
| `dialog.report` | `{dialogId,type,reason,images}` | `true` | images 为压缩 DataURL → `system/imgupload` → `complaint/submit {dialog_id,type,reason,imgs:[{path}]}`（`COMPLAINT:70-95`、`CC:107-150`） |
| `dialog.botSave` | `{dialogId,name,avatar?,clearDay,webhookUrl,webhookEvents}` | `true` | `users/bot/edit`（`UC:2743+`）→ 更新用户/会话；`dialog.info` |
| `dialog.aiPromptSave` | `{dialogId,value}` | `true` | `dialog/config/save {dialog_id,type:'ai_prompt',value}`（`W:3223-3239`） |
| `dialog.aiModelSet` | `{dialogId,model}` | `true` | 写回 IndexedDB `dialogAiModel`（`W:2121-2132`） |
| `dialog.sessionCreate` | `{dialogId}` | `true` | `dialog/session/create`（`W:2136-2150`、`DC:3848+`）→ `onGetMsgClear`；`dialog.msgs` 清空重推 |
| `dialog.createGroup` | `{userIds}` | `{dialog}` | `dialog/group/add {userids}`（`DC:2882-2943`，名称由后端按成员拼接）；原生用返回 id 导航 |
| `dialog.tel` | `{dialogId}` | `{tel}` | `dialog/tel`（`DC:393-426`）；有 `add` 时 `saveDialogMsg`；原生随后 `callTel` |
| `dialog.sendAnon` | `{dialogId,text}` | `true` | 取单聊对方 userid → `dialog/msg/sendanon`（`DC:1625-1664`、`W:2748-2783`）；**当前会话无回显** |
| `dialog.pin` | `{dialogId}` | `{topAt}` | `dialog/top`（`DC:330-344`）→ `saveDialog`；`dialog.info`（切换，`topAt` 为空表示已取消） |
| `dialog.mute` | `{dialogId,silence}` | `true` | `dialog/msg/silence {type: silence?'set':'cancel'}`（`DC:2312-2352`）→ `saveDialog`；`dialog.info` |
| `dialog.mark` | `{dialogId,type:'read'|'unread'}` | `true` | 复用网页 `dialogMsgMark` action（`DC:2246-2290`）；`dialog.info` |
| `dialog.hide` | `{dialogId}` | `true` | `dialog/hide`（`DC:360-377`）→ `saveDialog`；原生随后 `router.back()` 退出会话 |
| `dialog.color` | `{dialogId,color}` | `true` | `dialog/msg/color`（`DC:2830-2856`）→ `saveDialog`；`dialog.info`；可选色与网页会话列表右键菜单一致（网页下发 `colors` 列表，见 `dialog.info` 字段 `colorOptions`） |

### 3.3 D4b 请求

| 方法 | 参数 | 返回 | 网页实现锚点 |
| --- | --- | --- | --- |
| `dialog.media` | `{dialogId,tab,beforeId?,take?}` | `{items,hasMore}` | `dialog/msg/list {msg_type,prev_id}`：image 取 `msg_type=image`（含文本内嵌图，`WDM:1389-1431`）；video 取 `msg_type=file` 且 `ext=mp4`；file 取 `msg_type=file` 且排除图片 / mp4；link 取 `msg_type=link` 并从文本提取首个 `href`。`hasMore` 用返回 `prev_id`（`DC:522-628`） |
| `dialog.tags` | `{dialogId,beforeId?,take?}` | `{items,hasMore}` | `dialog/msg/list {msg_type:'tag',prev_id}`（`DC:553-554`） |
| `dialog.thread` | `{dialogId,rootId,beforeId?}` | `{root,msgs,hasMore}` | `dialog/msg/list {msg_id:rootId}` 按 `reply_id` 过滤（`DC:566-569`）；`root` 由 store 或 `dialog/msg/one` 补齐（`DC:712-725`） |

`msg.vote`（写入）：

| 参数 | 说明 |
| --- | --- |
| `type:'create'` | `text` 主题、`options` 至少 2 项（id 字符串，网页可原样提交）、`multiple`、`anonymous`；`dialog/msg/vote`（`DC:3535-3560`、`GV:193-210`） |
| `type:'vote'` | `uuid` + `votes: string[]`（选项 id）；`dialog/msg/vote {type:'vote',vote}`，重复投票由服务端拒绝（`DC:3563-3600`） |
| `type:'again'` | `uuid`；复制最近一条同 uuid 消息重新发送（`DC:3566-3572`） |
| `type:'finish'` | `uuid`；同 uuid 消息 `state=0`（`DC:3576-3578`） |

成功后逐条 `saveDialogMsg`（返回同 uuid 的全部更新），`dialog.msgs` 自动回推。

`msg.wordchain`（写入）：`{dialogId,msgId?,uuid?,text,items}`。`uuid` 为空是新建（服务端生成 uuid 与条目 id）；非空为参与 / 编辑，服务端按 `id` 合并、只允许修改自己的条目（`DC:3445-3512`、`GC:219-240`）。网页在提交前保持与 Web 一致的去重提示：`duplicateContent` + `backToEdit` / `continueSend`（`GC:190-206`）。

### 3.4 D4c 请求

| 方法 | 参数 | 返回 | 网页实现锚点 |
| --- | --- | --- | --- |
| `dialog.meeting` | `{dialogId?,type:'create'\|'join',meetingid?,name?,userIds?,tracks?}` | `{started}` | `users/meeting/open`（`UC:1538-1632`、`MEET:337-350`）→ `saveDialogMsg(data.msgs)` / `updateDialogLastMsg` → `$A.eeuiAppSendMessage({action:'startMeeting',meetingParams})`（`MEET:351-380`）。`started=true` 表示已交给原生会议模块；会议模块内部的失败由其在原生侧弹窗 |
| `dialog.checkin` | `{dialogId,config}` | `{opened}` | 复用 `sendQuick('locat-checkin')`：`openAppMapPage`（`ACT:1371-1410`、`W:2070-2093`）→ 选点后 `dialog/msg/sendlocation`（`W:2006-2031`、`DC:1883-1919`）。立即返回；选点结果经 `dialog.notice` 通知 |
| `dialog.sendQuick` | `{dialogId,key,label}` | `true` | 普通快捷项按 `data-quick-key` 发送（`W:2161-2168`） |

会议覆盖关系（已确认，无需回退方案）：

- 网页 `startMeeting` 拿到的是**共享 WebView 的 `PageHandle`**（`registry.ts:39-73`），`showMeeting` 用全局 `router.push('/meeting')` 把会议页压在当前原生会话页之上（`registry.ts:34-44`、`_layout.tsx:31-35`）。
- Android 会议页为 `transparentModal`，下层 WebView 页面保持挂载（`_layout.tsx:30-35`），`PageHandle` 与会话状态不丢失。
- 原生页不是 `PageHandle`（`src/bridge/pages.ts`），因此**必须由网页发起**；原生只等待 `{started}`。

### 3.5 事件（`types.ts:1392-1417`）

```ts
'dialog.top':     { dialogId, top: NativeMsg | null };
'dialog.todos':   { dialogId, todos: NativeTodoEntry[] };
'dialog.members': { dialogId, members: DialogMember[] };
'dialog.notice':  { dialogId, kind: 'success' | 'error' | 'info', text };
```

触发与消费：

- `dialog.top`：置顶 / 取消置顶 / `updateTopMsg` / 置顶消息内容变化时推送；`d4-core` 写回 `state.top`，顶部条即时刷新。
- `dialog.todos`：待办新增 / 完成 / 删除 / 提醒变化后重新拉 `dialog/todo` 并推送；`d4-core` 写回 `state.todos`。
- `dialog.members`：`dialog.memberAdd/Remove/deputy` 成功、`groupAdd/groupDel` 推送或 `owner_id/deputy_ids` 变化时推送全量列表；信息页 / 成员页订阅。
- `dialog.notice`：签到成功 / 超出范围、会议前置失败等异步结果；原生统一 `showToast`，不弹模态。`text` 由网页 `$L` 生成。

不新增 `dialog.action`；不新增“成员单字段事件”等平行通道。

---

## 4. 页面路由与导航

| 路由 | 参数 | 打开入口 | 返回行为 |
| --- | --- | --- | --- |
| `/dialog`（已存在） | `dialogId` | 会话列表 / 网页 | — |
| `/dialog-info` | `dialogId` | 导航栏标题、右上菜单“群组设置 / 查看详情” | 关闭后回到会话；退出 / 解散经 `dialog.gone` 自动关闭 |
| `/dialog-members` | `dialogId` | 信息页成员区 | 返回信息页 |
| `/dialog-user` | `userid` | 信息页对方资料、成员行、头像 | 返回来源页 |
| `/dialog-bot` | `dialogId` | 信息页机器人入口 | 返回信息页 |
| `/dialog-search` | `dialogId` | 导航栏搜索按钮 | 点按结果 `setFocusTarget` + `router.back()`，会话页定位 |
| `/dialog-media` | `dialogId,tab?` | 导航栏菜单“媒体”、类型页签 | 点按消息同样 `setFocusTarget` + 返回 |
| `/dialog-thread` | `dialogId,rootId` | 消息底部“N 条回复” | 返回会话 |
| `/dialog-complaint` | `dialogId` | 信息页 / 菜单“举报投诉” | 成功提示后返回 |
| `/meeting`（已存在） | — | 网页 `startMeeting` | 会议结束回到会话 |

导航补充：

- **定位**：`src/features/dialog/focus.ts` 的 `setFocusTarget({dialogId,msgId})` + `consumeFocusTarget(dialogId)`；`d4-core` 在会话页获得焦点时调用 `msg.position`（`W:2330-2398`）并滚动。
- **发起单聊**：`user.chat` 成功后 `router.replace({pathname:'/dialog', params:{dialogId}})`，返回键回到来源页。
- **创建群组**：`dialog.createGroup` 成功后同样 `router.replace` 到新会话。
- **发起 / 加入会议**：`dialog.meeting` 成功后不做导航（会议页由 `startMeeting` 推入）；失败留在面板并提示。
- **签到**：`dialog.checkin` 返回后不导航（地图子 WebView 由网页打开）；结果经 `dialog.notice` 提示。

路由注册：`src/app/_layout.tsx` 已加入上述 8 个 `Stack.Screen`（与 `dialog-forward` 同风格）。

---

## 5. 网页侧实现要点（d4-web）

### 5.1 文件拆分

| 文件 | 内容 |
| --- | --- |
| `resources/assets/js/utils/sharedWebViewDialog.js`（改） | `labels()` 补全 D4；`toNativeDialog` 补 2.1 字段与 `permissions`；`buildBody` 增加 vote / word-chain / meeting / location；`msgSignature` 补 2.4；`dialog.watch` 快照补 `top/todos/me.isAdmin`；`dialog.send` 支持 `replyId`；在 `installShellDialogService` 末尾调用三个新安装函数，并把 `toNativeMsg / toNativeDialog / collect / watcher` 等加入共享 api 对象 |
| `sharedWebViewDialogInfo.js`（新） | D4a 全部请求：members / candidates / search / top / todos / bot / profile / chat / reportTypes / aiModel / groupUpdate / memberAdd / memberRemove / deputy / transfer / disband / exit / report / botSave / aiPromptSave / aiModelSet / sessionCreate / createGroup / tel / sendAnon；`dialog.members` / `dialog.top` / `dialog.todos` / `dialog.notice` 推送。导出 `installShellDialogInfo(store, api)` |
| `sharedWebViewDialogList.js`（新） | `dialog.media` / `dialog.tags` / `dialog.thread`。导出 `installShellDialogList(store, api)` |
| `sharedWebViewDialogAction.js`（新） | `msg.vote` / `msg.wordchain` / `dialog.meeting` / `dialog.checkin` / `dialog.sendQuick`。导出 `installShellDialogAction(store, api)` |

参考 `sharedWebViewMsgOps.js:20-40` 的安装模式（`registerShellHandler` + `installShellXxx(store, api)`）。

### 5.2 关键实现口径

- **成员**：`dialog/user?getuser=1` 的 `du.owner/deputy` 与 `users.bot/online` 等字段映射为 `DialogMember`；`removable`：主群主可移出除自己外任何人，副群主不能移出主群主 / 其他副群主，`important` 一律不可移出（`GI:285-296`、`WD:527-605`）。
- **搜索**：`search/message` 返回 `content_preview` 可能含 `<em>`，网页去标签并做实体解码；`preview` 为空时用 `$A.getMsgSimpleDesc({type,msg})`。
- **媒体**：`MediaItem.thumb/src` 一律 `absUrl`；文本内嵌图用 `$A.getTextImagesInfo(text)` 取第一张（与 `galleryItems` 一致，`BRIDGE:976-1010`）；`kind='link'` 的 `url` 从文本 `<a href>` 或 URL 正则提取。`hasMore` 由 `dialog/msg/list` 返回的 `prev_id` 判定。
- **线程**：`root` 优先取 store 中的消息，不在时 `dialog/msg/one`；`msgs` 过滤 `reply_id == rootId` 兜底。发送走 `dialog.send {replyId}`，成功后 `reply_num` 由服务端推送并进入消息签名，无需额外事件。
- **投票**：`buildBody` 里由 `data.votes` 计算每个选项的 `count/voters` 与 `voterTotal`；`myVotes` 取当前用户那条 `votes`（字符串化）；`mine = data.userid == me.userid`。
- **接龙**：`items` 保留服务端顺序；`createId = data.createid || data.userid`；卡片默认折叠规则由原生实现，网页不做裁剪。
- **会议**：`type='create'` 时 `userIds` 为空则由网页取当前会话所有非机器人成员 + 自己（`MEET:253-295`）；`type='join'` 只传 `meetingid`。成功后必须 `saveDialogMsg(data.msgs)`（`MEET:347-348`）。
- **签到**：`dialog.checkin` 内部与 `sendQuick('locat-checkin')` 完全一致；选点成功 / 距离超限 / 取消分别 `shellEmit('dialog.notice', …)`，文案用 `$L`（如“签到成功”“距离签到点过远”）。
- **快捷消息**：`sendQuick` 的 `~ai-session-history` 在 D4 不支持 → 原生提示 `quickUnsupported`；`~ai-model-select` → `dialog.aiModel` + 原生模型面板 + `dialog.aiModelSet`；`~ai-session-create` → `dialog.sessionCreate`。
- **匿名**：`dialog.sendAnon` 成功后当前会话不产生消息；网页只返回 `true`。
- **webhookEvents**：`users/bot/info` 的 `webhook_events` 与 `prepareWebhookEvents` 对齐，导出 `[{value,label,$L 后}]` 与 `checked`。

### 5.3 推送时机

- `dialog.watch` 的 flush 中比较 `topSignature`（top id + 消息签名）与 `todoSignature`（行 id + doneAt + remindAt）变化后推送；首次快照不重复推。
- `dialog.members` 在成员写请求成功后与 `groupAdd/groupDel` 推送时推送；信息页 / 成员页挂载时先请求一次，再订阅事件。
- `dialog.notice` 只由异步动作（签到、会议前置）推送，不用于普通写失败（写失败走 reject）。

---

## 6. 原生接口桩（本次已创建）

| 文件 | 导出 / props |
| --- | --- |
| `src/app/dialog-info.tsx` / `dialog-members.tsx` / `dialog-user.tsx` / `dialog-bot.tsx` / `dialog-search.tsx` / `dialog-media.tsx` / `dialog-thread.tsx` / `dialog-complaint.tsx` | 路由占位页；`_layout.tsx` 已注册 |
| `src/features/dialog/focus.ts` | `FocusTarget`、`setFocusTarget`、`consumeFocusTarget` |
| `src/features/dialog/info/openInfo.ts` | `openDialogInfo({dialogId})`、`openDialogMembers({dialogId})`、`openUserProfile({userid})`、`openBotProfile({dialogId})` |
| `src/features/dialog/search/openSearch.ts` | `openDialogSearch({dialogId})` |
| `src/features/dialog/mediaPage/openMedia.ts` | `openDialogMedia({dialogId,tab?})` |
| `src/features/dialog/thread/openThread.ts` | `openThread({dialogId,rootId})` |
| `src/features/dialog/complaint/openComplaint.ts` | `openComplaint({dialogId})` |
| `src/features/dialog/cards/store.ts` | `openCardSheet` / `closeCardSheet` / `getCardSheet` / `useCardSheet`；`CardSheetState`、`VoteSheetMode`、`WordChainSheetMode`、`MeetingSheetMode` |
| `src/features/dialog/cards/CardsHost.tsx` | 默认组件；props `{labels}`；由 `d4-core` 挂在 `DialogScreen` |
| `src/features/dialog/cards/VoteSheet.tsx` | `openVoteSheet({dialogId,mode,msgId?,uuid?,text?,options?,multiple?,anonymous?,myVotes?})` + 组件（`state/labels/palette/onClose`） |
| `src/features/dialog/cards/WordChainSheet.tsx` | `openWordChainSheet({dialogId,mode,msgId?,uuid?,text?,items?})` + 组件 |
| `src/features/dialog/cards/MeetingSheet.tsx` | `openMeetingSheet({dialogId,mode,meetingid?,name?})` + 组件 |
| `src/features/dialog/cards/VoteBody.tsx` / `WordChainBody.tsx` / `MeetingBody.tsx` / `LocationBody.tsx` | 默认组件；props `{body,palette,self,maxWidth,onPress}`（body 为对应 narrowed 类型） |

面板与卡片组件当前为空实现（返回 `null`），签名与状态 narrowing 已固定；实现者不得修改公开签名。

---

## 7. 文件所有权

| Worker | 独占文件 |
| --- | --- |
| **d4-web** | `resources/assets/js/utils/sharedWebViewDialog.js`（labels / toNativeDialog / buildBody / msgSignature / watch / send）、新建 `sharedWebViewDialogInfo.js` / `sharedWebViewDialogList.js` / `sharedWebViewDialogAction.js`、`language/original-web.txt`、`language/translate.json`、`public/language/web/*.js` |
| **d4-core** | `src/features/dialog/DialogScreen.tsx`、`useDialog.ts`、`MessageList.tsx`、`Composer.tsx`、`PlusPanel.tsx`、`MsgActionSheet.tsx`、`msgMenuData.ts`、`focus.ts`；新增导航栏 / 置顶条 / 待办条 / 快捷条组件（建议 `src/features/dialog/nav/*`、`src/features/dialog/bars/*`）；匿名输入 Sheet（建议 `src/features/dialog/sheets/AnonymousSheet.tsx`）；`dialog.tel` / `callTel` 接入 |
| **d4-info** | `src/app/dialog-info.tsx`、`dialog-members.tsx`、`dialog-user.tsx`、`dialog-bot.tsx`；`src/features/dialog/info/*` |
| **d4-search-media** | `src/app/dialog-search.tsx`、`dialog-media.tsx`；`src/features/dialog/search/*`、`src/features/dialog/mediaPage/*` |
| **d4-thread-cards** | `src/app/dialog-thread.tsx`；`src/features/dialog/thread/*`、`src/features/dialog/cards/*`、`src/features/dialog/MessageBubble.tsx` |
| **d4-complaint** | `src/app/dialog-complaint.tsx`；`src/features/dialog/complaint/*` |

共享文件（**只由本契约一次性写入，worker 不修改**）：`src/features/dialog/types.ts`、`src/app/_layout.tsx`、`resources/app/docs/d4-contract.md`。语言文件归 d4-web。

跨 worker 对接点：

- d4-core 挂载 `<CardsHost labels={labels} />`，并在会话页消费 `consumeFocusTarget`、`dialog.todos` / `dialog.top` / `dialog.notice` 事件。
- d4-thread-cards 在 `MessageBubble` 中渲染四类 card body，点按调用 `openVoteSheet` / `openWordChainSheet` / `openMeetingSheet` / `openThread`；回复数点击调用 `openThread`。
- d4-search-media 点按结果调用 `setFocusTarget`，图片 / 视频调用现有 `openGallery`（`media/gallery.ts:28`），文件调用 `dialog.fileInfo`。
- d4-info 的“开始聊天”调用 `user.chat` 后导航；“创建群组”调用 `dialog.createGroup`；举报调用 `openComplaint`。
- 每个文件只属于一个 worker；跨文件改动先在契约里补一行约定，再动代码。

---

## 8. 验收清单

### D4a

- 信息页含会话置顶 / 免打扰 / 标记已读未读 / 不显示该会话 / 颜色，改动后与网页会话列表实时一致。

- [ ] 会话页导航栏：标题进入信息页；搜索按钮；单聊非机器人显示电话按钮。
- [ ] 信息页按 `permissions` 展示：群名 / 头像编辑、群类型、成员宫格、添加成员、退出 / 转让 / 解散、举报；单聊：对方资料、创建群组、举报、机器人资料 / AI 提示词。
- [ ] 成员页：本地搜索、分页、最多选择 100（`memberLimit`）、添加 / 移出确认、副群主任命 / 罢免、重要成员不可移出。
- [ ] 修改群资料：头像压缩上传、名称按 `canEditGroupName` 禁用并显示 `onlyPersonalGroupRename`。
- [ ] 机器人资料：消息保留 1-999、Webhook、事件勾选、AI 提示词；系统机器人警示。
- [ ] 搜索页：`mode=message` 结果、纯文本高亮、空态 `noSearchResult`、点按定位。
- [ ] 举报页：7 类、原因必填、最多 5 图、成功提示。
- [ ] 电话：确认后 `dialog.tel` → `callTel`；对方未设置电话展示服务端原文。
- [ ] 匿名：仅单聊非机器人；1-2000 字；成功无本地回显。
- [ ] 轻量资料页：头像 / 昵称 / 在线 / 部门 / 职位 / 邮箱 / 电话 / 生日 / 简介 / 共同群数；开始聊天、创建群组、举报。
- [ ] 顶部置顶条：头像 + `pinnedBy` + `topSummary`；点按定位；取消置顶二次确认。
- [ ] 底部待办条：`todos` 列表、点按定位、完成 / 回到原文复用 D3 TodoSheet。

### D4b

- [ ] 媒体页：图片 / 视频 / 文件 / 链接 / 标注五个页签；图片视频按月分组；上拉加载直到 `hasMore=false`；空态。
- [ ] 图片 / 视频点按 `openGallery` 并定位；文件走 `dialog.fileInfo` / 下载；链接可打开；标注点按定位。
- [ ] 线程页：根消息 + 回复列表 + 输入框；发送带 `replyId` 不出现引用条；返回后 `replyNum` 更新。
- [ ] 投票卡片：头标签（单选/多选、匿名/实名）、未投 / 已投、进度与票数、实名头像、发起人“再次发送 / 结束投票”。
- [ ] 投票面板：至少 2 项、空内容校验、允许多选 / 匿名、提交后卡片即时更新；重复投票 / 结束确认展示服务端或确认文案。
- [ ] 接龙卡片：示例行、编号、折叠 / 展开、参与接龙。
- [ ] 接龙面板：新建（示例 + 自己条目）、参与 / 编辑自己的条目、重复内容确认、版本过低提示。
- [ ] 四类 body 的签名扩展生效：投票结果、接龙新增、会议结束、位置内容变化均能实时重推。

### D4c

- [ ] 加号面板：新会议、拨打电话、匿名、发起接龙、发起投票，均按 `permissions` 显示；AI 机器人会话隐藏会议 / 投票 / 接龙。
- [ ] 会议：快捷条 / 加号 / 会议卡片发起或加入；网页执行 `users/meeting/open` 后原生会议页覆盖会话页；失败提示；已结束卡片不可加入。
- [ ] 位置卡片：标题 / 地址 / 缩略图；点按打开地图查看（复用 `/tools/map/index.html`）。
- [ ] 定位签到：快捷条打开地图子 WebView；成功 / 超距经 `dialog.notice` 提示；`manual-checkin` 按普通快捷文本发送。
- [ ] 快捷条：`~ai-model-select` 打开模型面板并写回；`~ai-session-create` 清空消息；`~ai-session-history` 提示 `quickUnsupported`；普通项带 `data-quick-key` 发送。
- [ ] 禁言 / 停用：沿用 `inputDisabled`；信息页操作后 `dialog.info` 能刷新状态。

### 通用

- [ ] `cd resources/app && npm run check` EXIT=0。
- [ ] 未新增后端 PHP 接口，未在冻结文件新增函数。
- [ ] 所有新增用户可见文案已登记语言文件（D4 新增 7 项）。

---

## 9. 非目标

- 不清空聊天记录、不实现群公告读写（无接口）。
- 不迁移 Electron 独立窗口。
- 不在原生重写地图、会议引擎、任务表单。
- 不引入统一的 `dialog.action` 或第二个 WebView。
- 不改变 D0–D3 的请求语义与页面行为。
