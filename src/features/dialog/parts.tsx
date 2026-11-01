import type { LucideIcon } from 'lucide-react-native';
import { ChevronDown, ChevronLeft, Keyboard, SendHorizontal, Smile } from 'lucide-react-native';
import { useRef, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatInput, useChat, type MessageRenderInfo, type ScrollToBottomInfo } from '../../../packages/chat-ui/src';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, radius, size, spacing, typography, type Colors } from '../../ui/tokens';

/** 原生视图实例（量位置用） */
export type ViewRef = ComponentRef<typeof View>;

/**
 * 会话页的界面部件（会话页与 chat-lab 共用）
 */

/** 部件用到的原文，页面挂载时一并取译文 */
export const PARTS_TEXTS = ['今天', '昨天', '(*)月(*)日', '(*)年(*)月(*)日', '输入消息...', '加载中...'] as const;

export type ChatStyles = ReturnType<typeof createChatStyles>;

export function IconButton({ icon, color, onPress, onLongPress, disabled, ref }: {
  icon: LucideIcon; color: string; onPress: () => void; onLongPress?: () => void; disabled?: boolean; ref?: Ref<ViewRef>;
}) {
  return (
    <Pressable
      ref={ref}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={{ width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' }}
    >
      {({ pressed: down }) => (
        <View style={{ opacity: down ? pressed.iconOpacity : 1 }}>
          <Icon icon={icon} color={color} size={26} />
        </View>
      )}
    </Pressable>
  );
}

/** 导航栏：返回 + 居中标题（可带副标题）+ 右侧操作；盖在列表顶部，列表从它下方滚过 */
export function ChatHeader({ title, subtitle, right, colors, styles, onBack, children }: {
  title: string; subtitle?: string; right?: ReactNode; colors: Colors; styles: ChatStyles; onBack: () => void;
  /** 导航栏下方附加的内容 */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top }]}>
      <View style={styles.headerBar}>
        <Pressable style={styles.headerSide} hitSlop={8} onPress={onBack}>
          {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={ChevronLeft} color={colors.text} /></View>}
        </Pressable>
        <View style={styles.headerTitleBox}>
          <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
          {!!subtitle && <Text style={styles.headerSubtitle} numberOfLines={1}>{subtitle}</Text>}
        </View>
        <View style={styles.headerSide}>{right}</View>
      </View>
      {children}
    </View>
  );
}

/**
 * 气泡外框：左右对齐、连续消息间距与圆角收紧、底色；内容由使用方填
 * leading：对方消息左侧的列（群聊头像位），连续消息只在最后一条显示头像，其余留空占位
 * variant：media 为图片视频（内边距收窄），bare 为不套气泡（贴纸）
 * onLongPress：长按气泡，参数为整行的视图（用于量位置）
 */
export function BubbleFrame<T>({ info, colors, styles, leading, variant, onPress, onLongPress, children }: {
  info: MessageRenderInfo<T>; colors: Colors; styles: ChatStyles; leading?: ReactNode; variant?: 'media' | 'bare';
  onPress?: () => void; onLongPress?: (row: ViewRef) => void; children: ReactNode;
}) {
  const rowRef = useRef<ViewRef>(null);
  const { message, older, newer, isOwn } = info;
  const joinOlder = older?.authorId === message.authorId;
  const joinNewer = newer?.authorId === message.authorId;
  const tight = radius.bubbleTight;
  const corner = isOwn
    ? { borderTopRightRadius: joinOlder ? tight : radius.bubble, borderBottomRightRadius: joinNewer ? tight : radius.bubble }
    : { borderTopLeftRadius: joinOlder ? tight : radius.bubble, borderBottomLeftRadius: joinNewer ? tight : radius.bubble };
  return (
    <View
      ref={rowRef}
      collapsable={false}
      style={[styles.row, isOwn ? styles.rowOwn : styles.rowPeer, { marginTop: joinOlder ? 2 : spacing.sm }]}
    >
      {leading !== undefined && <View style={styles.leading}>{joinNewer ? null : leading}</View>}
      <Pressable
        disabled={!onPress && !onLongPress}
        onPress={onPress}
        onLongPress={onLongPress && (() => rowRef.current && onLongPress(rowRef.current))}
        delayLongPress={350}
        style={[
          styles.bubble,
          variant === 'bare' ? styles.bubbleBare : { backgroundColor: isOwn ? colors.bubbleOut : colors.bubbleIn, ...corner },
          variant === 'media' && styles.bubbleMedia,
          variant === 'bare' && { alignItems: isOwn ? 'flex-end' : 'flex-start' },
        ]}
      >
        {children}
      </Pressable>
    </View>
  );
}

export function DayLabel({ createdAt, styles }: { createdAt: number; styles: ChatStyles }) {
  return <Text style={styles.day}>{formatDay(createdAt)}</Text>;
}

