import { SQLiteStorage } from 'expo-sqlite/kv-store';
import { useGlobalSearchParams, usePathname } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { Easing, Extrapolation, FadeIn, FadeOut, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getPageWebViewState } from '../../bridge/modules/webview/state';
import { getPage } from '../../bridge/pages';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { useColors } from '../../ui/tokens';
import { openNativePage } from '../shared-webview/coordinator';
import { onShellBoot } from '../shared-webview/shellRpc';
import { floatState, type FloatState } from './assistantApi';

const TEXTS = ['AI 助手'] as const;

const SIZE = 44;
/** 红点直径（含 2 的描边） */
const DOT = 12;
/** 竖条时红点探出竖条的距离 */
const DOT_OUT = 4;
const BAR_WIDTH = 12;
const BAR_HEIGHT = 48;
const MARGIN = 12;
const COLLAPSE_DELAY = 5000;
const SNAP = { duration: 450, easing: Easing.out(Easing.cubic) };

/** 不显示的页面：助手页本身、会议、预览、扫码，以及盖在网页上的弹窗页和自带 AI 入口的新建任务 */
const HIDDEN_ROUTES = new Set(['/ai-assistant', '/ai-generate', '/group-create', '/meeting', '/meeting-create', '/meeting-join', '/media-preview', '/scanner', '/task-add']);

/** 位置：靠哪边、中心离窗口底边多远、是否收成竖条 */
interface FloatPosition {
  right: boolean;
  bottom: number;
  collapsed: boolean;
}

const storage = new SQLiteStorage('dootask-ai');
const STORAGE_KEY = 'floatButton';

function loadPosition(height: number): FloatPosition {
  try {
    const saved = JSON.parse(storage.getItemSync(STORAGE_KEY) ?? 'null') as FloatPosition | null;
    if (saved && typeof saved.bottom === 'number') return { right: !!saved.right, bottom: saved.bottom, collapsed: !!saved.collapsed };
  } catch {
    // 读不出来按默认位置
  }
  // 默认右下，离底边四分之一屏，避开会话输入区
  return { right: true, bottom: Math.max(Math.round(height / 4), 100), collapsed: false };
}

/** 该不该显示、有没有红点（网页推送；网页重新加载后再取一次） */
function useFloatState(): FloatState {
  const [state, setState] = useState<FloatState>({ visible: false, unread: false });
  useEffect(() => {
    const refresh = () => {
      floatState.get().then(setState, () => {});
    };
    refresh();
    const offBoot = onShellBoot(refresh);
    const off = floatState.subscribe(setState);
    return () => {
      offBoot();
      off();
    };
  }, []);
  return state;
}

/**
 * 全局 AI 浮动按钮（网页、原生页上都有，App 竖屏时网页不再画自己的；方案见 docs/ai-assistant/plan.md「二期」）
 * - 点按打开 AI 助手；在会话页、任务详情页点时带上当前会话 / 任务，在二级网页页面（openWindow 打开的 /web）点时带上它的当前地址
 * - 拖动跟手（最少留三分之一在屏幕里），松手吸到左右边；拖到贴边松手、或停 5 秒收成竖条，点竖条先展开；位置记在本地
 * - 未登录、没装 AI 应用、用户在 ai 插件「个人偏好」里关掉了，以及横屏、键盘弹出、HIDDEN_ROUTES 里的页面不显示
 * - 位置与拖动都是 UI 线程的共享值，松手后才回 JS 记位置、排收起
 */
