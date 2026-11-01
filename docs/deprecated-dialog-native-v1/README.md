# 【已弃用】会话窗口原生化 v1（D0–D5）

> 2026-11-01 弃用。代码已从 `main` / `feat/ai-agent` 回退，新的实现见 [`../chat-rewrite/plan.md`](../chat-rewrite/plan.md)。
> 本目录只作踩坑参考：**不要照搬这里的方案和代码**，新代码按 `docs/native-ui-spec.md` 重新设计、重新编写。

## 为什么弃用

- 消息列表的滚动不自然：弹出键盘、切换表情 / 加号面板、键盘与面板互换都会抖，进入会话首屏也不能稳定停在底部。
- 代码大部分由多个 worker 并行委派编写，风格不统一、冗余多，难以继续维护。

## 旧代码在哪里

两个仓库各有一个备份分支 `backup/dialog-native-v1`（未推送）：

| 仓库 | 备份提交 | 回退到 | 内容 |
|---|---|---|---|
| App 子仓库 `resources/app` | `cae5bcf` | `f0b8d98` | 原生会话页（`src/features/dialog/`、`src/app/dialog*.tsx`）、`src/ui/`、任务详情起步代码、`coordinator.ts` 的 Android park 修复 |
| 主仓库 | `05b1e4719` | `f977fd117` | 网页桥接 `resources/assets/js/utils/sharedWebViewDialog*.js`、`richDoc.js`、`composerDoc.js`、`sharedWebViewMsgOps.js`、`shellMentionSource.js`、`sharedWebViewTask.js` |

查看：`git show backup/dialog-native-v1:<路径>`，或 `git diff f0b8d98 backup/dialog-native-v1 -- <路径>`。

## 本目录文件

| 文件 | 内容 |
|---|---|
| `shared-webview-dialog.md` | 会话窗口原生化总方案（分期 D0–D6、协议设计） |
| `d1-grounding.md` … `d5-grounding.md` | 各期对网页端功能的调研（网页代码位置、数据结构、交互） |
| `d3-contract.md` … `d5-contract.md` | 各期网页 ↔ 原生协议 |
| `native-ui-spec.md` | 旧版 UI 规范，含第 9 节实施记录（现行规范已瘦身，移到 `docs/native-ui-spec.md`） |
| `shared-webview.md.diff` | 当时对 `docs/shared-webview.md` 的改动（任务详情原生页的说明） |

调研文档（grounding）里的"网页端有哪些功能、代码在哪"仍然大体可用，但需要对照当前代码复核；协议文档只作反面或参考，新协议重新设计。

## 踩过的坑

### 列表与键盘（弃用的直接原因）

- **正序列表的底部位置每次都要重新计算**：底部 = 内容总高 − 可见高度 + 底部留白。v1 用 LegendList 正序列表 + `KeyboardChatScrollView` 原生抬升内容 + JS 侧 `useStickToEnd` / `maintainScrollAtEnd` / `scrollToEnd` 补滚，三方数据到达时间不同（行高异步量出、键盘在 UI 线程、留白在键盘停稳后才上报），任何一帧没对齐就会跳。首屏要先估行高、量完再修正，因此落不准底部。
- **面板与键盘互换靠"凑同一帧"**：冻结列表（`freeze`）、关闭输入区跟随（`KeyboardStickyView enabled`）、面板高度等于上次键盘高度，要求 React 提交与原生键盘事件同帧对齐，Android 上不稳定。
- 结论：用倒序列表（最新消息固定在滚动位置 0，可见区域变化不需要补滚）；键盘与面板共用一个底部高度，由 UI 线程同一帧驱动输入区和列表底边。

### 共享 WebView

- **Android 原生页盖住 WebView 时 WebView 会冻结**：react-native-screens 把被完全覆盖的页面从窗口卸下，WebView 的 JS、网络、postMessage 全部排队，原生页取数超时、上传卡 0%。v1 的处理：原生页在上时延迟约 400ms 把 WebView 搬到根级的 park 宿主，回到网页层再搬回（`coordinator.ts` `setNativeOnTop()` + `_layout.tsx` 按路由判断）。新原生页同样要处理。
- 网页只在文档加载时注册返回键等回调；共享 WebView 在组件重新挂载（热重载）时不会重载文档，页面状态要用模块级变量跨挂载保留。

### 交互细节

- 长按发送键弹菜单时若键盘打开，要先收键盘再测量按钮位置：`KeyboardController.dismiss()` 返回的 Promise 在键盘动画结束后才 resolve。
- RNGH `activeOffsetX([a, b])` 表示 dx ≤ a 或 dx ≥ b 即激活，不是区间；写成 `[14, 400]` 会一碰就激活并吃掉内层长按。只需单向时写单个正数。
- 有未保存内容的弹窗，下拉 / 点遮罩关闭前要先确认。

### 协作方式

- 多 worker 并行写 UI 导致风格不统一、各自造组件；没有逐屏视觉验收，用户打分不及格。重写由主会话亲自写、亲自在模拟器逐屏验收。
- 先定规范和公共组件，再写页面。
