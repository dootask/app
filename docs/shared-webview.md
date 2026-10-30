# 单 WebView 搬运：原生页与 H5 混合方案

目标：在 RN 全量重写之外，先把个别页面（聊天、任务）原生化，并保证 H5 ↔ 原生来回切换时 H5 不空白、不重载。

## 核心机制（原型已验证，2026-10-30）

- **全局唯一 WebView，永不销毁**。由自写 Expo 模块 `modules/shared-webview`（iOS WKWebView / Android WebView）持有，页面里只放占位 `SharedWebViewHost`，`setActiveHost(hostId)` 决定 WebView 挂在哪个占位上。
- **H5 层**：每个 H5 页面是一层，层之间至少隔一个原生页（H5 跳 H5 在网页内部完成）。WebView 永远挂在最上层的 H5 占位上。
- **全局层记录** `{hostId, history[]}`：层内跳转由网页回报历史；返回到某层时按记录恢复。
- **换层流程**：WebView 先停到 park 占位（根布局最底层、在窗口内被盖住，保证仍在渲染）→ 调网页 `__shellNavigate(history, token)` → 网页切好路由并绘制后回 `ready`（超时 800ms）→ 挂到目标占位 → 推入页面。
- **出栈判定**：用占位页面组件卸载判定，不用 `transitionEnd closing`（被覆盖时也会触发）。
- **返回动画**：iOS 由 react-native-screens 截图承担；Android 搬走前先 `endViewTransition` 结束保留绘制，并把截图贴回原占位。

已验证：iOS/Android 双端、模拟网页与真实 DooTask 网页（`/manage/project/:id`），滑入无闪烁、状态保留、多层交替返回正确。

## 已知问题与未覆盖

| 问题 | 说明 | 处理阶段 |
|---|---|---|
| 弹窗不属于路由 | 会话窗口、任务详情是弹窗，切到新 H5 层后仍显示；层状态要包含"路由 + 打开的弹窗" | 阶段 2 |
| 系统返回键 | 应先让网页层内返回（关弹窗 → 层内后退），到底再退出该层 | 阶段 2 |
| 截图内存 | 每个被覆盖的 H5 层留一张截图，层数多时需限制 | 阶段 1 |
| 深链/推送直达中间页 | 层记录如何初始化未设计 | 阶段 3 |
| 原型网页以浏览器模式运行 | 共享 WebView 未带 App UA 与 eeui 桥 | 阶段 1 |

## 计划

### 阶段 1：主页面切到共享 WebView（不新增原生页，行为不变）

把 `BridgeWebView`（react-native-webview + 补丁）在主页面上的能力迁到自写模块，主页面 `index.tsx` 改为渲染占位。完整清单与实施顺序见 [shared-webview-migration.md](shared-webview-migration.md)，概要：

- UA 后缀（`android_kuaifan_eeui` / `ios_kuaifan_eeui`，后端据此识别 App）、主题背景色
- 文档开始注入脚本（eeui 桥）、`postMessage` 通道、`invokeWindow`
- `onShouldStartLoadWithRequest`（外链与 scheme 拦截）、`onOpenWindow` / target=_blank
- 文件选择、相机/麦克风/定位权限、媒体内联播放、下载
- 渲染进程崩溃重载、键盘与安全区（`KeyboardInset`、iOS `contentInset`、隐藏键盘工具条）
- Cookie 共享、调试开关

验收：全部现有功能回归通过，可灰度开关（旧包或开关关闭时仍用 `BridgeWebView`）。

### 阶段 2：网页壳协议正式化（前端）

- `utils/sharedWebViewShell.js` 由原型转正：层状态 = 路由 + 弹窗（会话 id、任务 id 等），`__shellNavigate` 恢复完整层状态，换层时关闭不属于目标层的弹窗
- 系统返回键：壳先问网页能否层内返回
- 网页 → 壳"打开原生页"的统一入口（替代原型的按钮）

### 阶段 3：第一个原生页

候选：任务详情（数据结构清晰、弹窗形态，适合先行）或聊天（价值最高、复杂度最高：消息列表、输入、文件、实时推送）。原生页需要的基础：登录 token 与 API 调用、WebSocket 数据共享方式（原生自连或经网页转发）、深链/推送直达。

## 文件

- 原生模块：`modules/shared-webview/`（iOS Swift、Android Kotlin、`index.ts`）
- 导航协调：`src/features/shared-webview/coordinator.ts`、`ParkHost.tsx`（根布局）
- 测试页（开发用）：`src/app/shared-web-test.tsx`（`?real=1` 加载真实网页）、`src/app/shared-native-test.tsx`、`src/devtools/sharedWebTestHtml.ts`
- 网页端：`resources/assets/js/utils/sharedWebViewShell.js`（主仓库）
