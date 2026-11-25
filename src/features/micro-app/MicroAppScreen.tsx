import { Stack, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useEffectEvent } from 'react';
import { ActivityIndicator, BackHandler, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { SharedWebViewHost as Host } from '../../../modules/shared-webview';
import { useAppTheme } from '../../bridge/messages/theme';
import { KeyboardInset } from '../../native';
import { useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { spacing, useColors, type Colors } from '../../ui/tokens';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { Capsule, CAPSULE_TEXTS } from './Capsule';
import {
  appHostId,
  attachMicroAppPage,
  CAPSULE_LAYOUT,
  CAPSULE_SIZE,
  getMicroAppWindow,
  nativeBackMicroApp,
  overlayHostId,
  setMicroAppSafeArea,
  type MicroAppWindow,
} from './registry';
import { useMicroApps } from './useMicroApps';

/** 外部应用宿主层只有轻提示时占顶部的高度 */
const TOAST_HEIGHT = 120;
/** iOS 自己接的左边缘：宽度、右滑多远开始跟手 */
const EDGE_WIDTH = 20;
const EDGE_START = 10;
/**
 * 拉够（同网页 MicroAppRoute、Android 返回手势），松手时拉够着才算一次返回：
 * 右滑超过 BACK_TRIGGER 且以水平为主时拉够；拉够后从最远处往回滑 BACK_TOGGLE（或改成竖着滑）取消，
 * 取消后从最近处再往右 BACK_TOGGLE 重新拉够
 */
const BACK_TRIGGER = 16;
const BACK_TOGGLE = 32;
/**
 * 返回指示器（同 Android 返回手势）：从左边鼓出来的高度、跟手鼓多宽（右滑距离的一半）；
 * 鼓满后再拉像橡皮筋：最多再宽 INDICATOR_STRETCH，再拉 INDICATOR_SOFT 时宽出一半；
 * 箭头的透明度和大小跟鼓包鼓出的比例走；松手后收回（INDICATOR_OUT）
 */
const INDICATOR_HEIGHT = 160;
const INDICATOR_WIDTH = 40;
const INDICATOR_STRETCH = 16;
const INDICATOR_SOFT = 100;
const INDICATOR_OUT = { duration: 200, easing: Easing.out(Easing.cubic) };

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** 胶囊移动的过渡（同网页 MicroAppSurface）：220ms 减速 */
const CAPSULE_TIMING = { duration: 220, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };

/**
 * 沉浸式应用叠在右上角的胶囊：位置来自 registry（配置的，网页起来后按网页算的），再限制在屏幕里（上不进状态栏、下不出底部安全区）
 * 第一次直接放到位，之后移动有过渡；系统开了减少动态效果时直接到位
 */
function ImmersiveCapsule({ win, colors, top }: { win: MicroAppWindow; colors: Colors; top: number }) {
  const { width, height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const y = top + Math.max(0, Math.min(win.capsule.top, height - top - bottom - CAPSULE_SIZE.height));
  const x = Math.max(0, Math.min(win.capsule.right, width - CAPSULE_SIZE.width));
  const animTop = useSharedValue(y);
  const animRight = useSharedValue(x);
  useEffect(() => {
    animTop.value = reduceMotion ? y : withTiming(y, CAPSULE_TIMING);
    animRight.value = reduceMotion ? x : withTiming(x, CAPSULE_TIMING);
  }, [animTop, animRight, x, y, reduceMotion]);
  const style = useAnimatedStyle(() => ({ top: animTop.value, right: animRight.value }));
  return (
    <Animated.View style={[styles.immersiveCapsule, style]}>
      <Capsule name={win.name} colors={colors} />
    </Animated.View>
  );
}

/** 应用的 WebView（外部应用另叠宿主层）；沉浸式应用没有导航栏，胶囊叠在右上角（top：整页时让出状态栏） */
function AppContent({ win, colors, background, top = 0 }: { win: MicroAppWindow; colors: Colors; background: string; top?: number }) {
  if (!Host) return null;
  const overlay = win.overlay === 'full'
    ? StyleSheet.absoluteFill
    : [styles.overlay, { height: win.overlay === 'toast' ? TOAST_HEIGHT : 0 }];
  return (
    <View style={styles.fill}>
      <Host hostId={appHostId(win.name)} style={styles.fill} />
      {win.info.external && win.info.sdk && (
        <Host hostId={overlayHostId(win.name)} style={overlay} pointerEvents={win.overlay === 'hidden' ? 'none' : 'auto'} />
      )}
      {/* 加载圈盖住应用 WebView（网页启动、应用页面加载都在这一个圈里），胶囊在上面照常可点 */}
      {win.loading && (
        <View style={[styles.loading, { backgroundColor: background }]} pointerEvents="none">
          <ActivityIndicator color={colors.text3} />
        </View>
      )}
      {win.info.immersive && <ImmersiveCapsule win={win} colors={colors} top={top} />}
    </View>
  );
}

/** 应用页登记到 registry：WebView 挂上来，卸载时转到后台或关闭 */
function useAttach(name: string, dismiss: () => void) {
  const onDismiss = useEffectEvent(dismiss);
  useEffect(() => attachMicroAppPage(name, () => onDismiss()), [name]);
}

function useBackground(win: MicroAppWindow | undefined, colors: Colors) {
  const { themeName } = useAppTheme();
  return win?.info.background[themeName === 'dark' ? 'dark' : 'light'] || colors.canvas;
}

/**
 * 整页打开的应用（/micro-app）：导航栏返回、居中标题、右侧胶囊，下面是应用的 WebView
 * 沉浸式应用没有导航栏，WebView 铺满屏幕（含状态栏、底部安全区），安全区交给应用自己让（同网页移动端）
 * 返回（导航栏返回、Android 返回键、iOS 左边缘侧滑）都交 registry：默认离开转到后台，网页接管时发给网页
 * iOS 系统侧滑退出没法撤回，网页接管时关掉，改由左边缘的手势触发（应用要的话画返回指示器）
 */
export function MicroAppPage({ name }: { name: string }) {
  useTranslations(CAPSULE_TEXTS);
  useMicroApps();
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const win = getMicroAppWindow(name);
  const background = useBackground(win, colors);
  useAttach(name, () => navigation.goBack());
  const immersive = !!win?.info.immersive;

  // 内容铺到屏幕底边，网页按安全区让位：沉浸式上下都让，非沉浸式顶部在导航栏下只让底部；离开时清掉
  useEffect(() => {
    setMicroAppSafeArea(name, immersive ? insets : { ...insets, top: 0 });
    return () => setMicroAppSafeArea(name, null);
  }, [name, immersive, insets]);

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      nativeBackMicroApp(name);
      return true;
    });
    return () => sub.remove();
  }, [name]));

  if (!win) return null;
  const systemSwipe = !win.nativeBack;
  return (
    <View style={[styles.fill, { backgroundColor: background }]}>
      {/* 底部不垫安全区：内容铺到屏幕底边，应用按 safe_area 自己留白 */}
      {/* 只留边缘侧滑：全屏侧滑会和应用里的横向滑动抢手势 */}
      <Stack.Screen options={{ gestureEnabled: systemSwipe, fullScreenGestureEnabled: false }} />
      {!immersive && <PageHeader title={win.info.title} height={CAPSULE_LAYOUT.titleBar} divider={false} background={background} colors={colors} right={<Capsule name={name} colors={colors} style={styles.headerCapsule} />} onBack={() => nativeBackMicroApp(name)} />}
      <KeyboardInset style={styles.fill}>
        <AppContent win={win} colors={colors} background={background} top={immersive ? insets.top : 0} />
        {/* 在导航栏下面，不挡返回键 */}
        {Platform.OS === 'ios' && !systemSwipe && <EdgeSwipe name={name} indicator={win.indicator} colors={colors} top={immersive ? insets.top : 0} bottom={insets.bottom} />}
      </KeyboardInset>
    </View>
  );
}

