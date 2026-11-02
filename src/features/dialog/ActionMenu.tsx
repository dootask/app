import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { Check, Plus } from 'lucide-react-native';
import { Fragment, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../ui/Icon';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { EMOJIS } from './parts';

export interface MenuItem {
  key: string;
  label: string;
  /** 右侧图标；选择类菜单不用图标，当前项右侧打勾 */
  icon?: LucideIcon;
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
  /** 分组的菜单项，组间加粗分隔 */
  groups: MenuItem[][];
  /** 长按消息时浮起的消息，按 anchor 的位置重画；有它时背景压暗，消息被推到能放下菜单的位置 */
  preview?: ReactNode;
  /** 浮起的消息上方的表情条；mine 为自己已回应的（高亮，再点即取消） */
  reactions?: { emojis: string[]; mine: string[]; onPick: (symbol: string) => void };
}

const MENU_WIDTH = 220;
const ITEM_HEIGHT = 44;
const GROUP_GAP = spacing.sm;
const EMOJI_CELL = 40;
const BAR_PAD = spacing.xs;
const BAR_HEIGHT = EMOJI_CELL + BAR_PAD * 2;
const GRID_COLUMNS = 7;
const GAP = spacing.sm;
const MARGIN = spacing.sm;
/** 消息太高时菜单最少给它留出的可见高度 */
const MIN_PREVIEW = 64;
const SPRING = { damping: 26, stiffness: 260 };

/**
 * 紧凑菜单浮层：长按消息（表情条 + 浮起的消息 + 压暗背景 + 菜单）、长按发送按钮（只有菜单）共用
 * 点空白处或系统返回键关闭；选中一项先关闭再执行
 */
export function ActionMenu({ request, colors, onClose }: { request: MenuRequest; colors: Colors; onClose: () => void }) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // 键盘盖在页面之上：菜单只能放在键盘以上
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const [rootY, setRootY] = useState<number | null>(null);
  /** 表情条点了「更多」：菜单换成全部表情 */
  const [allEmojis, setAllEmojis] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const lift = useSharedValue(1);
  useEffect(() => {
    if (request.preview) lift.value = withSpring(1.02, SPRING);
  }, [lift, request.preview]);
  const previewStyle = useAnimatedStyle(() => ({ transform: [{ scale: lift.value }] }));

  const { anchor, groups, reactions } = request;
  const top = anchor.y - (rootY ?? 0);
  const minTop = insets.top + MARGIN;
  const maxBottom = screenHeight - Math.max(insets.bottom, keyboardHeight) - MARGIN;
  const above = reactions ? BAR_HEIGHT + GAP : 0;

  const gridWidth = Math.min(GRID_COLUMNS * EMOJI_CELL + BAR_PAD * 2, screenWidth - MARGIN * 2);
  const itemCount = groups.reduce((sum, group) => sum + group.length, 0);
  const contentHeight = allEmojis
    ? Math.ceil(EMOJIS.length / GRID_COLUMNS) * EMOJI_CELL + BAR_PAD * 2
    : itemCount * ITEM_HEIGHT + (groups.length - 1) * GROUP_GAP;
  // 太长时菜单内滚动，至少给消息留出一截
  const menuHeight = Math.min(contentHeight, maxBottom - minTop - above - GAP - MIN_PREVIEW);

  let shift = 0;
  let menuTop: number;
  if (request.preview) {
    // 菜单放在消息下方、表情条放在上方，放不下时推动消息；消息比屏幕还高时让菜单盖住它的下半截
    const lowest = maxBottom - menuHeight - GAP - anchor.height;
    const previewTop = Math.max(minTop + above, Math.min(top, lowest));
    shift = previewTop - top;
    menuTop = Math.min(previewTop + anchor.height + GAP, maxBottom - menuHeight);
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

  const select = (item: MenuItem) => {
    onClose();
    item.onPress();
  };
  const pick = (symbol: string) => {
    onClose();
    reactions?.onPick(symbol);
  };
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

  const barWidth = Math.min((reactions ? reactions.emojis.length + 1 : 0) * EMOJI_CELL + BAR_PAD * 2, screenWidth - MARGIN * 2);
  const card = { backgroundColor: colors.surface };

  return (
    <Animated.View
      ref={rootRef}
      style={StyleSheet.absoluteFill}
      entering={FadeIn.duration(150)}
      exiting={FadeOut.duration(120)}
      onLayout={() => rootRef.current?.measureInWindow((_x, y) => setRootY(y))}
    >
      <Pressable style={[StyleSheet.absoluteFill, request.preview ? { backgroundColor: colors.overlay } : null]} onPress={onClose} />
      {rootY !== null && (
        <>
          {request.preview && (
            <Animated.View pointerEvents="none" style={[styles.preview, { top: top + shift, transformOrigin: request.align }, previewStyle]}>
              {request.preview}
            </Animated.View>
          )}
          {reactions && (
            <View style={[styles.bar, card, side(barWidth), { top: top + shift - GAP - BAR_HEIGHT, width: barWidth }]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.barContent}>
                {reactions.emojis.map(emojiCell)}
              </ScrollView>
              <Pressable onPress={showAll} hitSlop={4} style={({ pressed: down }) => [styles.emojiCell, down && { opacity: pressed.iconOpacity }]}>
                <View style={[styles.emojiHit, { backgroundColor: colors.fill }]}>
                  <Icon icon={Plus} color={colors.text2} size={20} />
                </View>
              </Pressable>
            </View>
          )}
          {allEmojis ? (
            <ScrollView
              style={[styles.menu, card, side(gridWidth), { top: menuTop, width: gridWidth, height: menuHeight }]}
              contentContainerStyle={styles.grid}
            >
              {EMOJIS.map(emojiCell)}
            </ScrollView>
          ) : (
            <ScrollView
              style={[styles.menu, card, side(MENU_WIDTH), { top: menuTop, width: MENU_WIDTH, height: menuHeight }]}
              scrollEnabled={menuHeight < contentHeight}
              showsVerticalScrollIndicator={false}
            >
              {groups.map((group, groupIndex) => (
                <Fragment key={group[0]?.key ?? groupIndex}>
                  {groupIndex > 0 && <View style={{ height: GROUP_GAP, backgroundColor: colors.bg }} />}
                  {group.map((item, index) => (
                    <Pressable
                      key={item.key}
                      onPress={() => select(item)}
                      style={({ pressed: down }) => [
                        styles.item,
                        down && { backgroundColor: colors.fillPressed },
                        index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
                      ]}
                    >
                      {!!item.dot && <View style={[styles.dot, { backgroundColor: item.dot }]} />}
                      <Text style={[typography.callout, { flex: 1, color: item.danger ? colors.danger : colors.text }]} numberOfLines={1}>
                        {item.label}
                      </Text>
                      {item.checked && <Icon icon={Check} color={colors.primaryText} size={20} />}
                      {!!item.icon && <Icon icon={item.icon} color={item.danger ? colors.danger : colors.text2} size={20} />}
                    </Pressable>
                  ))}
                </Fragment>
              ))}
            </ScrollView>
          )}
        </>
      )}
    </Animated.View>
  );
}

const shadow = {
  shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 8,
} as const;

const styles = StyleSheet.create({
  preview: { position: 'absolute', left: 0, right: 0 },
  menu: { position: 'absolute', borderRadius: radius.card, ...shadow },
  dot: { width: 8, height: 8, borderRadius: 4 },
  item: { height: ITEM_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  bar: { position: 'absolute', height: BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: BAR_PAD, borderRadius: radius.pill, ...shadow },
  barContent: { alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: BAR_PAD },
  emojiCell: { width: EMOJI_CELL, height: EMOJI_CELL, alignItems: 'center', justifyContent: 'center' },
  emojiHit: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 24 },
});
