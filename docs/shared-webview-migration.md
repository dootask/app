# 阶段 1：主页面迁到共享 WebView 的能力清单

范围：只迁主页面 `src/app/index.tsx`。二级页面 `web.tsx`、会议、`bridge-test` 继续用 `BridgeWebView`（react-native-webview），两套实现并存。
来源：`src/bridge/BridgeWebView.tsx` 的 props、`src/bridge/modules/webview/*`、`patches/react-native-webview+14.0.1.patch`、react-native-webview 未显式配置但默认提供的行为。

图例：**N** = 原生模块（`modules/shared-webview`）实现，**J** = JS 层实现，**—** = 无需处理。

## 1. 网页加载与桥接（核心，必须首批完成）

| 能力 | 现状来源 | iOS | Android | 说明 |
|---|---|---|---|---|
| 加载 URL / html | `source`、`toSource()` | N | N | 已有 `load`/`loadHtml`；data:text/html 继续由 JS 转 html |
| UA 后缀 | `applicationNameForUserAgent` | N | N | `ios_kuaifan_eeui/版本`、`android_kuaifan_eeui/版本`，主题变化时更新；后端靠它识别 App |
| 文档开始脚本（eeui 桥），仅主框架 | `injectedJavaScriptBeforeContentLoaded` + 补丁 | N | N | 需支持运行时替换（加载开始时刷新快照）。iOS 只替换 WKUserScript、不动消息通道（规避旧问题：替换脚本导致桥接调用丢失）；Android 用 `WebViewCompat.addDocumentStartJavaScript`，不支持时回退 onPageStarted 注入 |
| 消息通道 `window.ReactNativeWebView.postMessage` | 内置 | N | N | 对象名改为 `ReactNativeWebView`，`injected.ts` 不用改；原型的 `SharedWebView` 名保留作别名 |
| 加载后脚本 | `injectedJavaScript`（偏好脚本） | J | J | 收到 onLoadEnd 后 evaluate |
| `injectJavaScript` / `reload` / `goBack` | ref.webview | N | N | 主页面用到 evaluate、reload |
| 加载事件 | onLoadStart(loading) / onLoad / onLoadEnd / onNavigationStateChange(url) | N | N | `webLoadedRef`、深链/推送、快照重置都依赖；Android pushState 也会触发 loadStart（loading=false），语义需保持 |
| 页面注册 `registerPage` / `PageHandle` | `pages.ts` | J | J | injector 改为模块 evaluate |
| 组件封装 | `BridgeWebView` | J | J | 新建 `SharedBridgeWebView`，对外接口（ref.page、ref.webview、事件 props）与 `BridgeWebView` 一致，`index.tsx` 只换组件 |

## 2. 导航拦截与新窗口

| 能力 | 现状来源 | iOS | Android | 说明 |
|---|---|---|---|---|
| 非网页协议交系统打开 | `onShouldStartLoadWithRequest` | N | N | 规则固定（http/https/about/data/blob/file 放行，其余 `openURL`），原生侧直接判定，不必像 react-native-webview 那样同步等 JS |
| target=_blank / window.open | `onOpenWindow`、`setSupportMultipleWindows`、`javaScriptCanOpenWindowsAutomatically` | N | N | iOS `createWebViewWith` 返回 nil 并发事件；Android `onCreateWindow` 取目标 URL 后发事件，JS 转 `__onCreateTarget` |

## 3. 权限、文件、媒体