/**
 * iOS 左边缘右滑：系统侧滑关掉时接住，松手时拉够着才触发一次返回（滑回去、被系统取消的不触发，竖着滑的放过）
 * indicator 时画返回指示器：按下时定在手指高度（限制在可见区域里，上不进 top、下不进 bottom，避开输入法），之后不跟手；
 * 越拉越宽，拉够时箭头变实，鼓满后再拉像橡皮筋只宽一点点
 */
function EdgeSwipe({ name, indicator, colors, top, bottom }: { name: string; indicator: boolean; colors: Colors; top: number; bottom: number }) {
  const fire = useCallback(() => nativeBackMicroApp(name), [name]);
  /** 左边缘的高度（KeyboardInset 里，弹出输入法时变矮） */
  const area = useSharedValue(0);
  // iOS 识别出手势时会把 translationX 清零，右滑距离要自己从按下的位置算
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const dx = useSharedValue(0);
  const y = useSharedValue(0);
  /** 拉够了；拉够过；拉够后的最远 / 取消后的最近（来回切换的基准） */
  const armed = useSharedValue(false);
  const everArmed = useSharedValue(false);
  const anchor = useSharedValue(0);
  const pan = usePanGesture({
    activeOffsetX: EDGE_START,
    failOffsetY: [-BACK_TOGGLE, BACK_TOGGLE],
    onBegin: (event) => {
      'worklet';
      const half = INDICATOR_HEIGHT / 2;
      startX.set(event.absoluteX);
      startY.set(event.absoluteY);
      y.set(Math.max(top + half, Math.min(event.y, area.get() - bottom - half)));
      dx.set(0);
      armed.set(false);
      everArmed.set(false);
    },
    onUpdate: (event) => {
      'worklet';
      const x = Math.max(0, event.absoluteX - startX.get());
      const horizontal = x * 2 >= Math.abs(event.absoluteY - startY.get());
      dx.set(x);
      if (armed.get()) {
        anchor.set(Math.max(anchor.get(), x));
        if (horizontal && anchor.get() - x < BACK_TOGGLE) return;
        armed.set(false);
        anchor.set(x);
      } else {
        anchor.set(everArmed.get() ? Math.min(anchor.get(), x) : x);
        if (!horizontal || x <= BACK_TRIGGER || (everArmed.get() && x - anchor.get() < BACK_TOGGLE)) return;
        armed.set(true);
        everArmed.set(true);
        anchor.set(x);
      }
    },
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled && armed.get()) runOnJS(fire)();
    },
    onFinalize: () => {
      'worklet';
      dx.set(withTiming(0, INDICATOR_OUT));
      armed.set(false);
    },
  });
  return (
    <>
      <GestureDetector gesture={pan}>
        <View style={styles.edge} onLayout={(event) => area.set(event.nativeEvent.layout.height)} />
      </GestureDetector>
      {indicator && <BackIndicator dx={dx} y={y} colors={colors} />}
    </>
  );
}

