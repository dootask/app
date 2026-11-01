# D2 Grounding：媒体消息现状（只读调研）

> 对象：网页会话媒体链路（`DialogUpload.vue`、`DialogWrapper.vue`、`ChatInput/index.vue`、`upload` 分片接口）+ App 现有媒体能力（`resources/app/src/features/media`）。
> 行号以当前 `feat/ai-agent` 工作区为准。本文只回答“现在是什么”，不包含实现代码。

## 1. 网页发送文件链路（选择 / 拖拽 / 粘贴 → 上传）

### 结论

- 选择文件走 iView `Upload`，即浏览器原生 `<input type="file" multiple>`；组件不限制扩展名（`uploadFormat: []`），默认单文件上限 `1024000` KB，实际值由 `DialogWrapper.maxSize` 按系统配置 `file_upload_limit * 1024` 覆盖。
- 上传地址固定为 `dialog/msg/sendfile`；multipart 字段名 `files`；额外表单字段只有 `dialog_id`、`reply_id`；请求头带 `fd`、`token`。
- 拖拽与粘贴都先进入 `sendFileMsg()`：图片先读成 DataURL 并弹出“发送预览”弹窗，确认后调用 `chatUpload.upload(file)`；非图片直接弹窗确认。点击加号里的“发送图片/上传文件”同样是打开文件选择器后直接上传，没有单独预览步骤。
- App 内“可能要发的照片”是唯一的原生预选路径：`eeuiAppGetLatestPhoto` 取最近一张，点击后以 `type:'photo'` 交给 `sendPhoto()`，再用 `eeuiAppUploadPhoto` 直传同一个 `dialog/msg/sendfile`。
- 临时消息只存在 `DialogWrapper.tempMsgs`（组件本地数组），不进 Vuex；进度用 `msg.percentage` 表示，只有分片上传设置 `showProgress: true`，普通上传的进度条被刻意隐藏。
- 失败时普通上传移除 iView 文件并 `$emit('on-error')`，分片上传额外弹窗；取消分片会 abort 在飞请求并调用 `upload/cancel`。成功统一走 `sendSuccess()`：替换临时消息、`saveDialogMsg`、更新会话最后消息；若返回 `task_id` 再刷新任务附件。
- 图片压缩只发生在前端预览缩略图：canvas 最长边 500、WebP 0.92，仅用于本地临时气泡；原文件原样上传。服务端负责统一生成 320 宽缩略图、可选图片质量压缩、`mov/webm → mp4` 转换与 mp4 压缩。
- 普通发送没有“上传前预览页”；只有拖拽/粘贴有确认弹窗。照片路径（App）也没有预览页，取到即发送。

### 证据

- `<Upload name="files" :action="actionUrl" :headers :data multiple :max-size ...>`：`DialogUpload.vue:1-17`；`actionUrl: $A.apiUrl('dialog/msg/sendfile')`：`:41`；`headers = {fd, token}`：`:49-54`；`params = {dialog_id, reply_id}`：`:56-61`；`maxSize` 默认 1024000：`:31-34`；`uploadFormat: []`：`:40`。
- `DialogWrapper.maxSize`：`DialogWrapper.vue:1392-1397`（`systemConfig.file_upload_limit * 1024`，缺省 1024000）。
- 选择后上传：`DialogUpload.handleBeforeUpload` `:104-125`；≥10MB 转分片 `:107-109`；图片先生成临时缩略图 `:113-121`。
- 进度：`handleProgress` `:199-216`；`DialogWrapper.chatFile('progress')` `:2586-2608`（`percentage = file.showProgress ? ... : false`）。
- 成功 / 失败：`DialogUpload.handleSuccess` `:218-234`（`res.ret !== 1` 时弹窗并移除文件）；`handleMaxSize` `:244-250`；`DialogWrapper.chatFile('error')` `:2610-2612`。
- 取消：`DialogUpload.cancel` `:262-280`（`controller.abort()`，有 `uploadId` 时 `POST upload/cancel`）；`DialogWrapper.onCancelSend` `:3662-3700`（分片走 `chatUpload.cancel`，照片走 `eeuiAppCancelUploadPhoto`）。
- 成功落库：`DialogWrapper.sendSuccess` `:2620-2655`（`tempMsgs.splice` 替换、`saveDialogMsg`、`updateDialogLastMsg`）；`getTaskFiles`：`DialogUpload.vue:180-182/223-225`。
- 拖拽/粘贴：`@drop.prevent="chatPasteDrag($event, 'drag')"` `DialogWrapper.vue:6`；`chatPasteDrag` `:2486-2499`（取 `dataTransfer.files` / `clipboardData.files`，拒绝文件夹）；预览弹窗 `:445-463`；确认发送 `pasteSend` `:2571-2582`；`sendFileMsg` 分流图片 / 非图片 `:1929-1961`。
- 图片临时缩略图：`imageFileToObject` `DialogUpload.vue:287-328`，`maxWidth=500, maxHeight=500`，`canvas.toDataURL('image/webp', 0.92)`，返回 `{type:'img', thumb, width, height}`。
- 服务端缩略图 / 压缩 / 视频：`Base.php:2270-2281`（mp4/mov/webm 抓首帧 `_thumb.jpg`，写 width/height）；`:2283-2326`（图片尺寸、`Image::thumbImage(..., 320, 0, 80)`、`quality` 压缩）；`:2227-2249`（mov/webm 转 mp4）；`:2250-2269`（mp4 压缩）。

