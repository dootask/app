import { Image } from 'expo-image';
import { Bookmark, Check, CheckCheck, ChevronDown, CircleAlert, Forward, ListChecks, ListTodo, MessageSquareText, Pencil } from 'lucide-react-native';
import { createContext, memo, useContext, useEffect, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { RowHighlight, type ChatMessage, type MessageRenderInfo } from '../../../../packages/chat-ui/src';
import Svg, { Circle } from 'react-native-svg';

import { UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { InlinePress } from '../../../ui/InlinePress';
import { TapPressable } from '../../../ui/TapPressable';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import { AiBodyView, isWideAi, type AiActions } from '../ai/AiBody';
import { chained, formatTime, rowSpacing, type ChatStyles, type ViewRef, BubbleFrame } from '../parts';
import type { LocalContent, MsgData } from '../useDialogSession';
import { BODY_TEXTS, isMediaBody, isStickerBody, MediaBody, MessageBody, RecordBody, StickerBody } from './MessageBody';
import { PendingFile, PendingMedia } from './PendingBody';
import type { PressTarget } from './bubbleLongPress';
import type { BubbleTone, RichHandlers } from './RichText';
import type { Block, ReplyInfo, WebMsg, WebUser } from './types';
import type { VoteAction } from './VoteBody';

export const ROW_TEXTS = [...BODY_TEXTS, '发送失败', '(*)条回复', 'AI 助手', '重新编辑'] as const;

export interface RowContext {
  colors: Colors;
  styles: ChatStyles;
  rowStyles: RowStyles;
  tones: { own: BubbleTone; peer: BubbleTone };
  group: boolean;
  users: Record<number, WebUser>;
  handlers: RichHandlers;
  /** 点发送失败标记：选择重新发送或删除 */
  onFailed: (localId: string) => void;
  /** 取消上传中的文件 */
  onDiscard: (localId: string) => void;
  /** 长按消息气泡；row 为整行的视图（用于量位置），target 为按到的链接等。不传则不响应长按（如菜单里浮起的那条） */
  onLongPress?: (info: MessageRenderInfo<MsgData>, row: ViewRef, target?: PressTarget) => void;
  /** 点自己消息上的已读圆环（群聊） */
  onReadList?: (msg: WebMsg) => void;
  /** 点消息上的待办图标 */
  onTodoList?: (msg: WebMsg) => void;
  /** 长按表情回应 */
  onReactionUsers?: (msg: WebMsg, symbol: string) => void;
  /** 点图片、视频、文件、语音消息 */
  onOpen?: (msg: WebMsg) => void;
  onVote?: (msg: WebMsg, type: VoteAction, vote?: (string | number)[]) => Promise<void>;
  onWordChain?: (msg: WebMsg) => void;
  onToggleCheck?: (msg: WebMsg, index: number, checked: boolean) => void;
  /** 点消息下方的表情回应（再点自己回应过的即取消） */
  onReact?: (msg: WebMsg, symbol: string) => void;
  /** 点回复引用：跳到原消息 */
  onQuote?: (id: number) => void;
  /** 右滑消息：回复 */
  onSwipeReply?: (msg: WebMsg) => void;
  /** 点「(*)条回复」：打开回复线程。不传则只显示条数（如在线程里） */
  onReplies?: (msg: WebMsg) => void;
  onTranslation?: (msg: WebMsg) => void;
  /** 点撤回占位上的"重新编辑" */
  onReEdit?: (id: number) => void;
  /** 点人（群聊里对方的头像、转发消息的原发送人）：打开资料页 */
  onAvatar?: (userid: number) => void;
  /** 点消息上的标注图标：提示标注人 */
  onTagInfo?: (msg: WebMsg) => void;
  /** AI 回复里的操作（停止、确认、卡片、任务） */
  ai?: AiActions;
}

const LIKE = '👍';

const OPENABLE = new Set<WebMsg['body']['kind']>(['image', 'video', 'file', 'record', 'location', 'meeting', 'mergeForward']);

export function bubbleTones(colors: Colors): RowContext['tones'] {
  const base = { link: colors.link, overlay: colors.bubbleOverlay, separator: colors.separator, scrim: colors.mediaScrim, danger: colors.danger };
  return {
    own: { ...base, text: colors.bubbleOutText, muted: colors.bubbleOutMeta, accent: colors.primaryText },
    peer: { ...base, text: colors.bubbleInText, muted: colors.bubbleInMeta, accent: colors.primaryText },
  };
}

/** 系统消息与上一条的间距 */
const SYSTEM_GAP = spacing.md;

/** 文字自带行高留白，时间贴着就行；结尾是整宽色块时要隔开 */
const BLOCK_END = new Set<Block['t']>(['code', 'math', 'table', 'img']);

/** 气泡最后一样东西是不是整宽色块（按钮、投票选项、代码块等） */
function endsWithBlock(msg: WebMsg, ctx: RowContext): boolean {
  if (msg.translation || msg.reactions.length > 0 || msg.replyNum > 0) return false;
  const { body } = msg;
  switch (body.kind) {
    case 'vote':
      return true;
    case 'wordChain':
      return !!ctx.onWordChain;
    case 'rich':
      return !body.long && BLOCK_END.has(body.blocks[body.blocks.length - 1]?.t);
    case 'template':
      return BLOCK_END.has(body.blocks[body.blocks.length - 1]?.t);
    default:
      return false;
  }
}

/** 消息行与上一条的间距（含在行的顶部） */
function rowGap(message: ChatMessage<MsgData>, older?: ChatMessage<MsgData>): number {
  return message.data.msg?.body.kind === 'system' ? SYSTEM_GAP : rowSpacing(message, older);
}

/**
 * 筛选待办时我还没完成的消息 id。单独走 context：换筛选时只有待办图标跟着重画，不必整行重画
 */
export const MyTodosContext = createContext<ReadonlySet<number> | undefined>(undefined);

function TodoMark({ id, done, color, mineColor }: { id: number; done: boolean; color: string; mineColor: string }) {
  const mine = useContext(MyTodosContext)?.has(id);
  return <Icon icon={done ? ListChecks : ListTodo} color={mine ? mineColor : color} size={12} />;
}

export const MessageRow = memo(function MessageRow({ info, ctx }: { info: MessageRenderInfo<MsgData>; ctx: RowContext }) {
  const { message, older, newer } = info;
  const gap = rowGap(message, older);
  // 定位高亮只盖消息本身，上下留出一样的空：取与上一条、下一条间距较小者的一半，碰不到相邻的消息
  const pad = (newer ? Math.min(gap, rowGap(newer, message)) : gap) / 2;
  return (
    <View>
      <RowHighlight style={{ top: gap - pad, bottom: -pad }} />
      <RowContent info={info} ctx={ctx} />
    </View>
  );
});

function RowContent({ info, ctx }: { info: MessageRenderInfo<MsgData>; ctx: RowContext }) {
  const { data } = info.message;
  if (data.msg?.body.kind === 'system') return <SystemRow msg={data.msg} ctx={ctx} />;
  // 发送中、编辑提交中压暗（文件有进度可看，不压暗）；发送中与发出后是同一行，外层不重挂，发出时渐变回来
  const dimmed = data.pending ? data.pending === 'sending' && data.local.kind !== 'file' : data.updating;
  return (
    <Dimmed on={dimmed}>
      {data.pending
        ? <PendingRow info={info} local={data.local} reply={data.reply} failed={data.pending === 'failed'} ctx={ctx} />
        : <MsgRow info={info} msg={data.msg} busy={data.busy} ctx={ctx} />}
    </Dimmed>
  );
}

const DIM_OPACITY = 0.6;
const DIM_TIMING = { duration: 200, easing: Easing.out(Easing.quad) };

function Dimmed({ on, children }: { on: boolean; children: ReactNode }) {
  const opacity = useSharedValue(on ? DIM_OPACITY : 1);
  useEffect(() => {
    opacity.set(withTiming(on ? DIM_OPACITY : 1, DIM_TIMING));
  }, [on, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function userName(ctx: RowContext, userid: number, aiName?: string): string {
  if (userid === -1) return aiName || t('AI 助手');
  return ctx.users[userid]?.nickname ?? '';
}

/** 本地待发送的文本、文件、语音 */
function PendingRow({ info, local, reply, failed, ctx }: {
  info: MessageRenderInfo<MsgData>; local: LocalContent; reply?: ReplyInfo; failed: boolean; ctx: RowContext;
}) {
  const { colors, styles, rowStyles } = ctx;
  const tone = ctx.tones.own;
  const localId = info.message.id;
  const onDiscard = () => ctx.onDiscard(localId);
  const media = local.kind === 'file' && !!local.file.media;
  const metaColor = tone.muted;
  let content: ReactNode;
  if (local.kind === 'text') content = <Text style={[typography.body, { color: colors.bubbleOutText }]}>{local.text}</Text>;
  else if (local.kind === 'record') content = <RecordBody url={local.record.uri} duration={local.record.duration} text="" tone={tone} />;
  else if (media) content = <PendingMedia localId={localId} file={local.file} tone={tone} onDiscard={onDiscard} />;
  else content = <PendingFile localId={localId} file={local.file} tone={tone} onDiscard={onDiscard} />;
  return (
    <>
      <BubbleFrame
        info={info}
        colors={colors}
        styles={styles}
        variant={media ? (reply ? 'media' : 'bare') : undefined}
        onLongPress={ctx.onLongPress && ((row) => ctx.onLongPress?.(info, row))}
      >
        {reply && <View style={[rowStyles.header, media && rowStyles.mediaPad]}><ReplyQuote reply={reply} tone={tone} ctx={ctx} /></View>}
        {content}
        {!media && (
          <View style={rowStyles.meta}>
            <View style={rowStyles.metaTime}>
              <Text style={[typography.caption2, { color: metaColor }]} allowFontScaling={false}>{formatTime(info.message.createdAt)}</Text>
              {/* 发送中先按未读占位（单聊一个勾、群聊空圆环），发出后时间行宽度不跳 */}
              <ReadMark group={ctx.group} percent={0} color={metaColor} />
            </View>
          </View>
        )}
      </BubbleFrame>
      {failed && (
        <TapPressable onPress={() => ctx.onFailed(localId)} style={styles.failedRow} hitSlop={8}>
          <Icon icon={CircleAlert} color={colors.danger} size={14} />
          <Text style={styles.failedText}>{t('发送失败')}</Text>
        </TapPressable>
      )}
    </>
  );
}

/** 系统消息：居中一行，用户名换成成员昵称 */
function SystemRow({ msg, ctx }: { msg: WebMsg; ctx: RowContext }) {
  const { colors, rowStyles } = ctx;
  if (msg.body.kind !== 'system') return null;
  return (
    <View style={rowStyles.system}>
      <Text style={[typography.caption, { color: colors.text3, textAlign: 'center' }]}>
        {msg.body.parts.map((part, index) => (
          <Text key={index} style={part.userid ? { color: colors.text2 } : undefined}>
            {index > 0 ? ' ' : ''}{part.userid ? userName(ctx, part.userid) : part.text}
          </Text>
        ))}
        {msg.reEdit && ctx.onReEdit && (
          <>
            {'  '}
            <InlinePress tint={colors.link} style={{ color: colors.link }} onPress={() => ctx.onReEdit?.(msg.id)}>{t('重新编辑')}</InlinePress>
          </>
        )}
      </Text>
    </View>
  );
}

const READ_HIT_SLOP = 10;
const READ_ICON_SIZE = 14;
const RING_SIZE = 12;
const RING_STROKE = 2;

/** 群聊已读比例的小圆环，全部已读时换成双勾 */
/** 自己消息的已读标记：单聊未读一个勾、已读两个勾；群聊为已读进度圆环 */
function ReadMark({ group, percent, color }: { group: boolean; percent: number; color: string }) {
  if (!group) return <Icon icon={percent > 0 ? CheckCheck : Check} color={color} size={READ_ICON_SIZE} />;
  return <ReadRing percent={percent} color={color} />;
}

function ReadRing({ percent, color }: { percent: number; color: string }) {
  if (percent >= 100) return <Icon icon={CheckCheck} color={color} size={READ_ICON_SIZE} />;
  const center = RING_SIZE / 2;
  const r = center - RING_STROKE / 2;
  const length = 2 * Math.PI * r;
  return (
    <Svg width={RING_SIZE} height={RING_SIZE}>
      <Circle cx={center} cy={center} r={r} stroke={color} strokeOpacity={0.3} strokeWidth={RING_STROKE} fill="none" />
      <Circle
        cx={center}
        cy={center}
        r={r}
        stroke={color}
        strokeWidth={RING_STROKE}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${(length * percent) / 100} ${length}`}
        rotation={-90}
        origin={`${center}, ${center}`}
      />
    </Svg>
  );
}

function MsgRow({ info, msg, busy, ctx }: { info: MessageRenderInfo<MsgData>; msg: WebMsg; busy: boolean; ctx: RowContext }) {
  const { message, older, isOwn } = info;
  const { colors, styles, rowStyles, group, users } = ctx;
  const tone = isOwn ? ctx.tones.own : ctx.tones.peer;
  const { body } = msg;

  const peerInGroup = group && !isOwn;
  const name = userName(ctx, msg.userid, msg.senderName);
  const user = users[msg.userid];
  const avatar = peerInGroup && (
    <UserAvatar uri={user?.userimg} name={name} size={32} />
  );
  const leading = avatar && ctx.onAvatar && msg.userid > 0
    ? <TapPressable hitSlop={4} onPress={() => ctx.onAvatar?.(msg.userid)}>{avatar}</TapPressable>
    : avatar || undefined;
  const showName = peerInGroup && !chained(message, older) && !!name;

  const hasHeader = showName || !!msg.forward || !!msg.reply;
  const hasFooter = msg.reactions.length > 0 || msg.replyNum > 0;
  const meta = (onMedia: boolean, spaced = false) => <Meta msg={msg} own={isOwn} busy={busy} tone={tone} ctx={ctx} onMedia={onMedia} spaced={spaced} />;
  const onLongPress = ctx.onLongPress && ((row: ViewRef, target?: PressTarget) => ctx.onLongPress?.(info, row, target));
  const onPress = ctx.onOpen && (OPENABLE.has(body.kind) || (body.kind === 'rich' && body.long)) ? () => ctx.onOpen?.(msg) : undefined;
  const onSwipe = ctx.onSwipeReply && (() => ctx.onSwipeReply?.(msg));
  // 双击点赞（再双击取消）
  const onDoubleTap = ctx.onReact && (() => ctx.onReact?.(msg, LIKE));
  const gestures = { onLongPress, onSwipe, onDoubleTap };

  // 贴纸：不套气泡，时间浮在下方
  if (isStickerBody(body) && !hasHeader && !hasFooter) {
    return (
      <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} variant="bare" {...gestures}>
        <StickerBody body={body} />
        <View style={rowStyles.stickerMeta}>{meta(true)}</View>
      </BubbleFrame>
    );
  }

  const media = isMediaBody(body);
  const header = hasHeader && (
    <View style={[rowStyles.header, media && rowStyles.mediaPad]}>
      {showName && <Text style={styles.senderName} numberOfLines={1}>{name}</Text>}
      {msg.forward && (
        <TapPressable disabled={!ctx.onAvatar || msg.forward.userid <= 0} hitSlop={4} onPress={() => msg.forward && ctx.onAvatar?.(msg.forward.userid)} style={rowStyles.forward}>
          <Icon icon={Forward} color={tone.muted} size={14} />
          <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={1}>{userName(ctx, msg.forward.userid)}</Text>
        </TapPressable>
      )}
      {msg.reply && <ReplyQuote reply={msg.reply} tone={tone} ctx={ctx} />}
    </View>
  );
  const footer = hasFooter && (
    <View style={[rowStyles.footer, media && rowStyles.mediaPad]}>
      {msg.replyNum > 0 && (
        <TapPressable
          disabled={!ctx.onReplies}
          hitSlop={8}
          onPress={() => ctx.onReplies?.(msg)}
          style={({ pressed }) => [rowStyles.replyNum, pressed && rowStyles.pressed]}
        >
          <Icon icon={MessageSquareText} color={tone.accent} size={14} />
          <Text style={[typography.caption, { color: tone.accent }]}>{t('(*)条回复', msg.replyNum)}</Text>
        </TapPressable>
      )}
      {msg.reactions.length > 0 && (
        <View style={rowStyles.reactions}>
          {msg.reactions.map((reaction) => (
            <TapPressable
              key={reaction.symbol}
              disabled={!ctx.onReact}
              onPress={() => ctx.onReact?.(msg, reaction.symbol)}
              onLongPress={() => ctx.onReactionUsers?.(msg, reaction.symbol)}
              hitSlop={{ top: 11, bottom: 11 }}
              style={({ pressed }) => [rowStyles.reaction, { backgroundColor: reaction.mine ? tone.accent : tone.overlay }, pressed && rowStyles.pressed]}
            >
              <Text style={rowStyles.reactionSymbol} allowFontScaling={false}>{reaction.symbol}</Text>
              <Text style={[typography.caption2, { color: reaction.mine ? colors.surface : tone.text }]}>{reaction.count}</Text>
            </TapPressable>
          ))}
        </View>
      )}
    </View>
  );

  if (media) {
    // 没有底部内容时时间浮在图片上，否则放在底部内容的右下角；只有图片时不套气泡底色
    return (
      <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} variant={hasHeader || hasFooter ? 'media' : 'bare'} onPress={onPress} {...gestures}>
        {header}
        <MediaBody body={body} tone={tone} overlay={!hasFooter && <View style={rowStyles.mediaMeta}>{meta(true)}</View>} />
        {footer}
        {hasFooter && <View style={rowStyles.mediaPad}>{meta(false)}</View>}
      </BubbleFrame>
    );
  }

  return (
    <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} fill={body.kind === 'ai' && isWideAi(body)} onPress={onPress} {...gestures}>
      {header}
      {body.kind === 'ai'
        ? <AiBodyView msgId={msg.id} body={body} tone={tone} colors={colors} users={users} handlers={ctx.handlers} actions={ctx.ai} />
        : (
          <MessageBody
            body={body}
            msgId={msg.id}
            tone={tone}
            users={users}
            handlers={ctx.onToggleCheck && isOwn && body.kind === 'rich' ? { ...ctx.handlers, onToggleCheck: (index, checked) => ctx.onToggleCheck?.(msg, index, checked) } : ctx.handlers}
            unplayed={msg.unplayed}
            onVote={ctx.onVote && ((type, vote) => ctx.onVote!(msg, type, vote))}
            onWordChain={ctx.onWordChain && (() => ctx.onWordChain?.(msg))}
          />
        )}
      {msg.translation && <Translation translation={msg.translation} tone={tone} ctx={ctx} onPress={ctx.onTranslation && (() => ctx.onTranslation?.(msg))} />}
      {footer}
      {meta(false, endsWithBlock(msg, ctx))}
    </BubbleFrame>
  );
}

function ReplyQuote({ reply, tone, ctx }: { reply: ReplyInfo; tone: BubbleTone; ctx: RowContext }) {
  const { rowStyles, onQuote } = ctx;
  return (
    <TapPressable
      disabled={!onQuote}
      onPress={() => onQuote?.(reply.id)}
      style={({ pressed }) => [rowStyles.reply, { backgroundColor: tone.overlay, borderLeftColor: tone.accent }, pressed && rowStyles.pressed]}
    >
      <View style={rowStyles.replyText}>
        <Text style={[typography.caption, rowStyles.replyName, { color: tone.accent }]} numberOfLines={1}>
          {userName(ctx, reply.userid, reply.name)}
        </Text>
        <Text style={[typography.footnote, { color: tone.text }]} numberOfLines={1}>{reply.text}</Text>
      </View>
      {!!reply.thumb && <Image source={reply.thumb} style={rowStyles.replyThumb} contentFit="cover" recyclingKey={reply.thumb} />}
    </TapPressable>
  );
}

/** 译文：分隔线中间是目标语言，点它换语言、重新翻译或隐藏 */
function Translation({ translation, tone, ctx, onPress }: {
  translation: NonNullable<WebMsg['translation']>; tone: BubbleTone; ctx: RowContext; onPress?: () => void;
}) {
  const { rowStyles } = ctx;
  const line = <View style={[rowStyles.translationLine, { backgroundColor: tone.muted }]} />;
  return (
    <View style={rowStyles.translation}>
      <TapPressable style={rowStyles.translationLabel} onPress={onPress} disabled={!onPress} hitSlop={8}>
        {line}
        <View style={rowStyles.translationName}>
          <Text style={[typography.caption2, { color: tone.muted }]} numberOfLines={1}>{translation.label}</Text>
          {onPress && <Icon icon={ChevronDown} color={tone.muted} size={12} />}
        </View>
        {line}
      </TapPressable>
      <Text style={[typography.body, { color: tone.text }]}>{translation.text}</Text>
    </View>
  );
}

/** 时间行（与网页同序）：转文字或翻译中、标注、待办、已编辑、时间、已读状态；onMedia 时为图片上的浮层样式 */
function Meta({ msg, own, busy, tone, ctx, onMedia, spaced }: {
  msg: WebMsg; own: boolean; busy: boolean; tone: BubbleTone; ctx: RowContext; onMedia: boolean;
  /** 紧跟整宽色块，与它隔开气泡内边距那么远 */
  spaced: boolean;
}) {
  const { rowStyles } = ctx;
  const color = onMedia ? '#FFFFFF' : tone.muted;
  let read: ReactNode = null;
  if (own && !ctx.group) read = <ReadMark group={false} percent={msg.readPercent ?? 0} color={color} />;
  if (own && ctx.group) {
    read = (
      <TapPressable disabled={!ctx.onReadList} hitSlop={READ_HIT_SLOP} onPress={() => ctx.onReadList?.(msg)}>
        <ReadMark group percent={msg.readPercent ?? 0} color={color} />
      </TapPressable>
    );
  }
  return (
    <View style={[rowStyles.meta, spaced && rowStyles.metaSpaced, onMedia && [rowStyles.metaOnMedia, { backgroundColor: tone.scrim }]]}>
      {busy && <ActivityIndicator size="small" color={color} style={rowStyles.busy} />}
      {!!msg.tag && (
        <TapPressable disabled={!ctx.onTagInfo} hitSlop={READ_HIT_SLOP} onPress={() => ctx.onTagInfo?.(msg)}>
          <Icon icon={Bookmark} color={color} size={12} />
        </TapPressable>
      )}
      {!!msg.todo && (
        <TapPressable disabled={!ctx.onTodoList} hitSlop={READ_HIT_SLOP} onPress={() => ctx.onTodoList?.(msg)}>
          <TodoMark id={msg.id} done={msg.todo === 'done'} color={color} mineColor={ctx.colors.warning} />
        </TapPressable>
      )}
      {msg.modified && <Icon icon={Pencil} color={color} size={12} />}
      <View style={rowStyles.metaTime}>
        <Text style={[typography.caption2, { color }]} allowFontScaling={false}>{formatTime(msg.createdAt)}</Text>
        {read}
      </View>
    </View>
  );
}

export type RowStyles = ReturnType<typeof createRowStyles>;

export function createRowStyles() {
  return StyleSheet.create({
    /** 发送中、编辑提交中 */
    system: { alignSelf: 'center', maxWidth: '80%', marginTop: SYSTEM_GAP, paddingHorizontal: spacing.page },
    header: { gap: spacing.xs, marginBottom: spacing.xs },
    mediaPad: { paddingHorizontal: spacing.sm, paddingTop: spacing.xs },
    forward: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs },
    reply: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderLeftWidth: 3, borderRadius: radius.bubbleTight, paddingLeft: spacing.sm, paddingRight: spacing.xs, paddingVertical: spacing.xs },
    replyText: { flexShrink: 1, flexGrow: 1 },
    replyName: { fontWeight: '600' },
    replyThumb: { width: 36, height: 36, borderRadius: radius.bubbleTight },
    footer: { gap: spacing.xs, marginTop: spacing.xs },
    replyNum: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start' },
    reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    reaction: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 26, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
    reactionSymbol: { fontSize: 14 },
    pressed: { opacity: 0.5 },
    /** 数字尺寸只有 Android 支持，缩小 small 放进时间行 */
    busy: { width: 12, height: 12, transform: [{ scale: 0.6 }] },
    translation: { gap: spacing.xs, marginTop: spacing.sm },
    translationLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    /** 语言名与尖角贴近，与两侧分隔线留开 */
    translationName: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 2 },
    translationLine: { flex: 1, minWidth: spacing.md, height: StyleSheet.hairlineWidth, opacity: 0.5 },
    meta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 6, marginTop: 2 },
    metaSpaced: { marginTop: spacing.sm },
    /** 时间与已读状态贴近一些，算一组 */
    metaTime: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    metaOnMedia: { borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 2, marginTop: 0 },
    mediaMeta: { position: 'absolute', right: spacing.sm, bottom: spacing.sm },
    stickerMeta: { marginTop: spacing.xs },
  });
}
