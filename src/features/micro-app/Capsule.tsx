import { AppWindow, Ellipsis, PanelBottom, PictureInPicture2, Power, RotateCw, X } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { Icon } from '../../ui/Icon';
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

/**
 * 应用页右上角的胶囊（同网页的胶囊）：「···」应用菜单、打开方式、浮窗、重新加载、关闭应用；「×」先问应用再关
 * floating：叠在沉浸式应用内容上，底色半透明
 */
export function Capsule({ name, colors, floating = false, style }: { name: string; colors: Colors; floating?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      style={[
        styles.capsule,
        { borderColor: colors.separator, backgroundColor: floating ? `${colors.surface}CC` : colors.surface },
        style,
      ]}
    >
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, left: 8 }} accessibilityLabel={t('更多')} onPress={() => showMenu(name)}>
        {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={Ellipsis} size={18} color={colors.text} /></View>}
      </Pressable>
      <View style={[styles.divider, { backgroundColor: colors.separator }]} />
      <Pressable style={styles.half} hitSlop={{ top: 8, bottom: 8, right: 8 }} accessibilityLabel={t('关闭')} onPress={() => requestCloseMicroApp(name)}>
        {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={X} size={18} color={colors.text} /></View>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  capsule: {
    width: CAPSULE_SIZE.width,
    height: CAPSULE_SIZE.height,
    borderRadius: CAPSULE_SIZE.height / 2,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
  },
  half: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' },
  divider: { width: StyleSheet.hairlineWidth, height: 16 },
});