| 能力 | 现状来源 | iOS | Android | 说明 |
|---|---|---|---|---|
| JS 弹框 alert / confirm / prompt | react-native-webview 默认 WKUIDelegate | N | — | **WKWebView 不实现 UIDelegate 时 alert 不弹**，必须补 |
| 相机/麦克风 | `mediaCapturePermissionGrantType="grant"`；补丁 `__onPermissionRequest` | N | N | iOS 15+ 直接授予；Android `onPermissionRequest` + 运行时权限申请，结果回调 `window.__onPermissionRequest("recordAudio", granted)`（补丁行为），处理取消 |
| 定位 | `geolocationEnabled` | — | N | Android `onGeolocationPermissionsShowPrompt` + 运行时权限 |
| 文件选择 `<input type=file>` | 默认 | — | N | Android `onShowFileChooser`：相册/文件/拍照（capture），需 Activity 结果回调（Expo `OnActivityResult`）；iOS 系统自带 |
| 下载 | 默认 DownloadListener | — | N | Android 交 DownloadManager（带 Cookie 与 UA），iOS 现状无下载处理，保持 |
| 媒体播放 | `allowsInlineMediaPlayback`、`mediaPlaybackRequiresUserAction`（iOS true / Android false） | N | N | 对齐现有取值 |
| 混合内容 | `mixedContentMode="always"` | — | N | |
| Cookie | `sharedCookiesEnabled`、`thirdPartyCookiesEnabled` | N | N | iOS 加载前同步 `HTTPCookieStorage` 到 WKHTTPCookieStore；Android 开第三方 Cookie，进后台 `CookieManager.flush()` |
| 文件访问 | `allowFileAccess` | — | N | |

## 4. 滚动、键盘、外观

| 能力 | 现状来源 | iOS | Android | 说明 |
|---|---|---|---|---|
| 关闭回弹、滚动减速 | `bounces={false}`、`decelerationRate`、`overScrollMode="never"` | N | N | |
| 禁止滚动开关 | `scrollEnabled` + 补丁（iOS 不钉 bounds） | N | J | iOS 只关 scrollView.isScrollEnabled；Android 靠偏好脚本 CSS |
| 内容 inset | `contentInset bottom=-安全区`、`contentInsetAdjustmentBehavior="never"`、`automaticallyAdjustContentInsets={false}` | N | — | iOS 首页对齐 eeui fullscreen |
| 隐藏键盘工具条 | `hideKeyboardAccessoryView` | N | — | 运行时替换 WKContentView 的 inputAccessoryView |
| 无需点击即可聚焦弹键盘 | `keyboardDisplayRequiresUserAction={false}` | N | — | 私有方法 hook（与 react-native-webview 同法） |
| 键盘避让 | `KeyboardInset` | J | J | 包在占位外层，不变 |
| 禁止返回手势 | `allowsBackForwardNavigationGestures={false}` | N | — | WKWebView 默认即关 |
| 主题背景色 | style backgroundColor | N | N | 透明 + 占位背景，或模块设置 |
| 长按选择禁用、长按振动 | 补丁 `disabledUserLongClickSelect`、`hapticBackEnabled` | — | N | 改为模块方法，由 `webview` 桥模块调用 |
| 调试 | `webviewDebuggingEnabled={__DEV__}` | N | N | iOS 16.4+ `isInspectable` |

## 5. 稳定性与生命周期

| 能力 | 现状来源 | iOS | Android | 说明 |
|---|---|---|---|---|
| 渲染进程崩溃 | `onContentProcessDidTerminate` / `onRenderProcessGone` → reload | N | N | iOS reload 即可；**Android 进程丢失后 WebView 不可再用，需销毁重建、重挂当前占位、重新注册脚本并加载**（单 WebView 模型的新约束） |
| Activity 重建 | — | — | N | 原型已用 MutableContextWrapper |
| 进后台 `__onPagePause` | `modules/page-lifecycle`（Android 遍历视图树找 WebView） | — | — | 共享 WebView 也在视图树中，无需改，需回归 |
| 快照 `createSnapshot` | react-native-view-shot 截占位容器 | J | J | 截的是容器，WebView 是其子视图，预计不变，需回归 |
| 收起键盘 `keyboardHide` | `legacy-store.hideSoftInput` / blur | — | — | 不依赖 WebView 实现 |

## 6. 开关与回退

