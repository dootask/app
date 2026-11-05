# 任务详情原生化

> 2026-11-04 定。本文只写目标、已定的决定、验收标准和不容易查到的背景；怎么做由开发的会话读代码、实测后自己判断。
> 对应会话窗口清单 [`../chat-rewrite/features.md`](../chat-rewrite/features.md) 的 F10。设计标准：[`../native-ui-spec.md`](../native-ui-spec.md)。

## 目标

把 App 里的任务详情做成原生页面，体验达到主流任务 / 项目管理 App 的水准，并复用会话窗口 v2 已有的能力。完成后 App 里打开任务不再进入网页任务层。

## 已定的决定

- 沿用会话窗口 v2 的做法：
  - 网页任务详情只当能力清单，交互形式按 iOS / Android 的习惯重新设计。
  - 数据和操作经共享 WebView 的桥接取用、调用，和会话页一样。
- 代码由主会话亲自写，不委派。从零写，不照搬 v1；代码要干净。
- 任务里的对话直接复用会话窗口 v2，不另写一套列表和输入。
  - 会话页或 `packages/chat-ui` 需要改动时，改完要保证会话页不退化：chat-lab 全部场景重跑通过。
- 开工先建功能清单 `features.md`，格式同会话窗口清单。
  - 以网页任务详情为底线逐项盘点，标出来源和状态。
  - 汇报进度都对照这份清单，先说还差什么。

## 禁区

- 新增原生依赖要先问用户（加了就要重新出包）。
- 主仓库 `CLAUDE.md` 里冻结的巨型文件，不再往里加函数。
- 不能让会话窗口已验收的体验退化。

## 验收标准

- **能力不少于网页**：清单里的每一项要么完成，要么写明不做的理由并经用户同意。
- **入口全部接上**：现在打开网页任务层的入口都改走原生页，包括 `#任务`、任务卡片、关联任务、AI 生成的任务，以及网页里点开任务（入口盘点见 [`../chat-rewrite/web-exits.md`](../chat-rewrite/web-exits.md) B1）。
  - 横屏和网页会话一样，照旧用网页。
- **符合设计标准**：对照 UI 规范在 Android 模拟器上逐屏自查，包括深色模式。iOS 由用户真机验收。
- **质量门禁**：
  - App 端：`npm run check`。
  - 主仓库：`npm run lint`、`npm run check:lang`。
  - 改了后端：再跑 `./cmd composer stan`。

## 不容易查到的背景

- **网页任务详情**：在 `resources/assets/js/pages/manage/components/TaskDetail.vue`，约 2500 行，周边组件在同一目录的 `Task*.vue`。
- **App 现在怎么打开任务**：共享 WebView 推入一层 H5 任务层，见 `src/features/shared-webview/coordinator.ts` 的 `openTaskLayer`，网页端在 `resources/assets/js/utils/sharedWebViewShell.js`。
  - 网页打开原生页走 `shellOpenNative(name, params)`，会话页就是这样接入的（`NATIVE_PAGES`）。
- **会话页已有的可复用能力**：
  - 桥接协议：`../chat-rewrite/bridge.md`。
  - 网页端桥接：`resources/assets/js/utils/sharedWebViewDialog.js` 等。
  - 页面代码：`src/features/dialog/`。
  - 通用组件：`src/ui/`，包括头像、图标、主题 token、底部弹窗、日期时间选择、原生输入弹窗、列表、页头。
  - 全屏编辑：已有带格式工具栏的 Quill 编辑页（`src/features/dialog/composer/FullEditor.tsx`），可能用于任务描述。
- **v1 起步代码**：v1 做过任务详情的雏形，在两个仓库的 `backup/dialog-native-v1` 分支，只用来了解踩过的坑。
- **新建任务**（`web-exits.md` A2）现在退出原生页打开网页弹窗。它和任务详情共用很多表单能力，是否放进本次范围，开工时问用户。
- **Android 冻结**：原生页盖住共享 WebView 时 WebView 会冻结，会话页已经处理（`coverTopLayer`），任务页要同样处理。
- **验证环境**：在 Mac mini 的 Android 模拟器上自己验证；iOS 出开发包用 `dootask-ios-build` skill。
  - 测试服数据可以随意发、随意改。
