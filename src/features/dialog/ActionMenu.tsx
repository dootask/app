import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { Check, Plus } from 'lucide-react-native';
import { Fragment, useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { KeyboardEvents, OverKeyboardView } from 'react-native-keyboard-controller';
import Animated, { Easing, interpolate, runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '../../bridge/messages/theme';
import { Icon } from '../../ui/Icon';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { EMOJIS } from './parts';

export interface MenuItem {
  key: string;
  label: string;
  /** 右侧图标；选择类菜单不用图标，当前项右侧打勾 */
  icon?: LucideIcon;
  /** 图标颜色，默认次要文字色（danger 时为危险色） */
  iconColor?: string;
  checked?: boolean;
  /** 左侧色点（如工作流状态的颜色） */
  dot?: string;
  danger?: boolean;
  onPress: () => void;
}

/** 窗口坐标里的矩形 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MenuRequest {
  /** 菜单贴着它显示 */
  anchor: Rect;
  /** 菜单与 anchor 哪一侧对齐；center 为居中在 anchor 正下（上）方，此时不用 inset */
  align: 'left' | 'right' | 'center';
  /** 对齐一侧离屏幕边缘的距离 */
  inset: number;
  /** 分组的菜单项，组间一条分隔线 */
  groups: MenuItem[][];
  /** 长按消息时浮起的消息，按 anchor 的位置重画；有它时背景压暗，消息被推到能在下方放下菜单的位置（太高时上半截移出屏幕） */
  preview?: ReactNode;
  /** 浮起的消息上方的表情条；mine 为自己已回应的（高亮，再点即取消） */
  reactions?: { emojis: string[]; mine: string[]; onPick: (symbol: string) => void };
}

const MENU_WIDTH = 220;
const ITEM_HEIGHT = 40;
const DIVIDER = StyleSheet.hairlineWidth;
/** 每组上下的留白 */
const GROUP_PAD = spacing.xs;
const EMOJI_CELL = 40;
const BAR_PAD = spacing.xs;
const BAR_HEIGHT = EMOJI_CELL + BAR_PAD * 2;
const GRID_COLUMNS = 7;
const GAP = spacing.sm;
const MARGIN = spacing.sm;
/** 消息太高时菜单最少给它留出的可见高度 */
const MIN_PREVIEW = 64;
/** 打开：消息浮起移到新位置、菜单从消息一侧展开，同一条减速曲线，不过冲 */
const OPEN_TIMING = { duration: 300, easing: Easing.bezier(0.25, 1, 0.5, 1) };
/** 关闭：原路收回 */
const CLOSE_TIMING = { duration: 200, easing: Easing.bezier(0.4, 0, 0.2, 1) };
/** 浮起的消息放大到多少：以底边为准往上长，表情条要让出长出的这截 */
const PREVIEW_SCALE = 1.02;
/** 菜单与表情条展开前的缩放 */
const MENU_FROM = 0.4;

/**
 * 紧凑菜单浮层：长按消息（表情条 + 浮起的消息 + 压暗背景 + 菜单）、长按发送按钮（只有菜单）共用
 * 点空白处或系统返回键关闭；选中一项先关闭再执行
 */
const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);
/** 浮起消息时背景的模糊强度（随弹出进度从 0 到它） */
const BLUR_INTENSITY = 40;

/**
 * blurTarget：Android 上要模糊的内容（BlurTargetView，须与菜单同级而非祖先）；iOS 直接模糊下层，不用传
 */
