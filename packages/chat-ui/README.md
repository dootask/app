# chat-ui

通用会话界面库：消息列表、键盘/面板底部联动、输入栏外壳、跳转高亮、回到底部。不含任何 DooTask 业务逻辑。

## 边界

- 只能 import React / React Native 及其生态包，不能 import App 代码（`src/` 下任何文件）。`npm run lint` 会检查。
- 主题、文案、消息内容的外观全部由使用方注入，库里不写颜色常量和用户可见文本。
- 列表渲染引擎目前是 `@kesha-antonov/react-native-chat` 的 `MessagesContainer`，只在 `MessageList.tsx` 内使用；公开类型里不出现它的类型，换引擎不影响使用方。

## 用法

```tsx
<ChatView
  messages={messages}            // 倒序，下标 0 最新
  currentUserId={uid}
  renderMessage={renderMessage}  // 必须引用稳定（useCallback），否则整列重绘
  header={<NavBar />}
  composer={<Composer />}        // 内部用 <ChatInput />，按钮用 useChat().togglePanel('emoji')
  panels={{ emoji: <EmojiPanel />, plus: <PlusPanel /> }}
  highlightColor={tokens.highlight}
/>
```

## 底部联动

底部占用 = max(键盘高度, 面板高度)，列表和输入栏整体按它上移，不改布局。

- iOS：列表、输入栏和面板放在原生底部坞 `KeyboardDock` 里，坞的底边用约束钉在 `keyboardLayoutGuide` 上，
  由 UIKit 在键盘自己的动画里摆位置（逐帧跟随在主线程忙时会慢一拍，头几帧键盘先盖住输入栏）；面板托起也由原生 `setLift` 做。
  原生实现在 App 的 `modules/keyboard-dock`。坞的位移 React 布局树不知道，坞内视图的窗口位置要用本库导出的 `measureInWindow`。
- Android：按底部占用逐帧平移（transform）。

键盘与面板互切时先托起面板再收键盘，保证 max 不变、内容不跳。细节见 `useBottomInset.ts`。

## 依赖补丁

`patches/@react-native+virtualized-lists+0.88.0.patch`：VirtualizedList 在条数未变时直接跳过 `getDerivedStateFromProps`，
而滚动中排队的渲染窗口更新会先按新数据算好条数，于是在下标 0 插入（跳转后补齐缺口、加载更新的一页）时认不出插入，
不平移渲染窗口，`maintainVisibleContentPosition` 失效、画面跳走。补丁改为条数和首项都没变才跳过。升级 React Native 时先确认上游是否已修复，
再用 chat-lab 的 `jump-newer` 场景验证。