- 开关：已取消（2026-11-05）。主页面固定用 `SharedBridgeWebView`，开发包、正式包一致；`BridgeWebView` 只留给二级网页页（`web.tsx`）和桥接自测页。
- 数据连续性（**首要验证**）：同源 `localhost:22223`，iOS 两者都用 `WKWebsiteDataStore.default()`，Android 同一应用数据目录。切换前后登录态、localStorage、IndexedDB 不能丢。

## 实施顺序与验收

1. **核心**（第 1、2 节 + 渲染进程崩溃 + 开关）：主页面能登录、收发消息、打开二级页面、深链/推送跳转、前后台恢复
2. **iOS 补齐**：JS 弹框、inset、键盘工具条与自动聚焦、Cookie、滚动开关
3. **Android 补齐**：权限回调、定位、文件选择、下载、长按/振动
4. **回归**：按 `docs/page-compat-audit.md` 与 `docs/bridge-inventory.md` 过一遍主页面涉及的桥接方法；双端出包实测

### 进度

- 第 1 步代码完成（2026-10-30）：原生模块补齐 UA、启动脚本、双消息通道、加载/地址/新窗口事件、非网页协议拦截、渲染进程崩溃恢复（Android 销毁重建）；`src/bridge/SharedBridgeWebView.tsx` + 开关 `src/features/shared-webview/flag.ts`（开发包默认开）；主页面注册为协调器根层，测试改为在主页面打开 `dootask-dev://shared-native-test`。待双端实测验收。
- 第 2 步 iOS 补齐代码完成（2026-10-30）：JS 弹框（按钮文案同 react-native-webview）、相机/麦克风直接授予、系统 Cookie 首次加载前写入并回写、`contentInset` / `scrollEnabled` / 隐藏键盘工具条 / 自动聚焦（私有方法做法同 react-native-webview，自动聚焦透传 activityStateChanges 全宽）。这些设置作用于唯一 WebView，目前由主页面下发，其他 H5 层沿用同一设置（阶段 2 再按层区分）。
- 第 3 步 Android 补齐代码完成（2026-10-30）：能力代码在 `SharedWebViewMedia.kt`，权限统一走 Expo `appContext.permissions`。
  - 相机/麦克风：运行时申请后 grant，回调 `__onPermissionRequest`（补丁行为，拒绝也回 false）。
  - 定位：精确与大致位置一起申请，任一授予即允许。
  - 文件选择：`OnActivityResult` 接结果；模块自带 FileProvider（`${applicationId}.sharedwebview.fileprovider`），不依赖 react-native-webview；capture 直拍会先申请相机权限，这是比 react-native-webview 多做的一步。
  - 下载：交 DownloadManager。
  - 长按选择禁用与长按振动：新增模块方法，由 `SharedBridgeWebView` 订阅页面 webview 状态后下发。
- 第 4 步回归完成（2026-10-30），双端真机验收通过，**阶段 1 完成**。
  - 主页面的桥接方法只经 `page.inject` / `ref.webview.reload` 访问 WebView，两者都已接到模块，eeui / webview 模块无需改动。
  - 以下各项不依赖 WebView 实现：Android `page-lifecycle` 遍历视图树（共享 WebView 在树中）；`keyboardHide`（Android 走 IMM）；`createSnapshot`（截占位外层容器，WebView 为原生子视图）；返回键（走页面回调）。
  - 默认配置差异：Android 补上了 react-native-webview 固定设置的 `builtInZoomControls=true`、`displayZoomControls=false`、`allowContentAccess=false`；iOS 默认值（链接预览、画中画、数据识别、减速率）与 WKWebView 默认一致，无需处理。
  - Android 的 `menuItems=[]` 不再生效，改由原生长按消费，加上偏好脚本 CSS 实现禁止选择。

风险最高的三项：Android 文件选择（Activity 结果）、Android 渲染进程重建、iOS 自动聚焦/工具条的私有 API 方式。