export function AiFloatButton() {
  useTranslations(TEXTS);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ dialogId?: string; taskId?: string; pageName?: string; name?: string }>();
  const { visible: enabled, unread } = useFloatState();
  const keyboard = useKeyboardState((state) => state.isVisible);

  const [initial] = useState(() => loadPosition(height));
  const position = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** 中心点与收起进度（0 展开，1 竖条） */
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const bar = useSharedValue(initial.collapsed ? 1 : 0);
  const start = useSharedValue({ x: 0, y: 0 });

  const minY = insets.top + MARGIN + SIZE / 2;
  const maxY = height - insets.bottom - MARGIN - SIZE / 2;
  const centerX = useCallback((onRight: boolean, collapsed: boolean) => {
    const offset = collapsed ? BAR_WIDTH - SIZE / 2 : MARGIN + SIZE / 2;
    return onRight ? width - offset : offset;
  }, [width]);

  const save = useCallback((next: FloatPosition) => {
    position.current = next;
    storage.setItemSync(STORAGE_KEY, JSON.stringify(next));
  }, []);

  const collapse = useCallback(() => {
    const pos = position.current;
    bar.set(withTiming(1, SNAP));
    cx.set(withTiming(centerX(pos.right, true), SNAP));
    save({ ...pos, collapsed: true });
  }, [bar, cx, centerX, save]);

  const scheduleCollapse = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(collapse, COLLAPSE_DELAY);
  }, [collapse]);

  const cancelCollapse = useCallback(() => clearTimeout(timer.current), []);

  // 窗口尺寸变化（含首次）：按记下的位置摆好
  useEffect(() => {
    const pos = position.current;
    cx.set(centerX(pos.right, pos.collapsed));
    cy.set(Math.min(Math.max(height - pos.bottom, minY), maxY));
  }, [cx, cy, centerX, height, minY, maxY]);

  useEffect(() => {
    if (!position.current.collapsed) scheduleCollapse();
    return cancelCollapse;
  }, [scheduleCollapse, cancelCollapse]);

  const dropped = useCallback((onRight: boolean, centerY: number, collapsed: boolean) => {
    save({ right: onRight, bottom: height - centerY, collapsed });
    if (!collapsed) scheduleCollapse();
  }, [height, save, scheduleCollapse]);

  const open = useCallback(() => {
    const target: Record<string, string> = {};
    if (pathname === '/dialog' && params.dialogId) target.dialogId = String(params.dialogId);
    if (pathname === '/task' && params.taskId) target.taskId = String(params.taskId);
    if (pathname === '/micro-app' && params.name) target.appWindow = String(params.name);
    const page = pathname === '/web' && params.pageName ? getPage(String(params.pageName)) : undefined;
    if (page) target.url = getPageWebViewState(page).currentUrl;
    openNativePage('aiAssistant', target);
  }, [pathname, params.dialogId, params.taskId, params.pageName, params.name]);

  const tapped = useCallback(() => {
    const pos = position.current;
    if (!pos.collapsed) {
      open();
      return;
    }
    bar.set(withTiming(0, SNAP));
    cx.set(withTiming(centerX(pos.right, false), SNAP));
    save({ ...pos, collapsed: false });
    scheduleCollapse();
  }, [bar, cx, centerX, open, save, scheduleCollapse]);

  const pan = usePanGesture({
    minDistance: 4,
    onActivate: () => {
      'worklet';
      runOnJS(cancelCollapse)();
      // 从竖条拖出：恢复成圆，位置跟着手指从屏幕边拉出来
      if (bar.get() > 0) bar.set(withTiming(0, { duration: 150 }));
      start.set({ x: cx.get(), y: cy.get() });
    },
    onUpdate: (event) => {
      'worklet';
      const reach = SIZE / 2 - SIZE / 3;
      cx.set(Math.min(Math.max(start.get().x + event.translationX, -reach), width + reach));
      cy.set(Math.min(Math.max(start.get().y + event.translationY, minY), maxY));
    },
    onDeactivate: () => {
      'worklet';
      const onRight = cx.get() >= width / 2;
      const edge = onRight ? width - cx.get() - SIZE / 2 : cx.get() - SIZE / 2;
      const collapsed = edge < MARGIN;
      bar.set(withTiming(collapsed ? 1 : 0, SNAP));
      const offset = collapsed ? BAR_WIDTH - SIZE / 2 : MARGIN + SIZE / 2;
      cx.set(withTiming(onRight ? width - offset : offset, SNAP));
      runOnJS(dropped)(onRight, cy.get(), collapsed);
    },
  });
  const tap = useTapGesture({
    onActivate: () => {
      'worklet';
      runOnJS(tapped)();
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  // 收起不改宽度：圆滑到屏幕外只露 BAR_WIDTH，露出的一边就是贴边竖条，被屏幕裁掉的一边自然是直的
  // 拉高、圆角收小只在最后一段（大半已出屏）做，看得见的时候一直是带图标的圆
  const animated = useAnimatedStyle(() => {
    const morph = interpolate(bar.get(), [0.6, 1], [0, 1], Extrapolation.CLAMP);
    const h = SIZE + (BAR_HEIGHT - SIZE) * morph;
    return {
      height: h,
      borderRadius: SIZE / 2 + (6 - SIZE / 2) * morph,
      transform: [{ translateX: cx.get() - SIZE / 2 }, { translateY: cy.get() - h / 2 }],
    };
  });
  const iconStyle = useAnimatedStyle(() => ({ opacity: interpolate(bar.get(), [0.5, 0.9], [1, 0], Extrapolation.CLAMP) }));
  // 红点：圆的右上角；收成竖条时挪到露出来那条的顶上，跟着收起进度一起移过去
  const dotStyle = useAnimatedStyle(() => {
    const progress = bar.get();
    // 竖条露出的是按钮朝内的 BAR_WIDTH 宽，红点往上、往屏幕内侧各探出 DOT_OUT
    const left = cx.get() > width / 2 ? BAR_WIDTH - DOT - DOT_OUT : SIZE - BAR_WIDTH + DOT_OUT;
    return { top: interpolate(progress, [0, 1], [0, -DOT_OUT]), left: interpolate(progress, [0, 1], [SIZE - DOT, left]) };
  });

  // 竖屏判断与网页 windowState.portrait 一致（宽比高多不过 50），网页按同一规则让出自己的按钮，两边不会同时画或都不画
  const portrait = width - height <= 50;
  const visible = enabled && portrait && !keyboard && !HIDDEN_ROUTES.has(pathname);
  if (!visible) return null;

  return (
    // 位移放在外层，手势区在里面铺满：GestureDetector 的原生包装按布局位置判定点中，放外面会停在左上角，点按落到下面的网页
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={[styles.button, { backgroundColor: colors.primary, boxShadow: `0 4px 12px ${colors.primary}66` }, animated]}
    >
      <GestureDetector gesture={gesture}>
        <View style={styles.touch} accessibilityRole="button" accessibilityLabel={t('AI 助手')}>
          <Animated.View style={iconStyle}>
            <Icon icon={Sparkles} color="#FFFFFF" size={20} />
          </Animated.View>
        </View>
      </GestureDetector>
      {/* 描边用底色圆垫在下面：borderWidth 画圆时背景色会从描边外缘漏出一圈细边 */}
      {unread && (
        <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: colors.surface }, dotStyle]}>
          <View style={[styles.dotInner, { backgroundColor: colors.danger }]} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  button: { position: 'absolute', left: 0, top: 0, width: SIZE },
  touch: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', width: DOT, height: DOT, borderRadius: DOT / 2, padding: 2 },
  dotInner: { flex: 1, borderRadius: DOT / 2 },
});