## 2. 分片上传（≥10MB）

### 结论

- 阈值 10MB、分片 5MB、并发 3、重试 3 次；重试间隔 500/1000/2000ms。业务错误（会话不存在 / 归属错误 / 序号越界 / 分片大小不符）不重试。
- 流程：`upload/init`（hash/size/name/scene/scene_params）→ 按 `received` 补传 `upload/chunk`（`upload_id/index/blob`）→ `upload/merge`（`upload_id`）。init 命中同用户同 hash 的已完成文件可直接秒传（`done=true`）；同 hash 未完成会话可续传。
- 聊天文件 scene 固定为 `dialog_file`，`scene_params = {dialog_ids:[dialogId], reply_id}`；merge 阶段进入 `WebSocketDialog::sendMsgFilesFromPath()`，最终仍生成一条 `type:'file'` 消息，返回结构与 `sendfile` 对齐。
- 秒传复用只对 `file_cabinet` 生效，`dialog_file` 不做跨位置秒传。
- 服务端 init 即校验系统上限：`MAX_FILE_KB = 10G` 兜底 + 系统 `file_upload_limit`（MB）；merge 后仍由 `Base::upload` 再校验大小。`dialog_file` 使用 `type='more'`，即不限制扩展名。
- 合并时边拼接边算 MD5，必须与 init 的 hash 一致；合并锁 60s。取消删除 Redis meta/chunks/hash 索引与分片目录，24h TTL 兜底。
- 合并成功后 `dispatchFileMessages` 把 `size` 从 KB 乘回字节、把 thumb 还原为相对路径，再 `sendMsg(..., 'file', ...)`；任务群组会视 `image_attachment` 决定是否把图片同时存为任务附件。

### 证据

- 常量：`chunkedUpload.js:9-12`；不可重试错误集合 `:17-23`；进度分段 hashing 0-5 / uploading 5-95 / merging 95-100 `:26-30`。
- init 参数 `{hash,size,name,scene,scene_params}`：`chunkedUpload.js:53-59`；秒传 `done` 返回 `:63-67`；会话字段 `{upload_id,chunk_size,chunk_count,received}` `:68-72`；续传跳过已收分片 `:74-83`；并发 worker `:88-113`；merge `:116-123`。
- 分片请求 `FormData(upload_id,index,blob)` 与指数退避：`:126-152`；请求头 `token/language/platform/version/fd`：`:165-173`；MD5 每 2MB 读取并让渡主线程：`:177-189`。
- 后端常量：`ChunkUpload.php:29-38`（`CHUNK_SIZE=5MB`、`STATE_TTL=24h`、`MAX_FILE_KB=10G`、`SCENES`）；init 校验 `:50-121`；分片尺寸校验（非末片必须正好 5MB，末片为余数）`:148-159`；Redis 记录 `:160-172`；合并 + MD5 校验 + 锁 `:182-240`；取消 `:245-252`；`sessionView` `:501-513`。
- 路由参数：`UploadController.php:39-49`（init）、`:66-76`（chunk，multipart `blob`）、`:90-105`（merge）、`:119-128`（cancel）。
- scene 分发：`ChunkUpload.php:276-363`；`dialog_file` → `sendMsgFilesFromPath` `:342-358`；秒传仅 `file_cabinet` `:369-371`。
- 聊天入库：`WebSocketDialog.php:1118-1145`（`uploadFromPath`，`type:'more'`，读系统 `convert_video/compress_video`）；多会话分发与 `size *= 1024`：`:1206-1241`。
- 服务端大小 / 类型：`Base.php:2097-2140`（`more` 为空数组，不限制类型）；`:2142-2153`（KB 上限）。

## 3. App 当前状态

### 结论