export function ActionMenu({ request, colors, blurTarget, onClose }: {
  request: MenuRequest; colors: Colors; blurTarget?: RefObject<ComponentRef<typeof View> | null>; onClose: () => void;
}) {
  const { themeName } = useAppTheme();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const [rootY, setRootY] = useState<number | null>(null);
  /** 表情条点了「更多」：菜单换成全部表情 */
  const [allEmojis, setAllEmojis] = useState(false);

  // 0 → 1：消息从原位移到新位置并轻微放大，表情条与菜单跟着它从消息一侧展开；关闭时原路收回
  const progress = useSharedValue(0);
  const closing = useRef(false);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const finish = useCallback(() => {
    onClose();
    afterClose.current?.();
  }, [onClose]);
  /** 收回动画结束后关闭，再执行 after（选中的菜单项） */
  const close = useCallback((after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    afterClose.current = after;
    progress.set(withTiming(0, CLOSE_TIMING, (done) => {
      if (done) runOnJS(finish)();
    }));
  }, [progress, finish]);

  useEffect(() => {
    const subs = [
      BackHandler.addEventListener('hardwareBackPress', () => {
        close();
        return true;
      }),
      // 键盘弹着时 Android 返回键先被输入法拿去收键盘：菜单盖在键盘上面，跟着一起收
      KeyboardEvents.addListener('keyboardWillHide', () => close()),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, [close]);

  const { anchor, groups, reactions } = request;
  const top = anchor.y - (rootY ?? 0);
  const minTop = insets.top + MARGIN;
  const maxBottom = screenHeight - insets.bottom - MARGIN;
  const above = reactions ? BAR_HEIGHT + GAP : 0;

  const gridWidth = Math.min(GRID_COLUMNS * EMOJI_CELL + BAR_PAD * 2, screenWidth - MARGIN * 2);
  const itemCount = groups.reduce((sum, group) => sum + group.length, 0);
  const contentHeight = allEmojis
    ? Math.ceil(EMOJIS.length / GRID_COLUMNS) * EMOJI_CELL + BAR_PAD * 2
    : itemCount * ITEM_HEIGHT + groups.length * GROUP_PAD * 2 + (groups.length - 1) * DIVIDER;
  // 太长时菜单内滚动，至少给消息留出一截
  const menuHeight = Math.min(contentHeight, maxBottom - minTop - above - GAP - MIN_PREVIEW);

  let shift = 0;
  let menuTop: number;
  let barTop = 0;
  if (request.preview) {
    // 菜单放在消息下方，不盖住消息：放不下时把消息往上推，太高的消息上半截移出屏幕。
    // 表情条放在消息上方；消息顶到屏幕上沿时表情条压在消息上
    const grown = anchor.height * (PREVIEW_SCALE - 1);
    const highest = minTop + above + grown;
    const lowest = maxBottom - menuHeight - GAP - anchor.height;
    const previewTop = Math.min(top, lowest) < highest && highest <= lowest ? highest : Math.min(top, lowest);
    shift = previewTop - top;
    menuTop = previewTop + anchor.height + GAP;
    barTop = Math.max(minTop, previewTop - grown - GAP - BAR_HEIGHT);
  } else {
    // 不动锚点：下方放得下放下方，否则放上方
    menuTop = top + anchor.height + GAP + menuHeight <= maxBottom ? top + anchor.height + GAP : top - GAP - menuHeight;
  }
  const side = (width: number) => {
    if (request.align === 'center') {
      return { left: Math.max(MARGIN, Math.min(anchor.x + (anchor.width - width) / 2, screenWidth - width - MARGIN)) };
    }
    const offset = Math.min(request.inset, screenWidth - width - MARGIN);
    return request.align === 'left' ? { left: offset } : { right: offset };
  };

  const select = (item: MenuItem) => close(item.onPress);
  const pick = (symbol: string) => close(() => reactions?.onPick(symbol));
  const showAll = () => {
    Haptics.selectionAsync().catch(() => {});
    setAllEmojis(true);
  };

  const emojiCell = (symbol: string, index: number) => (
    <Pressable key={index} onPress={() => pick(symbol)} style={({ pressed: down }) => [styles.emojiCell, down && { opacity: pressed.iconOpacity }]}>
      <View style={[styles.emojiHit, reactions?.mine.includes(symbol) && { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.emoji} allowFontScaling={false}>{symbol}</Text>
      </View>
    </Pressable>
  );

  useEffect(() => {
    if (rootY !== null && !closing.current) progress.set(withTiming(1, OPEN_TIMING));
  }, [progress, rootY]);
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  // 模糊不能靠透明度渐变（iOS 的模糊视图半透明时不模糊），改强度
  const blurProps = useAnimatedProps(() => ({ intensity: progress.get() * BLUR_INTENSITY }));
  const previewStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * -shift }, { scale: 1 + progress.get() * (PREVIEW_SCALE - 1) }],
  }));
  // 跟着消息一起移动，从贴着消息的那一侧展开
  const popStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.5], [0, 1], 'clamp'),
    transform: [{ translateY: (1 - progress.get()) * -shift }, { scale: MENU_FROM + (1 - MENU_FROM) * progress.get() }],
  }));
  const horizontal = request.align;
  const menuOrigin = `${horizontal} ${menuTop >= top + anchor.height ? 'top' : 'bottom'}`;

  const barWidth = Math.min((reactions ? reactions.emojis.length + 1 : 0) * EMOJI_CELL + BAR_PAD * 2, screenWidth - MARGIN * 2);
  const card = { backgroundColor: colors.surface };
  // 浅色下与白色消息气泡、深色下与深色背景都容易混在一起：阴影之外再描一圈细边（画在里层，不占内容高度）
  const menuBorder = { borderColor: colors.separator };

  // 画在键盘之上且不收起键盘（像 Telegram）：整屏都可用，选完回复、编辑等可以接着打字
  return (
    <OverKeyboardView visible>
      <View
        ref={rootRef}
        style={StyleSheet.absoluteFill}
        onLayout={() => rootRef.current?.measureInWindow((_x, y) => setRootY(y))}
      >
        {request.preview && (
          <AnimatedBlurView
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            tint={themeName === 'dark' ? 'dark' : 'light'}
            blurTarget={blurTarget}
            blurMethod="dimezisBlurViewSdk31Plus"
            animatedProps={blurProps}
          />
        )}
        <Animated.View style={[StyleSheet.absoluteFill, request.preview ? { backgroundColor: colors.menuScrim } : null, scrimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => close()} />
        </Animated.View>
        {rootY !== null && (
          <>
            {request.preview && (
              <Animated.View pointerEvents="none" style={[styles.preview, { top: top + shift, transformOrigin: `${horizontal} bottom` }, previewStyle]}>
                {request.preview}
              </Animated.View>
            )}
            {reactions && (
              <Animated.View style={[styles.bar, card, side(barWidth), { top: barTop, width: barWidth, transformOrigin: `${horizontal} bottom` }, popStyle]}>
                <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.barContent}>
                  {reactions.emojis.map(emojiCell)}
                </ScrollView>
                <Pressable onPress={showAll} hitSlop={4} style={({ pressed: down }) => [styles.emojiCell, down && { opacity: pressed.iconOpacity }]}>
                  <View style={[styles.emojiHit, { backgroundColor: colors.fill }]}>
                    <Icon icon={Plus} color={colors.text2} size={20} />
                  </View>
                </Pressable>
              </Animated.View>
            )}
            {allEmojis ? (
              <View style={[styles.menu, card, side(gridWidth), { top: menuTop, width: gridWidth, height: menuHeight }]}>
                <ScrollView style={[styles.menuScroll, menuBorder]} keyboardShouldPersistTaps="always" contentContainerStyle={styles.grid}>
                  {EMOJIS.map(emojiCell)}
                </ScrollView>
              </View>
            ) : (
              // 阴影画在外层：滚动视图会裁掉超出自身的部分，阴影放在它上面 iOS 上看不到
              <Animated.View style={[styles.menu, card, side(MENU_WIDTH), { top: menuTop, width: MENU_WIDTH, height: menuHeight, transformOrigin: menuOrigin }, popStyle]}>
                <ScrollView style={[styles.menuScroll, menuBorder]} keyboardShouldPersistTaps="always" scrollEnabled={menuHeight < contentHeight} showsVerticalScrollIndicator={false}>
                  {groups.map((group, groupIndex) => (
                    <Fragment key={group[0]?.key ?? groupIndex}>
                      {groupIndex > 0 && <View style={{ height: DIVIDER, backgroundColor: colors.separator }} />}
                      <View style={styles.group}>
                        {group.map((item) => (
                          <Pressable
                            key={item.key}
                            onPress={() => select(item)}
                            style={({ pressed: down }) => [styles.item, down && { backgroundColor: colors.fillPressed }]}
                          >
                            {!!item.dot && <View style={[styles.dot, { backgroundColor: item.dot }]} />}
                            <Text style={[typography.callout, { flex: 1, color: item.danger ? colors.danger : colors.text }]} numberOfLines={1}>
                              {item.label}
                            </Text>
                            {item.checked && <Icon icon={Check} color={colors.primaryText} size={20} />}
                            {!!item.icon && <Icon icon={item.icon} color={item.danger ? colors.danger : item.iconColor ?? colors.text2} size={20} />}
                          </Pressable>
                        ))}
                      </View>
                    </Fragment>
                  ))}
                </ScrollView>
              </Animated.View>
            )}
          </>
        )}
      </View>
    </OverKeyboardView>
  );
}

const shadow = {
  shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 8,
} as const;

const styles = StyleSheet.create({
  preview: { position: 'absolute', left: 0, right: 0 },
  menu: { position: 'absolute', borderRadius: radius.card, ...shadow },
  menuScroll: { flex: 1, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  group: { paddingVertical: GROUP_PAD },
  item: { height: ITEM_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  bar: { position: 'absolute', height: BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: BAR_PAD, borderRadius: radius.pill, ...shadow },
  barContent: { alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: BAR_PAD },
  emojiCell: { width: EMOJI_CELL, height: EMOJI_CELL, alignItems: 'center', justifyContent: 'center' },
  emojiHit: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 24 },
});
