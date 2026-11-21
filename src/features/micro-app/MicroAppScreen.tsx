import { Stack, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeOut, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SharedWebViewHost as Host } from '../../../modules/shared-webview';
import { useAppTheme } from '../../bridge/messages/theme';
import { handleBackPress } from '../../bridge/navigation';
import { KeyboardInset } from '../../native';
import { BottomSheet, type SheetControl } from '../../ui/BottomSheet';
import { useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { useColors, type Colors } from '../../ui/tokens';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { Capsule, CAPSULE_SIZE, CAPSULE_TEXTS } from './Capsule';
import {
  appHostId,
  attachMicroAppPage,
  getMicroAppWindow,
  microAppBackPage,
  overlayHostId,
  requestCloseMicroApp,
  setMicroAppSafeArea,
  type MicroAppWindow,
} from './registry';
import { useMicroApps } from './useMicroApps';

/** 半屏面板的高度（占屏幕的比例，同网页移动端底部弹层） */
const SHEET_RATIO = 0.75;
/** 键盘弹起时半屏面板里应用区域的最小高度 */
const SHEET_MIN_HEIGHT = 160;
/** 外部应用宿主层只有轻提示时占顶部的高度 */
const TOAST_HEIGHT = 120;

/** 返回：普通应用先交网页的返回链（关弹窗等，到底由网页问过应用后回 close），外部应用宿主层铺满时交给它，否则先问应用 */
function back(name: string): boolean {
  if (handleBackPress(microAppBackPage(name))) return true;
  requestCloseMicroApp(name);
  return true;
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
        <Animated.View exiting={FadeOut.duration(150)} style={[styles.loading, { backgroundColor: background }]} pointerEvents="none">
          <ActivityIndicator color={colors.text3} />
        </Animated.View>
      )}
      {win.info.immersive && <Capsule name={win.name} colors={colors} style={[styles.immersiveCapsule, { top: top + CAPSULE_SIZE.offset }]} />}
    </View>
  );
}

/** 应用页登记到 registry：WebView 挂上来，卸载时按浮窗 / 换打开方式 / 关闭处理 */
function useAttach(name: string, dismiss: () => void) {
  const onDismiss = useEffectEvent(dismiss);
  useEffect(() => attachMicroAppPage(name, () => onDismiss()), [name]);
}

function useBackground(win: MicroAppWindow | undefined, colors: Colors) {
  const { themeName } = useAppTheme();
  return win?.info.background[themeName === 'dark' ? 'dark' : 'light'] || colors.surface;
}

/**
 * 整页打开的应用（/micro-app）：导航栏返回、居中标题、右侧胶囊，下面是应用的 WebView
 * 沉浸式应用没有导航栏，WebView 铺满屏幕（含状态栏、底部安全区），安全区交给应用自己让（同网页移动端）
 * 应用登记了关闭询问时 iOS 关掉侧滑，返回键先问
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

  useEffect(() => setMicroAppSafeArea(name, immersive ? insets : null), [name, immersive, insets]);

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => back(name));
    return () => sub.remove();
  }, [name]));

  if (!win) return null;
  return (
    <View style={[styles.fill, { backgroundColor: background, paddingBottom: immersive ? 0 : insets.bottom }]}>
      {/* 只留边缘侧滑：全屏侧滑会和应用里的横向滑动抢手势 */}
      <Stack.Screen options={{ gestureEnabled: !win.beforeClose, fullScreenGestureEnabled: false }} />
      {!immersive && <PageHeader title={win.info.title} colors={colors} right={<Capsule name={name} colors={colors} />} onBack={() => requestCloseMicroApp(name)} />}
      <KeyboardInset style={styles.fill}>
        <AppContent win={win} colors={colors} background={background} top={immersive ? insets.top : 0} />
      </KeyboardInset>
    </View>
  );
}

/** 把半屏面板的关闭方法交给 registry（浮窗、换打开方式、应用 close 时滑出） */
function SheetControlBridge({ control, onControl }: { control: SheetControl; onControl: (control: SheetControl) => void }) {
  useEffect(() => onControl(control), [control, onControl]);
  return null;
}

/**
 * 半屏面板打开的应用（/micro-app-sheet，透明页上的底部弹层，下面露出原来的页面）：标题、右侧胶囊，下拉、点遮罩、返回键先问应用
 */
export function MicroAppSheet({ name }: { name: string }) {
  useTranslations(CAPSULE_TEXTS);
  useMicroApps();
  const colors = useColors();
  const navigation = useNavigation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useReanimatedKeyboardAnimation();
  const win = getMicroAppWindow(name);
  const background = useBackground(win, colors);
  // 底部弹层给键盘垫了高度，应用区域同样变矮，面板总高不变（否则顶到上限后 WebView 盖住标题栏和胶囊）
  const sheetHeight = Math.round(height * SHEET_RATIO);
  const contentStyle = useAnimatedStyle(() => ({
    height: Math.max(SHEET_MIN_HEIGHT, sheetHeight - Math.max(0, -keyboard.height.get() - insets.bottom)),
  }));
  const control = useRef<SheetControl | null>(null);
  const onControl = useCallback((next: SheetControl) => {
    control.current = next;
  }, []);
  useAttach(name, () => control.current?.close());
  // 面板在状态栏下面，网页不用让安全区（从沉浸式整页切过来时要清掉）
  useEffect(() => setMicroAppSafeArea(name, null), [name]);

  // 底部弹层自己的返回键处理是常驻的（不看页面焦点），这里后登记、先响应：
  // 上面压着别的页（如应用里打开的任务）时退回那一页，在本页时先交网页
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) {
        navigation.goBack();
        return true;
      }
      return handleBackPress(microAppBackPage(name));
    });
    return () => sub.remove();
  }, [name, navigation]);

  const beforeClose = useCallback(() => {
    if (!getMicroAppWindow(name)?.beforeClose) return Promise.resolve();
    requestCloseMicroApp(name);
    // 应用同意后回 close，经 registry 滑出
    return Promise.reject(new Error('ask'));
  }, [name]);

  if (!win) return null;
  return (
    <BottomSheet
      title={win.info.immersive ? undefined : win.info.title}
      // 左上不要默认的「取消」：关闭在胶囊里
      left={false}
      right={<Capsule name={name} colors={colors} />}
      beforeClose={beforeClose}
      onClose={() => navigation.goBack()}
    >
      {(sheet) => (
        <Animated.View style={[styles.sheet, { backgroundColor: background }, contentStyle]}>
          <SheetControlBridge control={sheet} onControl={onControl} />
          <AppContent win={win} colors={colors} background={background} />
        </Animated.View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  immersiveCapsule: { position: 'absolute', right: CAPSULE_SIZE.offset },
  sheet: { overflow: 'hidden' },
});