- App 内的网页选择文件确实还是 `<input type="file">`：`DialogUpload` 的 iView Upload 在 WebView 中触发原生文件选择。
- Android 共享 WebView 已接管文件选择：按 `accept` 生成 `ACTION_GET_CONTENT`，支持多选；若 `accept` 含 image/video 且已授权相机，会追加拍照/录像入口。iOS 没有覆盖 `WKWebView` 默认文件选择。
- “发送最近照片”是 App 唯一已接通的原生媒体入口：网页 `ChatInput` 打开加号时调用 `eeuiAppGetLatestPhoto()`；点击缩略图后 `sendFileMsg({type:'photo'}) → sendPhoto()`，由原生 `uploadPhoto` 直传 `dialog/msg/sendfile`，字段 `files`，表单 `{dialog_id, filename}`，请求头只有 `token`。
- 原生直传的 `uploadPhoto` 已支持 `UploadTask`（multipart、fieldName、parameters、headers、ready 回调、取消），但**不是分片**；也没有把 UploadTask 的 progress 事件回传网页，当前网页照片气泡没有百分比。
- 网页端仍以 store 为唯一数据源：原生只负责取文件、上传文件；消息仍由服务端返回后经网页 `sendSuccess` 进入 `dialogMsgs`。

### 证据

- 网页照片入口：`ChatInput/index.vue:830-857`（`showMore` 打开时 `$A.eeuiAppGetLatestPhoto()`，生成 `maybePhotoData` 与背景缩略图）；`:116-119`（“可能要发的照片”）；`:1867-1879`（点击后 `$emit('on-file', {type:'photo', msg:{...}})`）。
- 网页照片发送：`DialogWrapper.sendFileMsg` `:1929-1938` → `sendPhoto` `:1967-2000`；`eeuiAppUploadPhoto({url:$A.apiUrl('dialog/msg/sendfile'), data:{dialog_id, filename}, headers:{token}, path, fieldName:'files', onReady})`。
- 网页桥：`functions/eeui.js:260-291`（最近照片）、`:294-333`（上传，`ready → success/error`）、`:336-350`（取消）。
- 原生实现：`features/media/index.ts:52`（注册 eeui 模块）、`:54-62`（`picturePreview` / `videoPreview` 消息）；`upload.ts:46-81`（`UploadTask` multipart）、`:83-116`（取消，跨页面按 URL 查找）；`latestPhoto.ts:60-110`（权限、原图、缩略图、输出结构）；`params.ts:24-41`（`url/path/fieldName/data/headers` 校验）。
- Android 文件选择：`modules/shared-webview/android/.../DooTaskSharedWebViewModule.kt:326-327`；`SharedWebViewMedia.kt:129-159`（capture 与 chooser）、`:256-260`（`ACTION_GET_CONTENT` + `EXTRA_ALLOW_MULTIPLE`）。iOS 侧无对应 override。

## 4. 原生已有能力与边界

### 结论

- `src/features/media` 已导出/注册：最近照片、multipart 上传、取消上传、图片画廊页、视频播放页、缩放图、扫码页。App 当前没有：相册条多选、原生文件选择列表、原生录音、音频播放、出站分享、系统文档预览入口。
- `PreviewScreen` 已能全屏看图（横向分页、双击/捏合缩放、下拉关闭、1–6 倍）与播放视频（expo-video、原生控件、下拉关闭、后台不续播）；视频有加载/错误态。
- 依赖现状：已有 expo-file-system、media-library、image-manipulator、image、video、camera；**没有** expo-audio、expo-sharing、expo-image-picker、expo-document-picker。
- `File.pickFileAsync` 可多选并按 MIME 过滤，结果为 `{result, canceled}`；`File.preview()/canPreview()` 已覆盖 iOS QuickLook / Android “打开方式”，不需要新依赖做系统预览；`File.digest`、`slice`、`readBytes`、`open` 可支持原生 hash 与分片读取。
- `UploadTask` 有 `progress` 事件与 `cancel()`，可作为原生分片上传的传输层；但现有 `upload.ts` 只用单次 multipart。
- x2 报告已记录两个关键限制：Android 旧壳按 `DATE_ADDED` 取“最近照片”，Expo 的 `CREATION_TIME` 对应 `DATE_TAKEN`，刚导入/下载图片可能不同；`File.pickFileAsync` 是系统文件选择器，不是相册多选。
- `app.config.ts` 已有相机、麦克风、读图片/视频权限与 iOS 后台音频模式；Android 没有 `READ_MEDIA_AUDIO`，且未注册任何音频/分享模块。
- `modules/share` 只处理“外部分享进 App”的配置写入（语言、会话、上传地址），不是出站分享。

### 证据