export function LoadingLabel({ styles }: { styles: ChatStyles }) {
  return <Text style={styles.loading}>{t('加载中...')}</Text>;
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

/**
 * 输入栏：表情面板开关 + 输入框 + 尾部按钮；有内容时尾部为发送，没有内容时为 trailing（如加号面板），未提供则为禁用的发送
 * top：输入框上方的条（回复、编辑）；inputContent：输入框里的分段文字（高亮 mention），提供时代替 text 显示
 */
export function Composer({
  text, onChangeText, onSelectionChange, selection, onSend, trailing, top, inputContent, sendIcon = SendHorizontal, sendRef, onLongPressSend, colors, styles,
}: {
  text: string; onChangeText: (text: string) => void; onSend: () => void; trailing?: ReactNode;
  onSelectionChange?: TextInputProps['onSelectionChange']; selection?: TextInputProps['selection'];
  top?: ReactNode; inputContent?: ReactNode; sendIcon?: LucideIcon; sendRef?: Ref<ViewRef>; onLongPressSend?: () => void;
  colors: Colors; styles: ChatStyles;
}) {
  const controller = useChat();
  const emojiOpen = controller.activePanel === 'emoji';
  const canSend = text.trim().length > 0;
  return (
    <View style={styles.composer}>
      {top}
      <View style={styles.composerRow}>
        <IconButton icon={emojiOpen ? Keyboard : Smile} color={colors.text2} onPress={() => controller.togglePanel('emoji')} />
        <ChatInput
          style={styles.input}
          value={inputContent ? undefined : text}
          onChangeText={onChangeText}
          onSelectionChange={onSelectionChange}
          selection={selection}
          multiline
          placeholder={t('输入消息...')}
          placeholderTextColor={colors.text4}
        >
          {inputContent}
        </ChatInput>
        {canSend || !trailing
          ? (
            <IconButton
              ref={sendRef}
              icon={sendIcon}
              color={canSend ? colors.primaryText : colors.text4}
              disabled={!canSend}
              onPress={onSend}
              onLongPress={onLongPressSend}
            />
          )
          : trailing}
      </View>
    </View>
  );
}

/** 表情面板、长按菜单展开的表情 */
export const EMOJIS = '😀😁😂🤣😊😍😘😎🤔😴😭😡👍👎👏🙏💪🎉❤️🔥✅❌⭐🌹☕🍺🎂🚀💯😅🙂😉'.match(/\p{Extended_Pictographic}️?/gu) ?? [];

export function EmojiPanel({ styles, onPick }: { styles: ChatStyles; onPick?: (emoji: string) => void }) {
  return (
    <ScrollView style={styles.panel} contentContainerStyle={styles.emojiGrid}>
      {EMOJIS.map((emoji, i) => (
        <Pressable key={i} style={styles.emojiCell} onPress={onPick && (() => onPick(emoji))}>
          {({ pressed: down }) => <Text style={[styles.emoji, { opacity: down ? pressed.iconOpacity : 1 }]}>{emoji}</Text>}
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** 消息内时间：本地时区 HH:mm */
export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 日期分隔：今天、昨天、本年 M月D日、跨年 YYYY年M月D日 */
export function formatDay(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t('今天');
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return t('昨天');
  return d.getFullYear() === now.getFullYear()
    ? t('(*)月(*)日', d.getMonth() + 1, d.getDate())
    : t('(*)年(*)月(*)日', d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function createChatStyles(c: Colors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.bg },
    header: { backgroundColor: c.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.separator },
    headerBar: { height: size.navBar, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
    headerSide: { minWidth: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
    headerTitleBox: { flex: 1, alignItems: 'center' },
    headerTitle: { ...typography.title2, color: c.text },
    headerSubtitle: { ...typography.caption, color: c.text3 },
    row: { paddingHorizontal: spacing.page, flexDirection: 'row', alignItems: 'flex-end' },
    rowOwn: { justifyContent: 'flex-end' },
    rowPeer: { justifyContent: 'flex-start' },
    leading: { width: 32, marginRight: spacing.sm },
    bubble: { maxWidth: '78%', borderRadius: radius.bubble, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    bubbleMedia: { padding: spacing.xs },
    bubbleBare: { padding: 0 },
    text: { ...typography.body },
    meta: { ...typography.caption2, alignSelf: 'flex-end', marginTop: 2 },
    senderName: { ...typography.caption, color: c.primaryText, marginBottom: 2 },
    failedRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: spacing.xs, paddingHorizontal: spacing.page, paddingVertical: spacing.xs },
    failedText: { ...typography.caption, color: c.danger },
    day: { ...typography.caption, color: c.text3, textAlign: 'center', marginTop: spacing.lg, marginBottom: spacing.xs },
    loading: { ...typography.caption, color: c.text3, textAlign: 'center', paddingVertical: spacing.md },
    loadError: { ...typography.caption, color: c.danger, textAlign: 'center', paddingVertical: spacing.sm },
    composer: { backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
    composerRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: spacing.xs, paddingVertical: spacing.xs },
    input: {
      ...typography.body, color: c.text, flex: 1, minHeight: 36, maxHeight: 120, marginVertical: (size.touch - 36) / 2,
      backgroundColor: c.fill, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingTop: 7, paddingBottom: 7,
    },
    panel: { flex: 1, backgroundColor: c.surface },
    emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', padding: spacing.sm },
    emojiCell: { width: '12.5%', alignItems: 'center' },
    emoji: { fontSize: 28, lineHeight: 44 },
    toBottom: {
      width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center',
      shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3,
    },
    toBottomBadge: {
      position: 'absolute', top: -6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
      backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center',
    },
    toBottomBadgeText: { ...typography.caption2, color: '#FFFFFF' },
  });
}
