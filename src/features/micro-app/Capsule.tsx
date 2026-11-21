import { AppWindow, PanelBottom, PictureInPicture2, Power, RotateCw } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { t } from '../../ui/i18n';
import { pressed, type Colors } from '../../ui/tokens';
import {
  closeMicroApp,
  floatMicroApp,
  getMicroAppWindow,
  reloadMicroApp,
  requestCloseMicroApp,
  sendMicroAppMenu,
  switchMicroAppPresentation,
} from './registry';

export const CAPSULE_TEXTS = ['更多', '关闭', '整页打开', '半屏面板打开', '浮窗', '重新加载', '关闭应用'] as const;

/** 和网页 SDK getCapsuleRect 报的尺寸一致（网页 microapp/host.ts 的 CAPSULE） */
export const CAPSULE_SIZE = { width: 85, height: 30, offset: 8 };
const ICON_SIZE = 20;

function showMenu(name: string) {
  const win = getMicroAppWindow(name);
  if (!win) return;
  const own: MenuItem[] = win.menus.map((menu) => ({
    key: `menu:${menu.value}`,
    label: menu.label,
    onPress: () => sendMicroAppMenu(name, menu.value),
  }));
  const groups: MenuItem[][] = [
    own,
    [
      { key: 'page', label: t('整页打开'), icon: AppWindow, checked: win.presentation === 'page', onPress: () => switchMicroAppPresentation(name, 'page') },
      { key: 'sheet', label: t('半屏面板打开'), icon: PanelBottom, checked: win.presentation === 'sheet', onPress: () => switchMicroAppPresentation(name, 'sheet') },
    ],
    [
      { key: 'float', label: t('浮窗'), icon: PictureInPicture2, onPress: () => floatMicroApp(name) },
      { key: 'reload', label: t('重新加载'), icon: RotateCw, onPress: () => reloadMicroApp(name) },
    ],
    [{ key: 'close', label: t('关闭应用'), icon: Power, danger: true, onPress: () => closeMicroApp(name) }],
  ];
  showActionSheet({ title: win.info.title, groups: groups.filter((group) => group.length > 0) });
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
 * 「···」应用菜单、打开方式、浮窗、重新加载、关闭应用；「×」先问应用再关
 */
export function Capsule({ name, colors, style }: { name: string; colors: Colors; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.capsule, { backgroundColor: `${colors.capsule}99` }, style]}>
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, left: 8 }} accessibilityLabel={t('更多')} onPress={() => showMenu(name)}>
        {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><MoreIcon color={colors.text} /></View>}
      </Pressable>
      <View style={[styles.divider, { backgroundColor: colors.separator }]} />
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, right: 8 }} accessibilityLabel={t('关闭')} onPress={() => requestCloseMicroApp(name)}>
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