- 媒体注册与预览：`features/media/index.ts:12`（`pushRequest`）、`:52`（`registerModule('eeui', {...})`）、`:54-57`（picturePreview）、`:59-62`（videoPreview）。
- 上传：`upload.ts:28-37`（iOS 非 2xx / JSON 解析差异）、`:46-81`、`:83-116`；`UploadTask` 定义：`node_modules/expo-file-system/build/NetworkTasks.d.ts:11`，progress 监听 `:54`，`cancel()` `:67`。
- 最近照片：`latestPhoto.ts:60-110`；iOS JPEG 0.95：`:26-36`；缩略图计划（短边 300、5:1 裁剪、JPEG 0.7/0.9）：`:38-58`；Android `content://` 复制到 cache：`:74-80`；返回 `{status,created,thumbnail:{path,base64,width,height,size,name},original:{path,width,height,size,name}}`：`:97-107`。
- 画廊/视频：`PreviewScreen.tsx:44-82`（PicturePreview）、`:84-151`（VideoPreview）、`:153-174`（路由按 `kind: pictures|video`）。
- 扫码页文件选择：`ScannerScreen.tsx:36`（`File.pickFileAsync({mimeTypes:'image/*'})`）。
- 文件系统能力：`File.d.ts:33`（`canPreview`）、`:53`（`preview`）、`:83/105`（单选/多选 `pickFileAsync`）、`:179/191`（实例方法）；`File.types.d.ts:260-345`（Pick 选项，含 `mimeTypes/allowsMultipleSelection` 等）。
- 权限与配置：`app.config.ts:99`（iOS `UIBackgroundModes:['audio']`）、`:131-141`（CAMERA、RECORD_AUDIO、MODIFY_AUDIO_SETTINGS、READ_MEDIA_IMAGES/VIDEO；无 READ_MEDIA_AUDIO）、`:143-250`（plugins：camera/media-library/video/share 等）。
- 依赖：`package.json:10`（`expo ~58.0.14`）、`:13` camera、`:18` file-system、`:20` image、`:21` image-manipulator、`:26` media-library、`:33` video；无 audio/sharing/image-picker/document-picker。
- 分享模块：`modules/share/index.ts:1-13`（只导出 `writeSettings(settings)`）；`app.config.ts:244`（`with-share`）。
- 现有边界记录：`docs/x2-media-report.md:50`（`File.pickFileAsync` 是系统选择器）、`:59-70`（SDK 58 限制、Android DATE_ADDED 缺口）、`:107`（可用已有依赖完成图片识别）、`:118`（待补 DATE_ADDED 查询复测）。

## 5. 消息结构（图片 / 视频 / 文件 / 语音）

### 结论

- 图片、普通文件、视频共用 `type='file'`；“图片”由 `msg.type='img'` 区分，视频没有独立 type，是 `msg.ext='mp4'` + `width/height/thumb`。后端 `sendMsg('file', ...)` 会按扩展名把 `mtype` 标成 image，但存储类型仍是 `file`。
- 文件消息字段：`name`、`size`（消息里为字节；上传函数先返回 KB，分发时 `*=1024`）、`path/url`、`thumb`、`width/height`、`ext`；视频额外有 `_thumb.jpg` 与尺寸。
- 语音是 `type='record'`，字段 `path`、`size`、`duration`（毫秒）、`text`、`text_userid`；`text` 按用户可见性裁剪，只有出现在 `text_userid` 里的用户能看到转写文本。
- 文本内嵌图片不是 file 消息：`formatMsg` 把 DataURL 图片落盘后替换为 `[:IMAGE:class:width:height:path:alt:]`，展示时还原为 `<img class="browse" ...>`；文字消息可同时带多张图。
- 图片 / 视频消息没有单独的“宽度高度缺失”兜底类型；视频缩略图缺失时网页用 `<video>` 直接渲染，原生目前只显示 summary 图标。

### 证据

- 文件归一化：`WebSocketDialogMsg.php:199-233`（`file`：`msg.type = img|file`，`path/thumb` 补全；`record`：`path` 补全，`text` 按 `text_userid` 清空）；`sendMsg` 中 `file → image` 的 mtype：`:1386-1407`。
- 文件字段生成：`Base.php:2190-2200`（`name/size(KB)/file/path/url/thumb/width/height/ext`）；视频尺寸与缩略图 `:2270-2281`；图片缩略图 `:2316-2326`。
- 聊天分发：`WebSocketDialog.php:1206-1241`（`size *= 1024`、`thumb` 去域名、任务附件、`sendMsg(...,'file',...)`）。
- 文本图片：`WebSocketDialogMsg.php:1119-1130`（DataURL 图片 → `[:IMAGE:browse:W:H:path::]`）；`:1324-1328`（token → `<img class="browse" ...>`）；收集：`functions/web.js:433-455`。
- 语音：`DialogController.php:1323-1352`（`sendrecord` 组装 `{...record64save, size*1024, duration}` 后 `sendMsg(...,'record')`）；`WebSocketDialogMsg.php:211-220`（record 的 `path` 与按用户裁剪 `text`）。
- 简单描述：`functions/web.js:477-542`（record → `[语音]`；img → `[图片]`；mp4 → `[视频]`；其他 → `[文件] name`）。

