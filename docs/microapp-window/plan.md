# App 应用窗口（应用窗口重设计第 5 期）

> 2026-11-21 定。总方案见主仓库 `docs/microapp-window/plan.md`（第 1 节意图表 App 列、第 5 节），通信约定见 `docs/microapp-window/contract.md` 第 6.2 节。这里只记 App 端的结构和已定的取舍。

## 结构

### 每个应用一个独立 WebView

- 原生模块 `modules/shared-webview` 从「全局唯一 WebView」改成「按 id 区分的多个 WebView」：主页面固定用 `main`，每个打开的应用一个 `app:<name>`（外部应用另有一个宿主 `host:<name>`）。
- 所有 WebView 共用同一套占位（`SharedWebViewHost`）和 park：WebView 不随页面销毁，换页、浮窗只是搬到别的占位上，所以浮窗恢复后状态还在。只有关闭应用时才销毁（`destroy(id)`）。
- 本地网页（`localhost`）同源，应用 WebView 和主页面共享 localStorage / IndexedDB，应用配置照旧经 `cacheMicroApps` 交接。

### 应用 WebView 里装什么

- **普通应用**：加载内置网页的 `#/single/apps/:name`（就是网页端「新标签页打开」的那一页）。由这份网页跑 iframe 和协议会话，弹窗、轻提示走 eeui 桥变成原生的，SDK 不用改。
- **外部应用（external）**：一个 WebView 直接加载外部地址（不接 eeui 桥）。接了 SDK 的（`sdk`）注入 `window.__dootaskHost`（channel `app`），上面再叠一个透明的宿主 WebView，加载 `#/single/apps-inject/:name`，跑协议会话、弹选人（和 Electron 的做法一样）；管理员自定义的外部菜单没有 SDK，只有外部页面。
  - 注入只在页面 origin 属于应用登记范围时进行，两个方向都核对：页面发来的消息带 origin 和是否主框架，原生只收主框架、登记范围内的；发给页面的脚本执行前再核对一次 `location.origin`。
  - 宿主 WebView 平时高度为 0，只有轻提示时占顶部一条，有弹窗时铺满。

### 原生页

- `/micro-app` 页：应用一律整页推入页面栈（`window` 意图在移动端也按整页），没有半屏、没有打开方式菜单。
- 导航栏和胶囊由原生画，网页那边不画标题栏和胶囊。导航栏高 44（比其他原生页的 52 矮，和网页移动端应用标题栏一致），返回键、居中标题、右侧胶囊，返回箭头尖端离左 16、胶囊离右 16 左右对称；沉浸式（immersive）应用没有导航栏，胶囊叠在 WebView 区域右上角。两种胶囊位置相同：离安全区上沿 7、离右 16，85 × 30，和网页 SDK `getCapsuleRect` 报的一致。
- WebView 在导航栏下、底部安全区上，应用页的 eeui 安全区报 0，网页不用再让出；空出的安全区涂应用的背景色。
- 胶囊「···」用操作菜单（`showActionSheet`）：应用自己的菜单、浮窗、重新加载（原生直接重载 WebView）、关闭应用。

### 返回、离开、关闭

