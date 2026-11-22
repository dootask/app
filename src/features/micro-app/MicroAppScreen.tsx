import { Stack, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useEffectEvent } from 'react';
import { ActivityIndicator, BackHandler, Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SharedWebViewHost as Host } from '../../../modules/shared-webview';
import { useAppTheme } from '../../bridge/messages/theme';
import { KeyboardInset } from '../../native';
import { useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { spacing, useColors, type Colors } from '../../ui/tokens';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { Capsule, CAPSULE_LAYOUT, CAPSULE_TEXTS } from './Capsule';
import {
  appHostId,
  attachMicroAppPage,
  backgroundFull,
  getMicroAppWindow,
  nativeBackMicroApp,
  overlayHostId,
  setMicroAppSafeArea,
  type MicroAppWindow,
} from './registry';
import { useMicroApps } from './useMicroApps';

/** 外部应用宿主层只有轻提示时占顶部的高度 */
const TOAST_HEIGHT = 120;
/** iOS 自己接的左边缘：宽度、右滑多远识别为侧滑（松手时仍超过它才算一次原生返回） */
const EDGE_WIDTH = 20;
const EDGE_DISTANCE = 30;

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
      {win.info.immersive && <Capsule name={win.name} colors={colors} style={[styles.immersiveCapsule, { top: top + CAPSULE_LAYOUT.top }]} />}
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
 * 原生返回（导航栏返回、Android 返回键、iOS 左边缘侧滑）都交 registry：默认离开转到后台，网页接管时发给网页
 * iOS 系统侧滑退出没法撤回，网页接管或后台满了（离开前要先挤掉最早的）时关掉，改由左边缘的手势触发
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
  const systemSwipe = !win.nativeBack && !backgroundFull();
  return (
    <View style={[styles.fill, { backgroundColor: background }]}>
      {/* 底部不垫安全区：内容铺到屏幕底边，应用按 safe_area 自己留白 */}
      {/* 只留边缘侧滑：全屏侧滑会和应用里的横向滑动抢手势 */}
      <Stack.Screen options={{ gestureEnabled: systemSwipe, fullScreenGestureEnabled: false }} />
      {!immersive && <PageHeader title={win.info.title} height={CAPSULE_LAYOUT.titleBar} divider={false} background={background} colors={colors} right={<Capsule name={name} colors={colors} style={styles.headerCapsule} />} onBack={() => nativeBackMicroApp(name)} />}
      <KeyboardInset style={styles.fill}>
        <AppContent win={win} colors={colors} background={background} top={immersive ? insets.top : 0} />
        {/* 在导航栏下面，不挡返回键 */}
        {Platform.OS === 'ios' && !systemSwipe && <EdgeSwipe name={name} />}
      </KeyboardInset>
    </View>
  );
}

/** iOS 左边缘右滑：系统侧滑关掉时接住，松手时触发一次原生返回；滑回去、被系统取消的不触发（竖着滑的放过） */
function EdgeSwipe({ name }: { name: string }) {
  const fire = useCallback(() => nativeBackMicroApp(name), [name]);
  // iOS 识别出手势时会把 translationX 清零，右滑距离要自己从按下的位置算
  const startX = useSharedValue(0);
  const pan = usePanGesture({
    activeOffsetX: EDGE_DISTANCE,
    failOffsetY: [-EDGE_DISTANCE, EDGE_DISTANCE],
    onBegin: (event) => {
      'worklet';
      startX.set(event.absoluteX);
    },
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled && event.absoluteX - startX.get() > EDGE_DISTANCE) runOnJS(fire)();
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.edge} />
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  immersiveCapsule: { position: 'absolute', right: CAPSULE_LAYOUT.right },
  // 导航栏自带左右内边距 spacing.xs，补足到胶囊离右 12
  headerCapsule: { marginRight: CAPSULE_LAYOUT.right - spacing.xs },
  edge: { position: 'absolute', top: 0, bottom: 0, left: 0, width: EDGE_WIDTH },
});