## 6. 当前原生渲染

### 结论

- `MsgBody` 只有 `rich | image | system | summary` 四种；没有 file、video、record、upload 进度等专用 body。
- `buildBody`：文本 → rich（长文本/发送中加 `more`）；`file + msg.type='img'` → image；`file + ext='mp4' + 宽高` → summary（icon=`video`）；其他 file / record / location 等 → summary（icon 取 type 或 `file`）。语音因此只显示 `[语音]` 文本，不能播放。
- `MessageBubble` 对 image 只渲染 `<Image source={{uri: body.thumb}}>`，按宽高比限制最大 320；summary 渲染图标 + 最多 4 行文本。气泡的 `Pressable` 只有 `onLongPress`，图片/文件/视频点按没有处理函数。
- 发送中的临时消息 `toNativeTemp` 只生成 `type:'text'` + rich body；上传中的图片/文件不会出现在原生列表，也没有百分比；发送失败只有文本错误菜单。
- 壳协议 `DialogRequests` 没有 `dialog.gallery`、`auth.uploadContext`、媒体选择/录音/上传等请求；`dialog.send` 只接受 `ComposerDoc + mode`，即只能发文本。

### 证据

- `MsgBody`：`features/dialog/types.ts:40-47`；`NativeMsg.body`：`:64`；`DialogRequests`：`:239-280`。
- `buildBody`：`utils/sharedWebViewDialog.js:312-355`（rich `:314-329`、image `:330-339`、视频判定 `:340`、summary `:341-345`、兜底 `:350-354`）。
- 临时消息：`toNativeTemp` `:417-453`（固定 `type:'text'`，body 只有 rich）。
- 气泡：`MessageBubble.tsx:134-144`（图片尺寸）、`:259-261`（仅 `onLongPress`）、`:278-293`（rich / image / summary）、`:322-336`（summary 图标）。
- 输入区：`Composer.tsx:75`（只有 `onSend(doc, mode)`）、`:170-173`（发送模式 silent/md/text）、`:694/737`（表情、发送）——没有加号、媒体、录音入口。
- 桥接清单仍把媒体标为“待设备验收”：`docs/bridge-inventory.md:53/59/60`。

## 7. 网页查看侧（图片画廊、文件预览/下载、视频）

### 结论

- 点文件消息：`mp4` → 以单条列表打开画廊（实际走视频预览）；jpg/jpeg/webp/gif/png → `onViewPicture`；其他 → 打开 `/single/file/msg/{id}` 子页。App 用 `openAppChildPage` 加载 `web.js`，Electron 开新窗口，浏览器新标签。
- 图片画廊不是单独的“会话相册”，而是从当前已加载消息实时收集：所有图片文件消息 + 所有文本消息里 `<img class="browse">` 的图片；当前图不在列表时插到最前。App/Electron 最多传 50 张，围绕当前下标截取。
- App/Electron 的画廊最终仍调用旧 eeui 桥：图片 `action:'picturePreview'{position,paths}`，视频 `action:'videoPreview'{path,language}`；新 App 已在 `features/media/index.ts` 注册这两个消息并转为原生预览页。
- 文件子页按扩展名分流：md / text / drawio / mind / longtext / code / office / preview；office 用 OnlyOffice，其他走 `IFrame` 的在线预览地址。
- 下载：`onDownFile` 调 `dialog/msg/download?msg_id=`；`downUrl` 自动追加 token，App 内用系统浏览器打开，Electron 走下载窗口。
- 视频播放：网页文件气泡用 `<video>`/缩略图 + 播放按钮；原生已有 expo-video 播放页，但需要从原生气泡接入。
- 在线预览地址由 `FileContent::toPreviewUrl()` 生成 `/online/preview/{name}?key=...`；office 文档通过 OnlyOffice 的 document server 加载，下载地址带 `token`。服务端下载会做消息文件权限校验（`CollaborationFileService::authorizeMessage`）。

### 证据

