import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useNavigationContainerRef } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { useBridgeRuntime } from '../bridge/hooks';
import { useAppTheme } from '../bridge/messages/theme';
import { ToastHost } from '../bridge/modules/eeui/ToastHost';
import { AiFloatButton } from '../features/ai/AiFloatButton';
import { startOutbox } from '../features/dialog/outbox';
import { MicroAppFloatBall } from '../features/micro-app/MicroAppFloatBall';
import MeetingOverlay from '../features/meeting/MeetingOverlay';
import { registerNavigation } from '../features/shared-webview/coordinator';
import { SharedWebViewParkHost } from '../features/shared-webview/ParkHost';
import { useDeviceOrientation, useWindowState } from '../native';
import { ModalStackHost } from '../ui/ModalStack';

/** 只有底部弹窗的页：透明盖在网页上，弹窗自己滑入、处理返回 */
const SHEET_PAGE = { presentation: 'transparentModal', animation: 'none', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } } as const;

export default function RootLayout() {
  useBridgeRuntime();
  useDeviceOrientation();
  useWindowState();
  // 断网时排队的消息不依赖会话页开着，App 一启动就等着补发
  useEffect(startOutbox, []);
  const navigationRef = useNavigationContainerRef();
  useEffect(() => registerNavigation(navigationRef), [navigationRef]);
  const { themeName, backgroundColor } = useAppTheme();
  // 原生栈容器的底色取导航主题的 background（默认浅灰），iOS 切页时页面带圆角并错开，边缘露出的就是它
  const navTheme = useMemo(() => {
    const base = themeName === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: backgroundColor } };
  }, [themeName, backgroundColor]);

  return (
    <ThemeProvider value={navTheme}>
      {/* 页面之外的全局浮层（AI 浮动按钮）也要用手势 */}
      <GestureHandlerRootView style={styles.root}>
        <KeyboardProvider>
          <StatusBar style={themeName === 'dark' ? 'light' : 'dark'} />
          {/* 单 WebView 搬运原型的停靠位，须在 Stack 之前渲染以位于最底层 */}
          <SharedWebViewParkHost />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor },
              // iOS 侧滑返回：手势判定开始时就收起键盘（补丁见 patches/react-native-screens），
              // 晚到切页开始再收，键盘会贴着页面横向滑走、输入栏却先落下，被键盘盖住
              keyboardHandlingEnabled: true,
            }}
          >
            {/* Android 原生栈会把被完全覆盖的页面从窗口卸下，下层 WebView 的 postMessage 要等重新挂载才派发，
                发起会议的页面回传的参会人名字/头像因此丢失；透明模态让下层页面保持挂载（会议页背景不透明，外观不变）。
                presentation 须在此静态声明：页面内 setOptions 晚于入栈，不影响下层是否卸下 */}
            <Stack.Screen
              name="meeting"
              options={{ presentation: Platform.OS === 'android' ? 'transparentModal' : 'fullScreenModal' }}
            />
            {/* 图片/视频预览下拉关闭时背景渐变透明，需露出下层页面；手势由页面自行处理，关闭系统返回手势避免冲突 */}
            <Stack.Screen
              name="media-preview"
              options={{ presentation: 'transparentModal', animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }}
            />
            {/* 网页的「创建群组」「新建项目」「添加任务」（半屏）「发起会议」「加入会议」、选人、发送：只有底部弹窗，下面露出网页（不盖 WebView）；弹窗自己滑入、处理返回 */}
            <Stack.Screen name="group-create" options={SHEET_PAGE} />
            <Stack.Screen name="group-pick" options={SHEET_PAGE} />
            <Stack.Screen name="user-select" options={SHEET_PAGE} />
            <Stack.Screen name="file-send" options={SHEET_PAGE} />
            <Stack.Screen name="report-share" options={SHEET_PAGE} />
            <Stack.Screen name="project-add" options={SHEET_PAGE} />
            <Stack.Screen name="task-quick-add" options={SHEET_PAGE} />
            <Stack.Screen name="task-move" options={SHEET_PAGE} />
            <Stack.Screen name="task-send" options={SHEET_PAGE} />
            <Stack.Screen name="ai-generate" options={SHEET_PAGE} />
            <Stack.Screen name="meeting-create" options={SHEET_PAGE} />
            <Stack.Screen name="meeting-join" options={SHEET_PAGE} />
            {/* 半屏面板打开的应用：底部弹层，下面露出原来的页面 */}
            <Stack.Screen name="micro-app-sheet" options={SHEET_PAGE} />
          </Stack>
          {/* 盖在所有页面上（iOS 的模态页在它之上，这些页本就不显示按钮），弹层、轻提示再盖住它；应用浮窗的悬浮球同理 */}
          <AiFloatButton />
          <MicroAppFloatBall />
          <ModalStackHost />
          <ToastHost />
          <MeetingOverlay />
        </KeyboardProvider>
      </GestureHandlerRootView>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
