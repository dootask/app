import { Image } from 'expo-image';
import { usePathname } from 'expo-router';
import { SQLiteStorage } from 'expo-sqlite/kv-store';
import { AppWindow, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { Easing, FadeIn, FadeOut, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showActionSheet } from '../../ui/ActionSheet';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { useColors } from '../../ui/tokens';
import { closeFloatingMicroApps, floatingMicroApps, restoreMicroApp, type MicroAppWindow } from './registry';
import { useMicroApps } from './useMicroApps';

// 全部关闭时没关掉的提示在 registry 里，顺带取译文
const TEXTS = ['浮窗', '全部关闭', '(*)个应用有未保存的内容，没有关闭'] as const;

const SIZE = 52;
const ICON = 32;
const MARGIN = 12;
const SNAP = { duration: 350, easing: Easing.out(Easing.cubic) };

/** 不显示的页面：会议、预览、扫码 */
const HIDDEN_ROUTES = new Set(['/meeting', '/media-preview', '/scanner']);

/** 位置：靠哪边、中心离窗口底边多远 */
interface BallPosition {
  right: boolean;
  bottom: number;
}

const storage = new SQLiteStorage('dootask-micro-app');
const STORAGE_KEY = 'floatBall';

function loadPosition(height: number): BallPosition {
  try {
    const saved = JSON.parse(storage.getItemSync(STORAGE_KEY) ?? 'null') as BallPosition | null;
    if (saved && typeof saved.bottom === 'number') return { right: !!saved.right, bottom: saved.bottom };
  } catch {
    // 读不出来按默认位置
  }
  // 默认右边、屏幕中间偏下，在 AI 浮动按钮上面
  return { right: true, bottom: Math.round(height * 0.45) };
}

function AppIcon({ win, size, fallback }: { win: MicroAppWindow; size: number; fallback: string }) {
  if (/^https?:\/\//.test(win.info.icon)) {
    return <Image source={win.info.icon} style={{ width: size, height: size, borderRadius: size / 4 }} contentFit="cover" />;
  }
  return <Icon icon={AppWindow} size={size * 0.7} color={fallback} />;
}

function showFloatingList() {
  const apps = floatingMicroApps();
  showActionSheet({
    title: t('浮窗'),
    groups: [
      apps.map((win) => ({ key: win.name, label: win.info.title, icon: AppWindow, onPress: () => restoreMicroApp(win.name) })),
      [{ key: 'close-all', label: t('全部关闭'), icon: X, danger: true, onPress: () => void closeFloatingMicroApps() }],
    ],
  });
}

/**
 * 应用浮窗的悬浮球（docs/microapp-window/plan.md「浮窗」）：显示最近收起的应用图标，多个时角标数字
 * - 点按：只有一个直接恢复，多个弹列表选，列表底部可全部关闭（逐个问应用，拦住的留下）
 * - 拖动跟手，松手吸到左右边，位置记在本地；键盘弹出、会议 / 预览 / 扫码页不显示
 */
export function MicroAppFloatBall() {
  useTranslations(TEXTS);
  useMicroApps();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const pathname = usePathname();
  const keyboard = useKeyboardState((state) => state.isVisible);
  const apps = floatingMicroApps();

  const [initial] = useState(() => loadPosition(height));
  const position = useRef(initial);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0 });

  const minY = insets.top + MARGIN + SIZE / 2;
  const maxY = height - insets.bottom - MARGIN - SIZE / 2;
  const edgeX = useCallback((onRight: boolean) => (onRight ? width - MARGIN - SIZE / 2 : MARGIN + SIZE / 2), [width]);

  // 窗口尺寸变化（含首次）：按记下的位置摆好
  useEffect(() => {
    const pos = position.current;
    cx.set(edgeX(pos.right));
    cy.set(Math.min(Math.max(height - pos.bottom, minY), maxY));
  }, [cx, cy, edgeX, height, minY, maxY]);

  const dropped = useCallback((onRight: boolean, centerY: number) => {
    position.current = { right: onRight, bottom: height - centerY };
    storage.setItemSync(STORAGE_KEY, JSON.stringify(position.current));
  }, [height]);

  const tapped = useCallback(() => {
    const list = floatingMicroApps();
    if (list.length === 1) restoreMicroApp(list[0].name);
    else if (list.length > 1) showFloatingList();
  }, []);

  const pan = usePanGesture({
    minDistance: 4,
    onActivate: () => {
      'worklet';
      start.set({ x: cx.get(), y: cy.get() });
    },
    onUpdate: (event) => {
      'worklet';
      cx.set(Math.min(Math.max(start.get().x + event.translationX, SIZE / 2), width - SIZE / 2));
      cy.set(Math.min(Math.max(start.get().y + event.translationY, minY), maxY));
    },
    onDeactivate: () => {
      'worklet';
      const onRight = cx.get() >= width / 2;
      cx.set(withTiming(onRight ? width - MARGIN - SIZE / 2 : MARGIN + SIZE / 2, SNAP));
      runOnJS(dropped)(onRight, cy.get());
    },
  });
  const tap = useTapGesture({
    onActivate: () => {
      'worklet';
      runOnJS(tapped)();
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: cx.get() - SIZE / 2 }, { translateY: cy.get() - SIZE / 2 }],
  }));

  const latest = apps[0];
  if (!latest || keyboard || HIDDEN_ROUTES.has(pathname)) return null;

  return (
    // 位移放在外层、手势区在里面铺满（同 AI 浮动按钮）
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={[styles.ball, { backgroundColor: colors.surface, borderColor: colors.separator, boxShadow: `0 4px 12px ${colors.text}33` }, animated]}
    >
      <GestureDetector gesture={gesture}>
        <View style={styles.touch} accessibilityRole="button" accessibilityLabel={`${t('浮窗')} ${latest.info.title}`}>
          <AppIcon win={latest} size={ICON} fallback={colors.text2} />
        </View>
      </GestureDetector>
      {apps.length > 1 && (
        <View style={[styles.badge, { backgroundColor: colors.badge, borderColor: colors.surface }]} pointerEvents="none">
          <Text style={styles.badgeText}>{apps.length}</Text>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ball: { position: 'absolute', left: 0, top: 0, width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: StyleSheet.hairlineWidth },
  touch: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600', lineHeight: 13 },
});