- 文件点击分流：`DialogWrapper.onViewFile` `:4082-4127`；App 子页 `:4114-4123`；Electron `:4107-4113`；浏览器 `:4125`。
- 画廊收集：`onViewPicture` `:4129-4163`（file 图片 `:4141-4146`，文本 browse 图片 `:4147-4149`，当前图补齐 `:4152-4159`）；`previewImage` 派发 `:4161`。
- 画廊桥接：`components/PreviewImage/state.vue:33-72`（App/Electron 分支、最多 50、`.mp4 → videoPreview`）、`:76-99`（`picturePreview` / `videoPreview` 参数）。
- 下载：`onDownFile` `DialogWrapper.vue:4165-4185`；`downUrl` `store/actions.js:473-505`（token、App `eeuiAppOpenWeb`）；下载接口 `DialogController.php:2038-2061`（`authorizeMessage`、`down=preview` 重定向到 `toPreviewUrl`）。
- 文件页：`pages/single/fileMsg.vue:18-19`（OnlyOffice / IFrame）、`:84-89`（组件注册）；OnlyOffice 文件 URL 带 `token`：`components/OnlyOffice.vue:124-145`；在线预览 URL：`functions/web.js:122-123`、`FileContent.php:70-81`；文件模式分流：`File.php:931-996`。
- 视频：网页 `DialogView/file.vue:6-15`（缩略图/`<video>` + 播放按钮）；原生 `PreviewScreen.tsx:84-151`。

## 8. 语音（录制、发送、转写、播放）

### 结论

- 网页录音用 `Recorder`：mp3、64kbps、32kHz、开启降噪/回声消除；最长 3 分钟；松手时 <600ms 直接提示“说话时间太短”，不发送。
- 手势：按住说话；上移超过 10% 屏高取消；左移超过 10% 屏宽进入“转文字”模式。转文字模式先调 `dialog/msg/convertrecord` 展示/编辑文本，可选择“发送语音”或“发送文字”。
- 发送语音：`sendrecord` 参数 `dialog_id, reply_id, base64, duration`（毫秒）；base64 是 `FileReader.readAsDataURL(blob)` 的 DataURL；服务端 `record64save` 解析 `data:audio/{subtype};base64,`，只接受 `mp3` / `wav`，返回 `{name,size(KB),file,path,url,ext}`；控制器把 size 乘回字节、补 duration 后发 `type='record'`。
- 录音转文字（发送前）：`convertrecord` 把 base64 存到 `uploads/tmp/chat/{Ym}/{userid}/`，调用 `AI::transcriptions`，可带最近 5 条文本作为上下文，也可翻译；只返回文本，不生成消息。
- 已发送语音再转文字：`voice2text` 只接受 `type='record'` 的消息；若已有 `text` 且当前用户不在 `text_userid`，把当前用户追加进数组并保存；否则识别 `msg.path` 后写回 `msg.text` 与 `text_userid=[当前用户]`。没有“全局转写一次”的存储，仍是按用户可见。
- 播放是全局单例：Vuex 只维护 `audioPlaying` 地址，页面上只存在一个 `<audio id="__audio_play_element__">`；点击同一条是停止，播放结束自动停止。没有“已听”状态、没有播放进度持久化、没有自动连播下一条。
- 后端要支持原生 AAC/m4a，必须改 `Base.php:1911` 的白名单；注意正则只匹配 `audio/\w+`，`audio/x-m4a` 不会命中，若原生输出该 MIME 需要先规范化成 `audio/mp4` 或 `audio/m4a`，并把落盘扩展名统一为 `m4a`。

### 证据

- Recorder 初始化：`ChatInput/index.vue:1182-1218`（`type:"mp3", bitRate:64, sampleRate:32000`；`duration >= 3*60*1000` 自动停）；录音 UI：`:211-298`。
- 手势与最短时长：`clickSend` `:1477-1525`（左移 `(startX - moveX)/innerWidth > 0.1`，上移同理）；`startRecord` `:1562-1591`；`stopRecord` `:1593-1628`（`duration < 600` 警告）。
- 发送前转写：`convertRecord` `:1671-1706`；`convertSend` `:1734-1749`；发送语音：`uploadRecord` `:1751-1764`（`{type: blob.type, base64, duration}`）；`DialogWrapper.sendRecord` `:1892-1923`（`POST dialog/msg/sendrecord`）。
- 发送接口：`DialogController.php:1323-1352`；`convertrecord` `:1374-1441`。
- base64 保存：`Base.php:1906-1932`，正则 `'/^(data:\s*audio\/(\w+);base64,)/'` `:1909`，白名单 `if (!in_array($extension, ['mp3', 'wav']))` `:1911`。
- 已发送转写：`DialogController.php:2108-2153`（已有 text 时追加 `text_userid`；否则识别并写 `text` + `text_userid`）；网页调用 `DialogWrapper.onVoice2text` `:3737-3758`。
- 单例播放：`store/actions.js:4752-4777`（先删除旧 `__audio_play_element__`，相同 src 视为停止）；`:4784-4795`（停止）；视图播放与“正在播放”状态：`DialogView/record.vue:3`、`DialogView/index.vue:606-613`；时长/宽度显示：`record.vue:48-62`。没有 `onended` 连播或 listened 字段（全文件检索无对应写入）。

