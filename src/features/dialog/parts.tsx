import type { LucideIcon } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { AtSign, ChevronDown, ChevronLeft, Keyboard, Maximize2, Reply, Send, Smile } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, FadeIn, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatInput, useChat, type MessageRenderInfo, type ScrollToBottomInfo } from '../../../packages/chat-ui/src';
import { DialogAvatar, UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { TapPressable } from '../../ui/TapPressable';
import { pressed, radius, size, spacing, typography, type Colors } from '../../ui/tokens';
import { BubbleLongPress, type PressTarget } from './message/bubbleLongPress';
import type { WebDialog, WebDialogTag } from './message/types';

/** 原生视图实例（量位置用） */
export type ViewRef = ComponentRef<typeof View>;

/**
 * 会话页的界面部件（会话页与 chat-lab 共用）
 */

/** 部件用到的原文，页面挂载时一并取译文 */
export const PARTS_TEXTS = ['今天', '昨天', '明天', '(*)月(*)日', '(*)年(*)月(*)日', '输入消息...', '全屏编辑', '以下为新消息', '连接中...'] as const;

/** 断线超过这么久才显示「连接中」，短暂重连不闪 */
const CONNECTING_DELAY = 1500;

export type ChatStyles = ReturnType<typeof createChatStyles>;

/** 输入栏按钮的宽度：比触控尺寸窄，图标之间、图标与输入框的间距才匀称；点按范围用 hitSlop 补回 */
const COMPOSER_BUTTON_WIDTH = 36;
const COMPOSER_BUTTON_SLOP = { left: (size.touch - COMPOSER_BUTTON_WIDTH) / 2, right: (size.touch - COMPOSER_BUTTON_WIDTH) / 2 };

/** 换内容时新的缩放淡入、旧的在原位缩小淡出（输入栏按钮换图标、发送与 trailing 互换） */
const SWAP_IN = { duration: 180, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };
const SWAP_OUT = { duration: 120 };

interface SwapItem { key: string; node: ReactNode }

/**
 * 按 swapKey 交叉切换内容。不用 Reanimated 的进出场动画：它靠拦截挂载与卸载，
 * 输入栏在原生底部坞里、点表情时坞与键盘同时在动，换图标会卡在旧图标上；这里新旧两层都由 React 正常挂着，共享值驱动
 */
function Swap({ swapKey, children }: { swapKey: string; children: ReactNode }) {
  // 离场层显示切到那个 key 时的内容（离场只有一小会儿）
  const [state, setState] = useState({ current: { key: swapKey, node: children } as SwapItem, leaving: [] as SwapItem[], swapped: false });
  if (state.current.key !== swapKey) {
    const prev = state.current;
    setState({ current: { key: swapKey, node: children }, leaving: [...state.leaving.filter((item) => item.key !== prev.key && item.key !== swapKey), prev], swapped: true });
  }
  const remove = useCallback((key: string) => setState((s) => ({ ...s, leaving: s.leaving.filter((item) => item.key !== key) })), []);
  return (
    <View>
      {state.leaving.map((item) => (
        <SwapLayer key={item.key} leaving onLeft={() => remove(item.key)}>{item.node}</SwapLayer>
      ))}
      {/* 刚挂上不播进场 */}
      <SwapLayer key={swapKey} animate={state.swapped}>{children}</SwapLayer>
    </View>
  );
}

function SwapLayer({ leaving, animate, onLeft, children }: { leaving?: boolean; animate?: boolean; onLeft?: () => void; children: ReactNode }) {
  const progress = useSharedValue(animate ? 0 : 1);
  // 挂上时进场；切走时沿用同一个实例（同 key）离场，按钮不重新挂载、ref 不丢。onLeft 每次渲染都是新的，不作依赖
  useEffect(() => {
    if (leaving) {
      progress.set(withTiming(0, SWAP_OUT, (finished) => {
        if (finished && onLeft) runOnJS(onLeft)();
      }));
    } else if (animate) {
      progress.set(withTiming(1, SWAP_IN));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);
  const style = useAnimatedStyle(() => ({ opacity: progress.get(), transform: [{ scale: 0.5 + 0.5 * progress.get() }] }));
  return (
    <Animated.View pointerEvents={leaving ? 'none' : 'auto'} style={[leaving && StyleSheet.absoluteFill, style]}>
      {children}
    </Animated.View>
  );
}

/** compact：输入栏里的按钮（窄一些，换图标时交叉缩放） */
/** 图标按钮右上角的红点 */
export const iconDot = { position: 'absolute', top: -4, right: -4, width: 8, height: 8, borderRadius: 4 } as const;

export function IconButton({ icon, color, size: iconSize = 26, compact, dot, onPress, onLongPress, disabled }: {
  icon: LucideIcon; color: string; size?: number; compact?: boolean;
  /** 图标右上角的红点颜色，不传不显示 */
  dot?: string;
  onPress: () => void; onLongPress?: () => void; disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={compact ? COMPOSER_BUTTON_SLOP : undefined}
      style={{ width: compact ? COMPOSER_BUTTON_WIDTH : size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' }}
    >
      {({ pressed: down }) => (
        <View style={{ opacity: down ? pressed.iconOpacity : 1 }}>
          {compact
            ? <Swap swapKey={icon.displayName ?? ''}><Icon icon={icon} color={color} size={iconSize} /></Swap>
            : <Icon icon={icon} color={color} size={iconSize} />}
          {dot && <View style={[iconDot, { backgroundColor: dot }]} />}
        </View>
      )}
    </Pressable>
  );
}

/** 导航栏右侧的会话头像（群头像或单聊对方），点开会话信息页 */
export function HeaderAvatar({ dialog, onPress }: { dialog: WebDialog; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [headerAvatarStyle, down && { opacity: pressed.iconOpacity }]}>
      {dialog.type === 'group'
        ? <DialogAvatar uri={dialog.avatar} groupType={dialog.groupType} size={HEADER_AVATAR} />
        : dialog.peerId
          ? <UserAvatar uri={dialog.avatar} name={dialog.name} size={HEADER_AVATAR} />
          : <DialogAvatar person size={HEADER_AVATAR} />}
    </Pressable>
  );
}

const HEADER_AVATAR = 36;
const headerAvatarStyle = { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' } as const;

/**
 * 导航栏：返回 + 居中标题（可带副标题）+ 右侧操作；盖在列表顶部，列表从它下方滚过
 * 两侧取同样宽，标题始终在正中；onPressSubtitle：副标题可点（带下拉箭头）
 */
export function ChatHeader({ title, onPressTitle, subtitle, subtitleTail, subtitleDot, onPressSubtitle, connecting, tags, backBadge, right, colors, styles, onBack, children }: {
  title: string;
  /** 点标题（会话信息页） */
  onPressTitle?: () => void;
  subtitle?: string;
  /** 副标题后面跟的一段（如 AI 员工的权限模式）：自己的颜色，副标题放不下时截副标题、这段留着 */
  subtitleTail?: { text: string; color: string };
  /** 副标题前的圆点颜色（如对方在线） */
  subtitleDot?: string;
  onPressSubtitle?: () => void;
  /** 与服务器断开（正在重连）：持续一会儿后副标题换成「连接中...」 */
  connecting?: boolean;
  /** 标题旁的标签 */
  tags?: WebDialogTag[];
  /** 返回键旁的数字（其他会话的未读） */
  backBadge?: string;
  right?: ReactNode; colors: Colors; styles: ChatStyles; onBack: () => void;
  /** 导航栏下方附加的内容 */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [leftWidth, setLeftWidth] = useState(0);
  const [rightWidth, setRightWidth] = useState(0);
  // 两侧取同样宽，标题才居中
  const sideWidth = Math.max(leftWidth, rightWidth);
  const [showConnecting, setShowConnecting] = useState(false);
  useEffect(() => {
    if (!connecting) return;
    const timer = setTimeout(() => setShowConnecting(true), CONNECTING_DELAY);
    return () => {
      clearTimeout(timer);
      setShowConnecting(false);
    };
  }, [connecting]);
  return (
    <View style={[styles.header, { paddingTop: insets.top }]}>
      <View style={styles.headerBar}>
        <View style={[styles.headerSide, { minWidth: sideWidth }]}>
          <View style={styles.headerLeftContent} onLayout={(event) => setLeftWidth(event.nativeEvent.layout.width)}>
            <Pressable style={styles.headerBack} hitSlop={8} onPress={onBack}>
              {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={ChevronLeft} color={colors.text} /></View>}
            </Pressable>
            {!!backBadge && (
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText} allowFontScaling={false}>{backBadge}</Text>
              </View>
            )}
          </View>
        </View>
        <View style={styles.headerTitleBox}>
          <Pressable
            disabled={!onPressTitle}
            onPress={onPressTitle}
            hitSlop={8}
            style={({ pressed: down }) => [styles.headerTitleRow, down && { opacity: pressed.iconOpacity }]}
          >
            <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
            {tags?.map((tag) => (
              <View key={tag.text} style={[styles.headerTag, tag.tone === 'success' && styles.headerTagSuccess, tag.tone === 'danger' && styles.headerTagDanger]}>
                <Text
                  style={[styles.headerTagText, tag.tone === 'success' && styles.headerTagTextSuccess, tag.tone === 'danger' && styles.headerTagTextDanger]}
                  allowFontScaling={false}
                >
                  {tag.text}
                </Text>
              </View>
            ))}
          </Pressable>
          {showConnecting ? (
            <View style={styles.headerSubtitleRow}>
              <ActivityIndicator size="small" color={colors.text3} style={styles.headerSpinner} />
              <Text style={styles.headerSubtitle} numberOfLines={1}>{t('连接中...')}</Text>
            </View>
          ) : !!subtitle && (onPressSubtitle ? (
            <Pressable
              hitSlop={8}
              onPress={onPressSubtitle}
              style={({ pressed: down }) => [styles.headerSubtitleRow, down && { opacity: pressed.iconOpacity }]}
            >
              <Text style={[styles.headerSubtitle, styles.headerSubtitleShrink]} numberOfLines={1}>{subtitle}</Text>
              {!!subtitleTail && (
                <>
                  <View style={[styles.headerSubtitleDot, { backgroundColor: colors.text3 }]} />
                  <Text style={[styles.headerSubtitle, { color: subtitleTail.color }]} numberOfLines={1}>{subtitleTail.text}</Text>
                </>
              )}
              <Icon icon={ChevronDown} color={colors.text3} size={12} />
            </Pressable>
          ) : (
            <View style={styles.headerSubtitleRow}>
              {!!subtitleDot && <View style={[styles.headerDot, { backgroundColor: subtitleDot }]} />}
              <Text style={styles.headerSubtitle} numberOfLines={1}>{subtitle}</Text>
            </View>
          ))}
        </View>
        <View style={[styles.headerSide, styles.headerRight, { minWidth: sideWidth }]}>
          <View style={styles.headerRightContent} onLayout={(event) => setRightWidth(event.nativeEvent.layout.width)}>{right}</View>
        </View>
      </View>
      {children}
    </View>
  );
}

/** 同一人连续发的消息连成一组，间隔太久就断开 */
const CHAIN_GAP = 3 * 60 * 1000;

export function chained(message: { authorId: string; createdAt: number }, other?: { authorId: string; createdAt: number }): boolean {
  return !!other && other.authorId === message.authorId && Math.abs(other.createdAt - message.createdAt) <= CHAIN_GAP;
}

/** 消息行与上一条的间距：连续消息收紧 */
export function rowSpacing(message: { authorId: string; createdAt: number }, older?: { authorId: string; createdAt: number }): number {
  return chained(message, older) ? 2 : spacing.sm;
}

/**
 * 气泡外框：左右对齐、连续消息间距与圆角收紧、底色；内容由使用方填
 * leading：对方消息左侧的列（群聊头像位），连续消息只在最后一条显示头像，其余留空占位
 * variant：media 为图片视频（内边距收窄），bare 为不套气泡（贴纸）
 * onLongPress：长按气泡，参数为整行的视图（用于量位置）与按到的东西（按在气泡里的链接上时）
 * onSwipe：气泡右滑越过阈值松手（回复），整行跟着平移
 * onDoubleTap：双击气泡；有 onPress（点开图片、文件）时单击要立刻响应，不支持双击
 * fill：占满可用宽度（同网页带执行过程、卡片的 AI 回复），宽屏时内容最宽 560
 */
export function BubbleFrame<T>({ info, colors, styles, leading, variant, fill, onPress, onLongPress, onSwipe, onDoubleTap, children }: {
  info: MessageRenderInfo<T>; colors: Colors; styles: ChatStyles; leading?: ReactNode; variant?: 'media' | 'bare'; fill?: boolean;
  onPress?: () => void; onLongPress?: (row: ViewRef, target?: PressTarget) => void; onSwipe?: () => void; onDoubleTap?: () => void; children: ReactNode;
}) {
  const rowRef = useRef<ViewRef>(null);
  const lastTap = useRef(0);
  const { message, older, newer, isOwn } = info;
  const joinOlder = chained(message, older);
  const joinNewer = chained(message, newer);
  const tight = radius.bubbleTight;
  const corner = isOwn
    ? { borderTopRightRadius: joinOlder ? tight : radius.bubble, borderBottomRightRadius: joinNewer ? tight : radius.bubble }
    : { borderTopLeftRadius: joinOlder ? tight : radius.bubble, borderBottomLeftRadius: joinNewer ? tight : radius.bubble };
  const doubleTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTap.current > DOUBLE_TAP_MS) {
      lastTap.current = now;
      return;
    }
    lastTap.current = 0;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onDoubleTap?.();
  }, [onDoubleTap]);
  const tap = onPress ?? (onDoubleTap ? doubleTap : undefined);
  const longPress = useCallback((target?: PressTarget) => {
    if (rowRef.current) onLongPress?.(rowRef.current, target);
  }, [onLongPress]);
  const swipe = useSwipeReply(onSwipe);
  const bubble = (
      <TapPressable
        disabled={!onPress && !onDoubleTap && !onLongPress}
        onPress={tap}
        onLongPress={onLongPress ? () => longPress() : undefined}
        delayLongPress={350}
        style={[
          styles.bubble,
          variant === 'bare' ? styles.bubbleBare : { backgroundColor: isOwn ? colors.bubbleOut : colors.bubbleIn, ...corner },
          variant === 'media' && styles.bubbleMedia,
          fill && styles.bubbleFill,
          variant === 'bare' && { alignItems: isOwn ? 'flex-end' : 'flex-start' },
        ]}
      >
        {onLongPress ? <BubbleLongPress.Provider value={longPress}>{children}</BubbleLongPress.Provider> : children}
      </TapPressable>
  );
  const row = (
    <View
      ref={rowRef}
      collapsable={false}
      style={[styles.row, isOwn ? styles.rowOwn : styles.rowPeer, { marginTop: rowSpacing(message, older) }]}
    >
      {leading !== undefined && <View style={styles.leading}>{joinNewer ? null : leading}</View>}
      {/* 右滑只在气泡上触发，气泡外的空白留给系统侧滑返回 */}
      {onSwipe ? <GestureDetector gesture={swipe.pan}>{bubble}</GestureDetector> : bubble}
    </View>
  );
  if (!onSwipe) return row;
  return (
    <View collapsable={false}>
      <Animated.View style={[styles.swipeIcon, swipe.iconStyle]} pointerEvents="none">
        <View style={styles.swipeIconCircle}>
          <Icon icon={Reply} color={colors.text2} size={18} />
        </View>
      </Animated.View>
      <Animated.View style={swipe.rowStyle}>{row}</Animated.View>
    </View>
  );
}

const DOUBLE_TAP_MS = 300;
/** 右滑：水平移动多少开始跟手、竖直移动多少让给列表滚动、越过多少松手触发、最多拖多远 */
const SWIPE_ACTIVE = 14;
const SWIPE_FAIL_Y = 10;
const SWIPE_TRIGGER = 56;
const SWIPE_MAX = 80;
/** 松手归位：减速曲线，不过冲 */
const SWIPE_BACK = { duration: 220, easing: Easing.out(Easing.cubic) };
/** 气泡对侧至少留出的空白 */
const BUBBLE_FAR_GAP = 40;
/** 占满宽度的气泡内容最宽（同网页 AI 回复 max-w-140） */
const FILL_CONTENT_MAX = 560;
/** 点按期间手指移动超过这个距离就不算点按 */

function swipeFeedback() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** 气泡右滑：整行跟手平移，左侧露出回复图标；越过阈值震一下，松手触发，回弹 */
function useSwipeReply(onSwipe: (() => void) | undefined) {
  const dx = useSharedValue(0);
  const passed = useSharedValue(false);
  const pan = usePanGesture({
    enabled: !!onSwipe,
    // 只设单个正数：只响应右滑，且不抢气泡的点按、长按
    activeOffsetX: SWIPE_ACTIVE,
    failOffsetY: [-SWIPE_FAIL_Y, SWIPE_FAIL_Y],
    onUpdate: (event) => {
      'worklet';
      const x = Math.max(0, event.translationX);
      // 越过阈值后加阻尼
      dx.set(Math.min(SWIPE_MAX, x < SWIPE_TRIGGER ? x : SWIPE_TRIGGER + (x - SWIPE_TRIGGER) * 0.3));
      const over = x >= SWIPE_TRIGGER;
      if (over !== passed.get()) {
        passed.set(over);
        if (over) runOnJS(swipeFeedback)();
      }
    },
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled && passed.get() && onSwipe) runOnJS(onSwipe)();
    },
    onFinalize: () => {
      'worklet';
      passed.set(false);
      dx.set(withTiming(0, SWIPE_BACK));
    },
  });
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: dx.get() }] }));
  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(dx.get(), [SWIPE_ACTIVE, SWIPE_TRIGGER], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(dx.get(), [SWIPE_ACTIVE, SWIPE_TRIGGER], [0.5, 1], 'clamp') }],
  }));
  return { pan, rowStyle, iconStyle };
}

