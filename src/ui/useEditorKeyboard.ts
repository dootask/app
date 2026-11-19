import { useKeyboardHandler } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * 网页编辑页（会话全屏编辑、任务描述编辑）的键盘避让：页面底部让出键盘与安全区中高的那个。
 * 网页区只在键盘弹出开始、收起结束时各改一次高度——逐帧改高度时 WKWebView 每帧重排、
 * 自带的光标避让和页面的 resize 滚动互相打架，打开时正文会抖；
 * 工具栏另外按键盘动画逐帧位移，看起来仍贴着键盘升降。
 * pageStyle 给整页，toolsStyle 给底部工具栏
 */
export function useEditorKeyboard() {
  const insets = useSafeAreaInsets();
  /** 页面已让出的键盘高度 */
  const inset = useSharedValue(0);
  /** 键盘当前高度（逐帧） */
  const height = useSharedValue(0);

  useKeyboardHandler({
    onStart: (e) => {
      'worklet';
      if (e.height > inset.get()) inset.set(e.height);
    },
    onMove: (e) => {
      'worklet';
      height.set(e.height);
    },
    onEnd: (e) => {
      'worklet';
      height.set(e.height);
      inset.set(e.height);
    },
  }, []);

  const pageStyle = useAnimatedStyle(() => ({ paddingBottom: Math.max(insets.bottom, inset.get()) }));
  const toolsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(insets.bottom, inset.get()) - Math.max(insets.bottom, height.get()) }],
  }));
  return { pageStyle, toolsStyle };
}