## 9. 加号面板（“+”）

### 结论

- 面板项及显示条件：
  - 可能要发的照片：仅 App（`showMore` 内调用最近照片桥）；AI bot 不显示。
  - 新会议：`recordReady`（录音脚本加载成功）。
  - 拨打电话：`canCall` = 单聊 + 非 bot + App。
  - 发送图片 / 上传文件：始终显示（AI bot 只显示上传文件）。
  - 匿名消息：`canAnon` = 单聊 + 非 bot。
  - 发起接龙 / 发起投票：群聊。
  - AI 生成：有 `dialogId` 且 `aiVisible`。
  - 全屏输入：始终显示。
- 动作归属：照片 → `$emit('on-file', {type:'photo'})` → `DialogWrapper.sendPhoto`；会议 → `emitter.emit('addMeeting')`；图片/文件 → `$emit('on-more')` → `DialogWrapper.onEventMore` → `chatUpload.handleClick()`（必须拿到 DialogUpload 实例）；电话/匿名 → DialogWrapper 自己的方法；接龙/投票 → 直接写 Vuex `dialogDroupWordChain` / `dialogGroupVote`；AI → `emitter.emit('openAIAssistant')`；全屏 → ChatInput 自身。
- 从网页侧“函数调用”的可行性：只有会议、接龙、投票、AI 这类全局事件/状态入口可从任意组件触发；图片/文件依赖 `DialogWrapper.$refs.chatUpload`，电话/匿名依赖 DialogWrapper 实例与确认弹窗。壳协议目前没有媒体系请求，原生无法直接“调用加号项”。
- 位置签到不在“+”面板，而在快捷消息条（`quick_msgs`）；点击 `locat-checkin` 打开地图页，成功后发送 `sendlocation`。

### 证据

- 面板模板：`ChatInput/index.vue:104-163`；条件：`:112`（App tooltip）、`:116`（maybePhotoShow）、`:120`（recordReady）、`:124`（canCall）、`:128/132`（图片/文件）、`:136`（canAnon）、`:140/144`（群聊接龙/投票）、`:155`（AI）、`:159`（全屏）。
- 条件定义：`canCall` `:626-628`、`canAnon` `:630-632`、`aiVisible` 来自 `mapGetters` `:609`；`recordReady` data `:451`、设置 `:1213`。
- `onToolbar` 分支：`:1852-1915`（照片 `:1867-1879`、会议 `:1881-1887`、image/file/call/anon `:1893-1898`、接龙 `:1900-1905`、投票 `:1907-1912`、AI `:1863-1865`）。
- 下游：`DialogWrapper.onEventMore` `:2703-2717`（image/file → `chatUpload.handleClick()`，call → `onCallTel`，anon → `onAnon`）；`onCallTel` `:2719-2746`；`onAnon` `:2748-2783`。
- 快捷消息：`quickMsgs` `DialogWrapper.vue:1218-1220`；显示条件 `quickShow` `:1235-1237`；位置签到 `sendQuick` `:2070-2092`；`sendlocation` `:2003-2028`。
- 壳协议无媒体项：`features/dialog/types.ts:239-280`。

## 10. D2 结论与建议

### 结论

- 需要新增的原生依赖（仅查询版本，未安装）：
  - `expo-audio@58.0.10`：原生录音 + 音频播放（可替代 expo-av；项目当前没有 expo-av）。
  - `expo-sharing@58.0.21`：出站分享本地文件。
  - `expo-image-picker@58.0.10`（建议，非必须）：相册条多选、`selectionLimit`、拍摄入口；若坚持零新依赖，只能用系统文件选择器 + media-library 自建相册列表，但拿不到稳定的相册缩略图接口。
  - 不需要 `expo-document-picker@58.0.4`：文件选择用现有 `File.pickFileAsync`。
- 可直接复用：
  - `latestPhoto.ts`：权限申请、iOS HEIC→JPEG、Android content URI 复制、300px 缩略图；可抽成“单张照片”的公共实现。
  - `upload.ts`：UploadTask multipart、ready/error/cancel 协议；分片需另写 `digest → slice → UploadTask`，保留同一套回调。
  - `PreviewScreen.tsx` / `ZoomableImage`：图片画廊与视频播放已具备分页、缩放、下拉关闭。
  - `ScannerScreen.tsx` 的 `File.pickFileAsync` 用法；`File.preview()/canPreview()` 做 QuickLook / Android open-with。
  - 网页侧 `PreviewImage/state.vue`、`onViewPicture`、`onViewFile` 的收集与分流规则可以照搬到原生。
