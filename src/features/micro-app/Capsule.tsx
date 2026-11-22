import * as Clipboard from 'expo-clipboard';
import { ExternalLink, House, Link, Power, RotateCw, Zap } from 'lucide-react-native';
import { Linking, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { t } from '../../ui/i18n';
import { pressed, type Colors } from '../../ui/tokens';
import { AppStrip, loadStripApps } from './AppStrip';
import {
  getMicroAppWindow,
  leaveMicroApp,
  microAppPageUrl,
  reloadMicroApp,
  reloadMicroAppPage,
  requestCloseMicroApp,
  sendMicroAppMenu,
} from './registry';

// 后台满了的提示在 registry 里、「最近应用」在 AppStrip 里，顺带取译文
export const CAPSULE_TEXTS = [
  '更多', '关闭', '最近应用', '回首页', '重新加载', '浏览器打开', '复制链接', '复制成功', '关闭应用', '已打开的应用已满，请先关闭不用的应用',
] as const;

/** 和网页 SDK getCapsuleRect 报的一致（网页 microapp/host.ts 的 CAPSULE_SIZE、capsuleLayout 移动端）：标题栏 44，胶囊离上 7、右 12，沉浸式同位置 */
export const CAPSULE_SIZE = { width: 85, height: 30 };
export const CAPSULE_LAYOUT = { titleBar: 44, top: 7, right: 12 };
const ICON_SIZE = 20;

/** 应用条要等网页回列表，等的时候再点不重复打开 */
let opening = false;

async function showMenu(name: string) {
  if (opening || !getMicroAppWindow(name)) return;
  opening = true;
  const apps = await loadStripApps(name).finally(() => {
    opening = false;
  });
  const win = getMicroAppWindow(name);
  if (!win) return;
  const { external } = win.info;
  const items: MenuItem[] = [
    ...(external ? [] : [{ key: 'home', label: t('回首页'), icon: House, onPress: () => reloadMicroApp(name) }]),
    { key: 'reload', label: t('重新加载'), icon: RotateCw, onPress: () => reloadMicroAppPage(name) },
    ...win.menus.map((menu) => ({ key: `menu:${menu.value}`, label: menu.label, icon: Zap, onPress: () => sendMicroAppMenu(name, menu.value) })),
    ...(external
      ? [
          { key: 'browser', label: t('浏览器打开'), icon: ExternalLink, onPress: () => void Linking.openURL(microAppPageUrl(name)).catch(() => {}) },
          { key: 'copy', label: t('复制链接'), icon: Link, onPress: () => void copyLink(microAppPageUrl(name)) },
        ]
      : []),
    { key: 'close', label: t('关闭应用'), icon: Power, danger: true, onPress: () => requestCloseMicroApp(name) },
  ];
  showActionSheet({
    groups: [items],
    grid: true,
    gridTitle: win.info.title,
    header: apps.length > 0 ? (select, colors) => <AppStrip apps={apps} colors={colors} select={select} /> : undefined,
  });
}

async function copyLink(url: string) {
  await Clipboard.setStringAsync(url);
  showToast({ message: t('复制成功'), type: 'success' });
}

/** 「···」：两边小点、中间大点（同网页胶囊的图标） */
function MoreIcon({ color }: { color: string }) {
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 18 18">
      <Circle cx={2} cy={9} r={2} fill={color} />
      <Circle cx={9} cy={9} r={3} fill={color} />
      <Circle cx={16} cy={9} r={2} fill={color} />
    </Svg>
  );
}

/** 「关闭」：圆圈里一个实心点（同网页胶囊的图标） */
function CloseIcon({ color }: { color: string }) {
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 18 18">
      <Circle cx={9} cy={9} r={7} stroke={color} strokeWidth={1.5} fill="none" />
      <Circle cx={9} cy={9} r={3} fill={color} />
    </Svg>
  );
}

/**
 * 应用页右上角的胶囊，样子同网页的胶囊（microapp/MicroAppSurface.vue）：
 * 「···」面板（同网页窄屏胶囊）：顶部应用条（切到别的应用，见 AppStrip），下面宫格（上方小标题为应用名称）：回首页（普通应用）、重新加载当前页、
 * 应用菜单、浏览器打开 / 复制链接（外部应用，当前所在的页）、关闭应用（先问应用）；「×」离开转到后台并让网页休眠，不问应用
 */
export function Capsule({ name, colors, style }: { name: string; colors: Colors; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.capsule, { backgroundColor: `${colors.capsule}99` }, style]}>
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, left: 8 }} accessibilityLabel={t('更多')} onPress={() => void showMenu(name)}>
        {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><MoreIcon color={colors.text} /></View>}
      </Pressable>
      <View style={[styles.divider, { backgroundColor: colors.separator }]} />
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, right: 8 }} accessibilityLabel={t('关闭')} onPress={() => void leaveMicroApp(name, true)}>
        {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><CloseIcon color={colors.text} /></View>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  capsule: {
    width: CAPSULE_SIZE.width,
    height: CAPSULE_SIZE.height,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  half: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' },
  divider: { width: 1, height: 16 },
});