/** 返回指示器的宽度：跟手鼓到 INDICATOR_WIDTH，之后越拉越慢，不超过 INDICATOR_WIDTH + INDICATOR_STRETCH */
function indicatorWidth(dx: number): number {
  'worklet';
  const over = Math.max(0, dx - INDICATOR_WIDTH * 2);
  return Math.min(INDICATOR_WIDTH, dx * 0.5) + (INDICATOR_STRETCH * over) / (over + INDICATOR_SOFT);
}

interface IndicatorProps {
  dx: SharedValue<number>;
  y: SharedValue<number>;
  colors: Colors;
}

/** 返回指示器：深色鼓包 + 箭头，箭头随鼓包鼓出渐显、变大 */
function BackIndicator({ dx, y, colors }: IndicatorProps) {
  const H = INDICATOR_HEIGHT;
  const box = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() - H / 2 }] }));
  const bulge = useAnimatedProps(() => {
    const w = indicatorWidth(dx.get());
    return { d: `M0,0 C0,${H * 0.3} ${w},${H * 0.3} ${w},${H / 2} C${w},${H * 0.7} 0,${H * 0.7} 0,${H} Z` };
  });
  const arrow = useAnimatedProps(() => {
    const w = indicatorWidth(dx.get());
    const ratio = Math.min(1, w / INDICATOR_WIDTH);
    const size = 3 + 3 * ratio;
    const cx = w * 0.45;
    return {
      d: `M${cx + size / 2},${H / 2 - size} L${cx - size / 2},${H / 2} L${cx + size / 2},${H / 2 + size}`,
      strokeOpacity: ratio,
    };
  });
  return (
    <Animated.View style={[styles.indicator, box]} pointerEvents="none">
      <Svg width={INDICATOR_WIDTH + INDICATOR_STRETCH} height={H}>
        <AnimatedPath animatedProps={bulge} fill={colors.text} fillOpacity={0.85} />
        <AnimatedPath animatedProps={arrow} stroke={colors.canvas} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  immersiveCapsule: { position: 'absolute' },
  // 导航栏自带左右内边距 spacing.xs，补足到胶囊离右 12
  headerCapsule: { marginRight: CAPSULE_LAYOUT.right - spacing.xs },
  edge: { position: 'absolute', top: 0, bottom: 0, left: 0, width: EDGE_WIDTH },
  indicator: { position: 'absolute', top: 0, left: 0, width: INDICATOR_WIDTH + INDICATOR_STRETCH, height: INDICATOR_HEIGHT },
});