- 明确缺口：
  - 原生无相册条、无原生文件列表、无拍照/录像后的预览页；无原生录音 UI/播放器。
  - 原生消息体没有 file/video/record/upload 进度，临时消息只支持文本；原生气泡图片/视频点按无动作。
  - 原生无 10MB 分片实现；`upload.ts` 只有单请求上传，无进度回传网页。
  - 壳协议没有 `dialog.gallery` / `auth.uploadContext` / 媒体发送请求；`docs/shared-webview-dialog.md` 已把它们列为待实现。
  - 出站分享（分享到其他 App）不存在；`modules/share` 只处理入站分享配置。
  - 后端 `record64save` 只收 mp3/wav；m4a 需放行并处理 `audio/x-m4a` 的 MIME。
  - 语音没有自动连播与“已听”状态，需要 D2 自行定义。
- 建议路线：
  1. 先补壳协议：`dialog.gallery`（返回当前会话图片列表 + 起始下标）、`auth.uploadContext`（返回 `sendfile`/`upload` 地址与 token/fd/version 头），再谈原生气泡直连。
  2. 上传复用网页的 10MB/5MB/3 并发/3 重试/取消语义；秒传只对 file_cabinet 生效，聊天场景不要承诺跨会话秒传。
  3. 录音优先 m4a（体积小），改 `Base.php:1911` 白名单并规范化 MIME；保留 mp3 作为兼容。语音转文字复用 `voice2text`（按用户存储）和 `convertrecord`（发送前转写），不要在原生另存一份全局文本。
  4. 文件预览分两类：PDF/图片/文本可下载后用 `File.preview()`；Office 继续走 `/single/file/msg/{id}` 子页（OnlyOffice 依赖 document server，原生无法轻量替代）。分享前需先落盘本地文件，再 `expo-sharing`。
  5. 视频继续用 expo-video；把网页 `videoPreview` 的路径从“mp4 单条画廊”改为原生消息点按直接打开。

### 证据

- 版本查询结果（`npm view <pkg>@latest version`）：`expo-audio 58.0.10`、`expo-sharing 58.0.21`、`expo-image-picker 58.0.10`、`expo-document-picker 58.0.4`、`expo-file-system 58.0.13`、`expo-media-library 58.0.13`、`expo-video 58.0.13`。
- 计划中的壳请求：`docs/shared-webview-dialog.md:176-187`（`dialog.gallery`、`auth.uploadContext` 尚未实现）、`:189-196`（原生直传、10MB/5MB/3/3、录音 m4a 待评审）；`features/dialog/types.ts:239-280` 当前无这些 key。
- 权限/模式：`app.config.ts:99`（iOS 后台音频）、`:131-141`（现有 Android 权限，缺 `READ_MEDIA_AUDIO`）。
- 文件/相册能力：`File.d.ts:83/105`（单选/多选）、`:33/53/179/191`（预览）；`docs/x2-media-report.md:50/59-70/107/118`。
- 服务端扩展点：`Base.php:1906-1932`（m4a 白名单与 MIME 正则）、`ChunkUpload.php:29-38`（分片常量/场景）、`WebSocketDialog.php:1118-1145`（从本地路径发文件）。

---

## 附录：D2 涉及的主要接口速查

| 用途 | 接口 | 关键参数 / 返回 |
|---|---|---|
| 发文件 | `POST api/dialog/msg/sendfile` | `files`、`dialog_id`、`reply_id`、`filename`、`image64`；返回 `{ret,msg,data}` |
| 发语音 | `POST api/dialog/msg/sendrecord` | `dialog_id`、`reply_id`、`base64`、`duration`(ms)；返回 record 消息 |
| 发送前转写 | `POST api/dialog/msg/convertrecord` | `base64`、`duration`、`dialog_id`、`translate`；返回文本 |
| 已发语音转写 | `GET/POST api/dialog/msg/voice2text` | `msg_id`；返回更新后的消息 |
| 下载文件 | `GET api/dialog/msg/download` | `msg_id`、`down=preview|yes`；需 token |
| 在线预览 | `GET /online/preview/{name}` | `key`、`version`；office 走 OnlyOffice |
| 分片 init | `POST api/upload/init` | `hash`、`size`、`name`、`scene=dialog_file`、`scene_params` |
| 分片上传 | `POST api/upload/chunk` | multipart `upload_id`、`index`、`blob` |
| 分片合并 | `POST api/upload/merge` | `upload_id`；返回 `sendfile` 同构数据 |
| 取消分片 | `POST api/upload/cancel` | `upload_id` |
| 最近照片 | 原生 `getLatestPhoto` | `{status,created,thumbnail,original}` |
| 原生上传 | 原生 `uploadPhoto` | `{url,data,headers,path,fieldName}` → ready/success/error |