export function DayLabel({ createdAt, styles }: { createdAt: number; styles: ChatStyles }) {
  return <Text style={styles.day}>{formatDay(createdAt)}</Text>;
}

export function LoadingSpinner({ colors, styles }: { colors: Colors; styles: ChatStyles }) {
  return <ActivityIndicator style={styles.loading} color={colors.text3} />;
}

/** 打开时第一条未读上方的分割线 */
export function NewMsgDivider({ colors, styles }: { colors: Colors; styles: ChatStyles }) {
  return (
    <View style={styles.newDivider}>
      <View style={[styles.newDividerLine, { backgroundColor: colors.separator }]} />
      <Text style={[typography.caption, { color: colors.text3 }]}>{t('以下为新消息')}</Text>
      <View style={[styles.newDividerLine, { backgroundColor: colors.separator }]} />
    </View>
  );
}

/** 跳到 @ 我的消息：每点一次跳下一条 */
export function MentionJump({ count, colors, styles, onPress }: { count: number; colors: Colors; styles: ChatStyles; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={4} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
      <View style={styles.toBottom}>
        <Icon icon={AtSign} color={colors.primaryText} />
        {count > 1 && (
          <View style={styles.toBottomBadge}>
            <Text style={styles.toBottomBadgeText} allowFontScaling={false}>{count > 99 ? '99+' : count}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

export function ScrollToBottom({ info, colors, styles }: { info: ScrollToBottomInfo; colors: Colors; styles: ChatStyles }) {
  return (
    <View style={styles.toBottom}>
      <Icon icon={ChevronDown} color={colors.text2} />
      {info.newCount > 0 && (
        <View style={styles.toBottomBadge}>
          <Text style={styles.toBottomBadgeText} allowFontScaling={false}>{info.newCount > 99 ? '99+' : info.newCount}</Text>
        </View>
      )}
    </View>
  );
}

/** 不能发言时代替输入栏的提示条 */
export function InputBlockBar({ text, colors, styles }: { text: string; colors: Colors; styles: ChatStyles }) {
  return (
    <View style={[styles.composer, styles.inputBlock]}>
      <Text style={[typography.subhead, styles.inputBlockText, { color: colors.text3 }]}>{text}</Text>
    </View>
  );
}

/**
 * 输入栏：表情面板开关 + 输入框 + 尾部按钮；有内容时尾部为发送，没有内容时为 trailing（如加号面板），未提供则为禁用的发送
 * top：输入框上方的条（回复、编辑）；inputContent：输入框里的分段文字（高亮 mention），提供时代替 text 显示
 */
const INPUT_PADDING_Y = 9;
/** 输入框单行高度：行高 + 上下内边距；语音按住说话条同高 */
export const INPUT_HEIGHT = INPUT_PADDING_Y * 2 + (typography.body.lineHeight ?? 0);
/** 单行输入框在按钮高度内上下居中 */
export const INPUT_MARGIN_Y = (size.touch - INPUT_HEIGHT) / 2;
/** 输入栏上下内边距：与输入框外边距合起来，框到输入栏边缘 iOS 8、Android 10 */
const COMPOSER_PADDING_Y = 6;
/** 输入框最多显示几行，超出后框内滚动 */
const INPUT_MAX_LINES = 8;
const INPUT_MAX_HEIGHT = INPUT_PADDING_Y * 2 + (typography.body.lineHeight ?? 0) * INPUT_MAX_LINES;
/**
 * 内容超过两行（三行起）时显示展开到全屏编辑的按钮：放在输入框外、左列（麦克风）或右列（表情）的上方空处。
 * 按含上下内边距的高度比（输入框量出的内容高度含内边距）
 */
const EXPAND_MIN_HEIGHT = INPUT_PADDING_Y * 2 + (typography.body.lineHeight ?? 0) * 2.5;
/**
 * iOS 输入框按行高排字时，行高比字体多出的空白（22 - 16 号字的 19.1）全加在文字上方，
 * 输入框不像 Text 那样补基线，文字和占位文字都偏下半个差值；输入框（不含只读预览的 Text）上下内边距错开这么多抵掉
 */
const INPUT_TEXT_SHIFT = Platform.OS === 'ios' ? 1.5 : 0;
/** 输入框长高、变矮时外框跟过去的动画：与新消息行长出来同一时长，发送时两者同起同停 */
const INPUT_RESIZE_TIMING = { duration: 280, easing: Easing.out(Easing.cubic) };
/** 单行输入栏的高度（输入框一行 + 上下内边距），下拉收键盘从这里开始带动键盘 */
export const COMPOSER_ROW_HEIGHT = size.touch + spacing.xs * 2;

export function Composer({
  text, onChangeText, onSelectionChange, selection, onSend, trailing, top, inputContent, sendIcon = Send, onLongPressSend, enterSend, richPreview, onExpand, leading, voiceBar, onLeaveVoice, colors, styles,
}: {
  text: string; onChangeText: (text: string) => void; onSend: () => void; trailing?: ReactNode;
  onSelectionChange?: TextInputProps['onSelectionChange']; selection?: TextInputProps['selection'];
  top?: ReactNode; inputContent?: ReactNode; sendIcon?: LucideIcon; onLongPressSend?: () => void; enterSend?: boolean;
  /** 内容带格式（全屏编辑器写的）时的只读预览：代替输入框显示，点按回到全屏编辑 */
  richPreview?: ReactNode;
  /** 展开到全屏编辑 */
  onExpand?: () => void;
  /** 输入框左侧（语音 / 键盘切换） */
  leading?: ReactNode;
  /** 语音模式：输入框换成按住说话，文字仍保留，切回键盘时还在 */
  voiceBar?: ReactNode;
  /** 语音模式下点表情：退出语音模式（不弹键盘），改开表情面板 */
  onLeaveVoice?: () => void;
  colors: Colors; styles: ChatStyles;
}) {
  const controller = useChat();
  const emojiOpen = controller.activePanel === 'emoji';
  const voice = !!voiceBar;
  const canSend = !voice && text.trim().length > 0;
  const [measuredHeight, setMeasuredHeight] = useState(0);
  // 清空后（发送、删光）按一行算：iOS 禁止滚动时输入框量出的高度不会跟着变小，框会停在清空前的高度
  const contentHeight = text ? measuredHeight : 0;
  const expand = !voice && !!onExpand && contentHeight > EXPAND_MIN_HEIGHT;
  const inputStyle = [styles.input, styles.inputInFrame, !text && styles.inputEmpty];
  // 输入框本身照常立即长高、变矮（iOS 逐帧改输入框高度会触发重排与滚到光标，文字跳动），
  // 底色与圆角画在外框上，外框高度动画跟过去；外框裁掉超出部分，长高时新的一行从下面露出来。
  // 输入框在框内绝对定位，高度只由内容定，不受外框当前高度限制（否则排版时被压到外框高度，永远长不高）；首次量到前按一行高
  const frameHeight = useSharedValue(-1);
  const frameStyle = useAnimatedStyle(() => ({ height: frameHeight.value < 0 ? INPUT_HEIGHT : frameHeight.value }));
  const onInputLayout = (height: number) => frameHeight.set(frameHeight.get() < 0 ? height : withTiming(height, INPUT_RESIZE_TIMING));
  // 全屏按钮放在左列（有麦克风时）或右列（编辑时放表情上方，带格式时没有表情就放发送上方）；淡入，不够三行时立即撤掉
  const expandButton = expand && (
    <Animated.View entering={FadeIn.duration(120)} style={styles.expandSlot}>
      <Pressable onPress={onExpand} hitSlop={spacing.xs} accessibilityLabel={t('全屏编辑')}>
        {({ pressed: down }) => (
          <View style={[styles.expandButton, down && { opacity: pressed.iconOpacity }]}>
            <Icon icon={Maximize2} color={colors.text2} size={14} />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
  const withExpand = (node: ReactNode) => <View style={styles.composerSide}>{node}{expandButton}</View>;
  const rich = richPreview !== undefined;
  const side = leading ? 'leading' : rich ? 'send' : 'emoji';
  const emojiButton = !rich && (
    <View style={styles.emojiButton}>
      <IconButton
        compact
        icon={emojiOpen ? Keyboard : Smile}
        color={colors.text2}
        onPress={() => {
          onLeaveVoice?.();
          controller.togglePanel('emoji');
        }}
      />
    </View>
  );
  const sendSwap = (
    <Swap swapKey={canSend || !trailing ? 'send' : 'trailing'}>
      {canSend || !trailing
        ? (
          <IconButton
            compact
            icon={sendIcon}
            color={canSend ? colors.primaryText : colors.text4}
            disabled={!canSend}
            onPress={onSend}
            onLongPress={onLongPressSend}
          />
        )
        : trailing}
    </Swap>
  );
  return (
    <View style={styles.composer}>
      {top}
      <View style={styles.composerRow}>
        {leading && withExpand(leading)}
        <View style={[styles.inputBox, !leading && styles.inputBoxRich]}>
          {voiceBar}
          <Animated.View style={[styles.inputFrame, frameStyle, voice && styles.inputHidden]}>
            {rich
              ? (
                <Pressable onPress={onExpand} style={inputStyle} onLayout={(event) => onInputLayout(event.nativeEvent.layout.height)}>
                  {/* 超出最大高度的部分由外框裁掉；预览里的链接、图片不单独响应，点哪里都是回到全屏编辑 */}
                  <View pointerEvents="none" onLayout={(event) => setMeasuredHeight(event.nativeEvent.layout.height + INPUT_PADDING_Y * 2)}>{richPreview}</View>
                </Pressable>
              )
              : (
                <ChatInput
                  style={[inputStyle, styles.inputText, styles.inputTextShift]}
                  onLayout={(event) => onInputLayout(event.nativeEvent.layout.height)}
                  value={inputContent ? undefined : text}
                  onChangeText={onChangeText}
                  onSelectionChange={onSelectionChange}
                  onContentSizeChange={(event) => setMeasuredHeight(event.nativeEvent.contentSize.height)}
                  // iOS 的多行输入框可滚动时，换行会先把内容往上滚一行、下一帧才长高，输入区上方闪出一截空白；
                  // 没到最高前关掉滚动，框只长高不滚动
                  scrollEnabled={contentHeight >= INPUT_MAX_HEIGHT}
                  selection={selection}
                  multiline
                  {...(enterSend ? { submitBehavior: 'submit', returnKeyType: 'send', onSubmitEditing: onSend } as const : null)}
                  placeholder={t('输入消息...')}
                  placeholderTextColor={colors.text4}
                >
                  {inputContent}
                </ChatInput>
              )}
          </Animated.View>
        </View>
        {emojiButton && (side === 'emoji' ? withExpand(emojiButton) : emojiButton)}
        {side === 'send' ? withExpand(sendSwap) : sendSwap}
      </View>
    </View>
  );
}

/** 长按菜单展开的表情 */
export const EMOJIS = '😀😁😂🤣😊😍😘😎🤔😴😭😡👍👎👏🙏💪🎉❤️🔥✅❌⭐🌹☕🍺🎂🚀💯😅🙂😉'.match(/\p{Extended_Pictographic}️?/gu) ?? [];

/** 消息内时间：本地时区 HH:mm */
export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 日期：今天、昨天、明天（待办提醒用）、本年 M月D日、跨年 YYYY年M月D日 */
export function formatDay(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t('今天');
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return t('昨天');
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return t('明天');
  return d.getFullYear() === now.getFullYear()
    ? t('(*)月(*)日', d.getMonth() + 1, d.getDate())
    : t('(*)年(*)月(*)日', d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function createChatStyles(c: Colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.bg },
    /** 标题栏整体（含下方的置顶、待办、筛选等条）：最下方一条分割线，与输入区顶部对称 */
    header: { backgroundColor: c.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.separator },
    headerBar: { height: size.navBar, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
    headerSide: { minWidth: size.touch, height: size.touch, flexDirection: 'row', alignItems: 'center' },
    headerRight: { justifyContent: 'flex-end' },
    headerRightContent: { flexDirection: 'row', alignItems: 'center' },
    headerBack: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
    headerSubtitleRow: { flexDirection: 'row', alignItems: 'center', gap: 2, maxWidth: '100%' },
    headerTitleBox: { flex: 1, alignItems: 'center' },
    headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
    headerTitle: { ...typography.title2, color: c.text, flexShrink: 1 },
    headerLeftContent: { flexDirection: 'row', alignItems: 'center' },
    headerDot: { width: 6, height: 6, borderRadius: 3, marginRight: 2 },
    headerBadge: { minWidth: 20, height: 20, marginLeft: -spacing.sm, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill },
    headerBadgeText: { ...typography.caption2, color: c.text2 },
    headerTag: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: c.fill },
    headerTagSuccess: { backgroundColor: `${c.primary}26` },
    headerTagDanger: { backgroundColor: `${c.danger}26` },
    headerTagText: { ...typography.caption2, color: c.text3 },
    headerTagTextSuccess: { color: c.primary },
    headerTagTextDanger: { color: c.danger },
    headerSubtitle: { ...typography.caption, color: c.text3 },
    headerSubtitleShrink: { flexShrink: 1 },
    headerSubtitleDot: { width: 3, height: 3, borderRadius: 1.5, marginHorizontal: 2 },
    headerSpinner: { transform: [{ scale: 0.6 }], marginVertical: -4 },
    row: { paddingHorizontal: spacing.page, flexDirection: 'row', alignItems: 'flex-end' },
    // 气泡最宽到对侧留出固定空白：有没有头像列，对侧空白都一样
    rowOwn: { justifyContent: 'flex-end', paddingLeft: spacing.page + BUBBLE_FAR_GAP },
    rowPeer: { justifyContent: 'flex-start', paddingRight: spacing.page + BUBBLE_FAR_GAP },
    leading: { width: 32, marginRight: spacing.sm },
    bubble: { flexShrink: 1, borderRadius: radius.bubble, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    bubbleMedia: { padding: spacing.xs },
    bubbleFill: { flexGrow: 1, maxWidth: FILL_CONTENT_MAX + spacing.md * 2 },
    bubbleBare: { padding: 0 },
    text: { ...typography.body },
    meta: { ...typography.caption2, alignSelf: 'flex-end', marginTop: 2 },
    senderName: { ...typography.caption, color: c.primaryText, marginBottom: 2 },
    failedRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: spacing.xs, paddingHorizontal: spacing.page, paddingVertical: spacing.xs },
    failedText: { ...typography.caption, color: c.danger },
    day: { ...typography.caption, color: c.text3, textAlign: 'center', marginTop: spacing.lg, marginBottom: spacing.xs },
    loading: { paddingVertical: spacing.md },
    loadError: { ...typography.caption, color: c.danger, textAlign: 'center', paddingVertical: spacing.sm },
    emptyText: { ...typography.subhead, color: c.text3 },
    /** 输入区整体（快捷胶囊、输入栏或多选操作栏）：只在最上方有一条分割线 */
    composerArea: { backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
    composer: { backgroundColor: c.surface },
    inputBlock: { minHeight: size.touch + COMPOSER_PADDING_Y * 2, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
    inputBlockText: { textAlign: 'center' },
    composerRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: spacing.sm, paddingVertical: COMPOSER_PADDING_Y },
    /** 表情与右侧的更多 / 发送之间多留 2 */
    emojiButton: { marginRight: 2 },
    input: { minHeight: INPUT_HEIGHT, maxHeight: INPUT_MAX_HEIGHT, paddingHorizontal: spacing.md, paddingTop: INPUT_PADDING_Y, paddingBottom: INPUT_PADDING_Y },
    /** 输入框的底色与圆角：高度动画跟随输入框 */
    inputFrame: { marginVertical: INPUT_MARGIN_Y, backgroundColor: c.fill, borderRadius: radius.block, overflow: 'hidden' },
    inputInFrame: { position: 'absolute', top: 0, left: 0, right: 0 },
    inputBox: { flex: 1, marginLeft: spacing.xs, marginRight: spacing.sm },
    /** 左侧没有按钮时（编辑消息），与左边留出间距 */
    inputBoxRich: { marginLeft: spacing.sm },
    inputTextShift: { paddingTop: INPUT_PADDING_Y - INPUT_TEXT_SHIFT, paddingBottom: INPUT_PADDING_Y + INPUT_TEXT_SHIFT },
    /** 没有文字时固定一行高 */
    inputEmpty: { height: INPUT_HEIGHT },
    /** 语音模式下输入框不卸载，保留文字、@ 与输入框引用 */
    inputHidden: { display: 'none' },
    inputText: { ...typography.body, color: c.text },
    /** 输入栏左右两列：按钮贴底，三行起全屏按钮浮在上方空处 */
    composerSide: { alignSelf: 'stretch', justifyContent: 'flex-end' },
    /** 与输入框顶端对齐、在列内水平居中 */
    expandSlot: { position: 'absolute', top: INPUT_MARGIN_Y, left: 0, right: 0, alignItems: 'center' },
    expandButton: { width: 24, height: 24, borderRadius: 12, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' },
    panel: { flex: 1, backgroundColor: c.surface },
    toBottom: {
      width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center',
      shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3,
    },
    toBottomBadge: {
      position: 'absolute', top: -6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
      backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center',
    },
    toBottomBadgeText: { ...typography.caption2, color: '#FFFFFF' },
    newDivider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
    newDividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
    swipeIcon: { position: 'absolute', left: spacing.page, top: 0, bottom: 0, justifyContent: 'center' },
    swipeIconCircle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
  });
}
