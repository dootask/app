import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ChevronLeft } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, size, spacing, typography, type Colors } from '../../ui/tokens';
import type { TaskColor, WebTask } from './useTaskSession';

export const HEADER_TEXTS = ['任务详情', '复制成功'] as const;

/** 面包屑那一行占的高度：卡片从它下面开始，向上滚动时先盖住它 */
export const CRUMB_SPACE = 38;
/** 卡片顶部圆角 */
export const SHEET_RADIUS = 24;

export interface HeroPalette {
  start: string;
  end: string;
  /** 色块上的文字、图标颜色 */
  fg: string;
}

function toRgb(hex: string): number[] {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) || 0);
}

/** 按比例加深 */
function shade(hex: string, amount: number): string {
  return `#${toRgb(hex).map((v) => Math.round(v * (1 - amount)).toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 页首色块的配色：没设颜色时用页面底色、正文色（不上色，和网页「默认 = 无色」一致）；
 * 有颜色时跟随任务颜色，深色主题整体压暗；浅色底（如黄色）白字看不清，改用同色系深色字
 */
export function heroPalette(colorList: TaskColor[], color: string, dark: boolean, colors: Colors): HeroPalette {
  const primary = colorList.find((item) => item.value && item.value === color)?.swatch;
  if (!primary) return { start: colors.bg, end: colors.bg, fg: colors.text };
  if (dark) return { start: shade(primary, 0.55), end: shade(primary, 0.72), fg: '#FFFFFF' };
  return { start: primary, end: shade(primary, 0.22), fg: luminance(primary) > 0.5 ? shade(primary, 0.72) : '#FFFFFF' };
}

/** 色块下面多出的一截终点色：iOS 下拉回弹时露出来 */
const TAIL = 800;

/** 纵向渐变：到卡片顶部（height）过渡完，再往下一直是终点色，整块没有接缝 */
function gradient(palette: HeroPalette, height: number) {
  return `linear-gradient(180deg, ${palette.start} 0%, ${palette.end} ${(height / (height + TAIL)) * 100}%, ${palette.end} 100%)`;
}

/**
 * 页首色块（固定不动，垫在滚动内容下面）：标题栏 + 面包屑 + 卡片圆角下面那段，再往下延续终点色
 */
export function TaskHeaderBackground({ height, palette }: { height: number; palette: HeroPalette }) {
  return <View pointerEvents="none" style={[styles.background, { height: height + TAIL, backgroundImage: gradient(palette, height) }]} />;
}

/**
 * 固定标题栏：返回、居中标题（默认「任务详情」，任务名滚到它下面后换成任务名）、右侧操作。
 * 背景截取同一块渐变的顶部，与下面的色块无缝衔接
 */
export function TaskNav({ title, named, top, bgHeight, palette, right, onBack }: {
  title: string;
  /** 0 显示「任务详情」，1 显示任务名，中间为切换动画 */
  named: SharedValue<number>;
  /** 状态栏高度 */
  top: number;
  bgHeight: number;
  palette: HeroPalette;
  right?: ReactNode;
  onBack: () => void;
}) {
  const pageStyle = useAnimatedStyle(() => ({
    opacity: 1 - named.get(),
    transform: [{ translateY: interpolate(named.get(), [0, 1], [0, -8]) }],
  }));
  const nameStyle = useAnimatedStyle(() => ({
    opacity: named.get(),
    transform: [{ translateY: interpolate(named.get(), [0, 1], [8, 0]) }],
  }));
  const [rightWidth, setRightWidth] = useState(0);
  // 状态栏字色只在本页显示时跟随色块；进入下一页后卸掉，回到全局按主题的字色
  const focused = useIsFocused();
  // 两侧取同样宽，标题才居中
  const sideWidth = Math.max(size.touch, rightWidth);

  return (
    <View style={[styles.nav, { height: top + size.navBar }]}>
      {focused && <StatusBar style={luminance(palette.fg) > 0.5 ? 'light' : 'dark'} />}
      <View pointerEvents="none" style={[styles.navBg, { height: bgHeight + TAIL, backgroundImage: gradient(palette, bgHeight) }]} />
      <View style={[styles.bar, { marginTop: top }]}>
        <View style={[styles.side, { minWidth: sideWidth }]}>
          <Pressable style={styles.button} hitSlop={8} onPress={onBack}>
            {({ pressed: down }) => <View collapsable={false} style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={ChevronLeft} color={palette.fg} /></View>}
          </Pressable>
        </View>
        <View style={styles.titles}>
          <Animated.Text
            numberOfLines={1}
            style={[typography.title2, styles.title, { color: palette.fg }, pageStyle]}
          >
            {t('任务详情')}
          </Animated.Text>
          <Animated.Text
            numberOfLines={1}
            style={[typography.title2, styles.title, { color: palette.fg }, nameStyle]}
          >
            {title}
          </Animated.Text>
        </View>
        <View style={[styles.side, styles.right, { minWidth: sideWidth }]}>
          <View style={styles.rightContent} onLayout={(event) => setRightWidth(event.nativeEvent.layout.width)}>{right}</View>
        </View>
      </View>
    </View>
  );
}

/**
 * 面包屑：所属项目 / 列表 / 任务编号（长按复制编号），太长时左右滑动。放在滚动内容最上面，反向平移抵消向上的滚动，看起来固定不动，卡片滚上来时盖住它
 */
export function TaskCrumb({ task, palette, scrollY }: { task: WebTask; palette: HeroPalette; scrollY: SharedValue<number> }) {
  // 只抵消向上的滚动；iOS 下拉时跟着内容往下走，让出上面的刷新圈
  const followStyle = useAnimatedStyle(() => ({ transform: [{ translateY: Math.max(0, scrollY.get()) }] }));
  const copyId = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    Clipboard.setStringAsync(String(task.id)).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
  };
  const parts = [task.projectName, task.columnName].filter(Boolean);
  const dim = { color: palette.fg, opacity: 0.6 };

  return (
    <Animated.View style={[styles.crumbSpace, followStyle]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.crumbScroll}>
        <Pressable onLongPress={copyId} style={({ pressed: down }) => [styles.crumb, down && { opacity: pressed.iconOpacity }]}>
          <Text style={[typography.footnote, { color: palette.fg }]} numberOfLines={1}>
            {parts.map((part) => (
              <Text key={part}>
                {part}
                <Text style={dim}>{'  /  '}</Text>
              </Text>
            ))}
            <Text style={styles.id}>{`#${task.id}`}</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  background: { position: 'absolute', top: 0, left: 0, right: 0 },
  nav: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  navBg: { position: 'absolute', top: 0, left: 0, right: 0 },
  bar: { height: size.navBar, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
  side: { height: size.touch, flexDirection: 'row', alignItems: 'center' },
  right: { justifyContent: 'flex-end' },
  rightContent: { flexDirection: 'row', alignItems: 'center' },
  button: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  titles: { flex: 1, height: size.navBar, justifyContent: 'center' },
  title: { position: 'absolute', left: spacing.sm, right: spacing.sm, textAlign: 'center' },
  crumbSpace: { height: CRUMB_SPACE, paddingTop: spacing.xs },
  crumbScroll: { paddingHorizontal: spacing.page },
  crumb: { opacity: 0.9 },
  id: { fontVariant: ['tabular-nums'] },
});