- **原生返回**（导航栏返回键、Android 返回键 / 系统返回手势、iOS 左边缘右滑）默认「离开」：页面退出、收成浮窗，状态保留，不问应用。
- 网页提前同步 `nativeBack {enabled}`（应用登记了 `onNativeBack`，或网页里开着弹层）。开着时原生返回不离开，改发 `nativeBack` 给网页：网页先关自己的弹层，再发 `native_back` 给应用；都没有要处理的回 `leave`，由原生离开。手势发生时原生直接按这个状态判断，不来回问。
- iOS 系统侧滑一旦退出就撤不回，所以网页接管返回或浮窗已满（离开前要先挤掉最早的，可能挤不掉）时关掉系统侧滑，改由左边缘 20pt 的手势触发一次原生返回；只留边缘侧滑，不用全屏侧滑（和应用里的横向滑动抢手势）。
- **胶囊「×」和菜单「浮窗」** = 离开并休眠：发 `hibernate {value: true}`，网页断开 WebSocket、停轮询，应用收到不可见；点悬浮球恢复时发 `hibernate {value: false}`。不受 `nativeBack` 影响，也不问应用。WebView 不释放，被系统杀掉的话下次打开重新加载。
- **胶囊菜单「关闭应用」** = 真的关闭：发 `requestClose`，网页按关闭规则问过应用（拦住时弹确认）后回 `close`。还在加载、没接 SDK 的外部应用直接关。
- 应用自己 `close()`：网页直接回 `close`。
- 应用页出栈时由 registry 决定：标了关闭的销毁 WebView，其余收成浮窗（WebView 停 park）。

### 浮窗

- 离开的应用收成屏幕边上的悬浮球，WebView 在 park 继续运行（休眠的只是网页停了连接），点悬浮球恢复，状态还在。
- 最多 5 个浮窗。再离开一个时，从最早的开始发 `evict`：网页问 `onBeforeClose`（不弹确认），放行回 `close`、拦住回 `evictBlocked`，3 秒没回就关；被拦住的跳过问下一个，都拦住提示「浮窗已满」，留在应用里。没接 SDK 的外部应用没法问，直接关。
- 悬浮球只有一个，显示最近收起的应用图标，多个时右上角标数字；点它只有一个时直接恢复，多个时弹出列表选择，列表底部「全部关闭」逐个按 `evict` 问（应用 WebView 不在屏幕上，不弹确认），拦住的留下并提示。
- 悬浮球可以拖，松手贴到左右边上，位置记住；会议、预览、扫码这些页面上和键盘弹出时不显示。

### 应用里操作主程序

- 应用 WebView 里的网页执行全局命令（打开任务、会话等）时，本页没有登记的命令交给主页面执行（和 Electron 子窗口一样）。主页面打开的原生页（任务、会话）压在应用页上面，返回就回到应用。
- 打开应用（`microapp.open`、应用里 `openApp`）也交给主页面，由主页面决定怎么打开。

### 共享 WebView 的调整

- 应用不再在共享 WebView 里打开，层状态去掉 `microApps`、`overlay`，网页那边去掉为应用叠层的逻辑（`shellOpenLayer` 的 overlay、`restoreMicroApps`）。
- 原生页（如会话里点应用卡片）打开应用，直接经主页面打开应用页，应用页压在原生页上面，不再退回网页。

## 通信

- 应用 WebView 里的网页 → 原生：`SharedWebView` 通道（每个 WebView 都有），消息带 `type`；原生 → 网页：`window.__appWindowReceive(message)`。网页由启动脚本里的 `window.__dootaskAppWindow` 知道自己在 App 应用窗口里。
- 主页面网页 → 原生：沿用共享 WebView 的壳通道，打开应用发 `openMicroApp`；原生 → 主页面：`window.__shellAppWindow(event)`（执行转来的命令）。

## 验收

- 应用页是独立 WebView：主页面重新加载、切会话不影响应用里的状态。
- 侧滑返回、Android 返回键、导航栏返回都收成浮窗；应用登记了 `onNativeBack` 时交给应用，iOS 不能系统侧滑。
- 胶囊「×」收成浮窗并休眠，恢复后重连；菜单「关闭应用」先问应用，拦住时弹确认。
- 浮窗后回去聊天，再点悬浮球恢复，应用里的输入、滚动位置还在；第 6 个离开时挤掉最早的，都拦住提示「浮窗已满」。
- OKR 里打开关联任务：任务页压在应用页上面，返回回到 OKR。
- 外部应用能用 SDK（选人、弹窗、改胶囊菜单），跳到登记范围外的页面后拿不到通道。
