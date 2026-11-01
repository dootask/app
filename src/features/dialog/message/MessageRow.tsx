import { Image } from 'expo-image';
import type { LucideIcon } from 'lucide-react-native';
import { Bookmark, Check, CheckCheck, Forward, ListChecks, ListTodo, MessageSquareText, Pencil, RotateCw } from 'lucide-react-native';
import { memo, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { MessageRenderInfo } from '../../../../packages/chat-ui/src';
import { Avatar, userAvatarColor } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { avatarColors, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import { formatTime, type ChatStyles, type ViewRef, BubbleFrame } from '../parts';
import type { LocalContent, MsgData } from '../useDialogSession';
import { BODY_TEXTS, isMediaBody, isStickerBody, MediaBody, MessageBody, RecordBody, StickerBody } from './MessageBody';
import { PendingFile, PendingMedia } from './PendingBody';
import type { BubbleTone, RichHandlers } from './RichText';
import type { ReplyInfo, WebMsg, WebUser } from './types';

export const ROW_TEXTS = [...BODY_TEXTS, '发送失败，点击重试', '(*)条回复', 'AI 助手'] as const;

export interface RowContext {
  colors: Colors;
  styles: ChatStyles;
  rowStyles: RowStyles;
  tones: { own: BubbleTone; peer: BubbleTone };
  group: boolean;
  users: Record<number, WebUser>;
  handlers: RichHandlers;
  onResend: (localId: string) => void;
  /** 取消上传中的文件，或丢弃发送失败的消息 */
  onDiscard: (localId: string) => void;
  /** 长按消息气泡；row 为整行的视图（用于量位置）。不传则不响应长按（如菜单里浮起的那条） */
  onLongPress?: (info: MessageRenderInfo<MsgData>, row: ViewRef) => void;
  /** 点图片、视频、文件、语音消息 */
  onOpen?: (msg: WebMsg) => void;
  /** 点消息下方的表情回应（再点自己回应过的即取消） */
  onReact?: (msg: WebMsg, symbol: string) => void;
  /** 点回复引用：跳到原消息 */
  onQuote?: (id: number) => void;
}

const OPENABLE = new Set<WebMsg['body']['kind']>(['image', 'video', 'file', 'record']);

export function bubbleTones(colors: Colors): RowContext['tones'] {
  const base = { link: colors.link, overlay: colors.bubbleOverlay, separator: colors.separator, scrim: colors.mediaScrim };
  return {
    own: { ...base, text: colors.bubbleOutText, muted: colors.bubbleOutMeta, accent: colors.primaryText },
    peer: { ...base, text: colors.bubbleInText, muted: colors.bubbleInMeta, accent: colors.primaryText },
  };
}

export const MessageRow = memo(function MessageRow({ info, ctx }: { info: MessageRenderInfo<MsgData>; ctx: RowContext }) {
  const { data } = info.message;
  const { rowStyles } = ctx;
  if (data.pending) return <PendingRow info={info} local={data.local} reply={data.reply} failed={data.pending === 'failed'} ctx={ctx} />;
  if (data.msg.body.kind === 'system') return <SystemRow msg={data.msg} ctx={ctx} />;
  return (
    <View style={data.updating && rowStyles.updating}>
      <MsgRow info={info} msg={data.msg} busy={data.busy} ctx={ctx} />
    </View>
  );
});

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
  const time = <Text style={[typography.caption2, { color: colors.bubbleOutMeta }]}>{formatTime(info.message.createdAt)}</Text>;
  let content: ReactNode;
  if (local.kind === 'text') content = <Text style={[typography.body, { color: colors.bubbleOutText }]}>{local.text}</Text>;
  else if (local.kind === 'record') content = <RecordBody url={local.record.uri} duration={local.record.duration} text="" tone={tone} />;
  else if (media) content = <PendingMedia localId={localId} file={local.file} tone={tone} onDiscard={onDiscard} />;
  else content = <PendingFile localId={localId} file={local.file} tone={tone} onDiscard={onDiscard} />;
  return (
    // 文件有进度可看，不整体压暗
    <View style={!failed && local.kind !== 'file' && rowStyles.updating}>
      <BubbleFrame info={info} colors={colors} styles={styles} variant={media ? 'media' : undefined}>
        {reply && <View style={[rowStyles.header, media && rowStyles.mediaPad]}><ReplyQuote reply={reply} tone={tone} ctx={ctx} /></View>}
        {content}
        {!media && <View style={rowStyles.meta}>{time}</View>}
      </BubbleFrame>
      {failed && (
        <Pressable onPress={() => ctx.onResend(localId)} style={styles.failedRow} hitSlop={8}>
          <Icon icon={RotateCw} color={colors.danger} size={14} />
          <Text style={styles.failedText}>{t('发送失败，点击重试')}</Text>
        </Pressable>
      )}
    </View>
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
      </Text>
    </View>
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
  const leading = peerInGroup
    ? (
      <Avatar
        key={user?.userimg}
        uri={user?.userimg}
        name={name}
        color={msg.userid === -1 ? avatarColors.bot : userAvatarColor(msg.userid)}
        size={32}
      />
    )
    : undefined;
  const showName = peerInGroup && older?.authorId !== message.authorId && !!name;

  const hasHeader = showName || !!msg.forward || !!msg.reply;
  const hasFooter = msg.reactions.length > 0 || msg.replyNum > 0;
  const meta = (onMedia: boolean) => <Meta msg={msg} own={isOwn} busy={busy} tone={tone} ctx={ctx} onMedia={onMedia} />;
  const onLongPress = ctx.onLongPress && ((row: ViewRef) => ctx.onLongPress?.(info, row));
  const onPress = ctx.onOpen && OPENABLE.has(body.kind) ? () => ctx.onOpen?.(msg) : undefined;

  // 贴纸：不套气泡，时间浮在下方
  if (isStickerBody(body) && !hasHeader && !hasFooter) {
    return (
      <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} variant="bare" onLongPress={onLongPress}>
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
        <View style={rowStyles.forward}>
          <Icon icon={Forward} color={tone.muted} size={14} />
          <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={1}>{userName(ctx, msg.forward.userid)}</Text>
        </View>
      )}
      {msg.reply && <ReplyQuote reply={msg.reply} tone={tone} ctx={ctx} />}
    </View>
  );
  const footer = hasFooter && (
    <View style={[rowStyles.footer, media && rowStyles.mediaPad]}>
      {msg.replyNum > 0 && (
        <View style={rowStyles.replyNum}>
          <Icon icon={MessageSquareText} color={tone.accent} size={14} />
          <Text style={[typography.caption, { color: tone.accent }]}>{t('(*)条回复', msg.replyNum)}</Text>
        </View>
      )}
      {msg.reactions.length > 0 && (
        <View style={rowStyles.reactions}>
          {msg.reactions.map((reaction) => (
            <Pressable
              key={reaction.symbol}
              disabled={!ctx.onReact}
              onPress={() => ctx.onReact?.(msg, reaction.symbol)}
              hitSlop={{ top: 11, bottom: 11 }}
              style={({ pressed }) => [rowStyles.reaction, { backgroundColor: reaction.mine ? tone.accent : tone.overlay }, pressed && rowStyles.pressed]}
            >
              <Text style={rowStyles.reactionSymbol} allowFontScaling={false}>{reaction.symbol}</Text>
              <Text style={[typography.caption2, { color: reaction.mine ? colors.surface : tone.text }]}>{reaction.count}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );

  if (media) {
    // 没有底部内容时时间浮在图片上，否则放在底部内容的右下角
    return (
      <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} variant="media" onPress={onPress} onLongPress={onLongPress}>
        {header}
        <MediaBody body={body} tone={tone} overlay={!hasFooter && <View style={rowStyles.mediaMeta}>{meta(true)}</View>} />
        {footer}
        {hasFooter && <View style={rowStyles.mediaPad}>{meta(false)}</View>}
      </BubbleFrame>
    );
  }

  return (
    <BubbleFrame info={info} colors={colors} styles={styles} leading={leading} onPress={onPress} onLongPress={onLongPress}>
      {header}
      <MessageBody body={body} tone={tone} users={users} handlers={ctx.handlers} />
      {msg.translation && <Translation translation={msg.translation} tone={tone} ctx={ctx} />}
      {footer}
      {meta(false)}
    </BubbleFrame>
  );
}

function ReplyQuote({ reply, tone, ctx }: { reply: ReplyInfo; tone: BubbleTone; ctx: RowContext }) {
  const { rowStyles, onQuote } = ctx;
  return (
    <Pressable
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
    </Pressable>
  );
}

/** 译文：分隔线中间是目标语言 */
function Translation({ translation, tone, ctx }: { translation: NonNullable<WebMsg['translation']>; tone: BubbleTone; ctx: RowContext }) {
  const { rowStyles } = ctx;
  const line = <View style={[rowStyles.translationLine, { backgroundColor: tone.separator }]} />;
  return (
    <View style={rowStyles.translation}>
      <View style={rowStyles.translationLabel}>
        {line}
        <Text style={[typography.caption2, { color: tone.muted }]} numberOfLines={1}>{translation.label}</Text>
        {line}
      </View>
      <Text style={[typography.body, { color: tone.text }]}>{translation.text}</Text>
    </View>
  );
}

/** 时间行：转文字或翻译中、已编辑、标注、待办、时间、已读状态；onMedia 时为图片上的浮层样式 */
function Meta({ msg, own, busy, tone, ctx, onMedia }: {
  msg: WebMsg; own: boolean; busy: boolean; tone: BubbleTone; ctx: RowContext; onMedia: boolean;
}) {
  const { rowStyles } = ctx;
  const color = onMedia ? '#FFFFFF' : tone.muted;
  const icons: LucideIcon[] = [];
  if (msg.modified) icons.push(Pencil);
  if (msg.tag) icons.push(Bookmark);
  if (msg.todo) icons.push(msg.todo === 'done' ? ListChecks : ListTodo);
  let read: ReactNode = null;
  if (own) read = <Icon icon={(msg.readPercent ?? 0) > 0 ? CheckCheck : Check} color={color} size={14} />;
  return (
    <View style={[rowStyles.meta, onMedia && [rowStyles.metaOnMedia, { backgroundColor: tone.scrim }]]}>
      {busy && <ActivityIndicator size="small" color={color} style={rowStyles.busy} />}
      {icons.map((icon, index) => <Icon key={index} icon={icon} color={color} size={12} />)}
      <Text style={[typography.caption2, { color }]} allowFontScaling={false}>{formatTime(msg.createdAt)}</Text>
      {read}
    </View>
  );
}

export type RowStyles = ReturnType<typeof createRowStyles>;

export function createRowStyles() {
  return StyleSheet.create({
    /** 发送中、编辑提交中 */
    updating: { opacity: 0.6 },
    system: { alignSelf: 'center', maxWidth: '80%', marginTop: spacing.md, paddingHorizontal: spacing.page },
    header: { gap: spacing.xs, marginBottom: spacing.xs },
    mediaPad: { paddingHorizontal: spacing.sm, paddingTop: spacing.xs },
    forward: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    reply: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderLeftWidth: 3, borderRadius: radius.bubbleTight, paddingLeft: spacing.sm, paddingRight: spacing.xs, paddingVertical: spacing.xs },
    replyText: { flexShrink: 1, flexGrow: 1 },
    replyName: { fontWeight: '600' },
    replyThumb: { width: 36, height: 36, borderRadius: radius.bubbleTight },
    footer: { gap: spacing.xs, marginTop: spacing.xs },
    replyNum: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    reaction: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 26, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
    reactionSymbol: { fontSize: 14 },
    pressed: { opacity: 0.5 },
    /** 数字尺寸只有 Android 支持，缩小 small 放进时间行 */
    busy: { width: 12, height: 12, transform: [{ scale: 0.6 }] },
    translation: { gap: spacing.xs, marginTop: spacing.sm },
    translationLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    translationLine: { flex: 1, height: StyleSheet.hairlineWidth },
    meta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 3, marginTop: 2 },
    metaOnMedia: { borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 2, marginTop: 0 },
    mediaMeta: { position: 'absolute', right: spacing.sm, bottom: spacing.sm },
    stickerMeta: { marginTop: spacing.xs },
  });
}
