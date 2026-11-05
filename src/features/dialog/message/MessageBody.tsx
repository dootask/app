import { Image } from 'expo-image';
import type { LucideIcon } from 'lucide-react-native';
import {
  File, FileArchive, FileCode, FileImage, FileMusic, FileSpreadsheet, FileText, FileVideoCamera, MapPin, Pause, Play,
  Presentation, Video, X,
} from 'lucide-react-native';
import { useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { useKeepTop } from '../../../../packages/chat-ui/src';
import { UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { TapPressable } from '../../../ui/TapPressable';
import { t } from '../../../ui/i18n';
import { tileColors, radius, spacing, typography } from '../../../ui/tokens';
import { useDownloadProgress } from '../fileActions';
import { fitSize, MEDIA_BOX, STICKER_BOX } from './media';
import { RichBlocks, RICH_TEXTS, type BubbleTone, type RichHandlers } from './RichText';
import type { AiBody, MsgBody, WebUser } from './types';
import { useVoiceProgress } from './voice';
import { VOTE_TEXTS, VoteBody, type VoteHandler } from './VoteBody';

export const BODY_TEXTS = [
  ...RICH_TEXTS, ...VOTE_TEXTS, '接龙', '展开', '参与接龙', '[example_label].例', '共(*)条消息', '会议已结束', '进行中', '加入会议', '创建人', '频道ID', '未知的消息', '此消息已经过期', '查看全文',
] as const;

/** 接龙名单超过多少条时收起，收起时留几条（与网页一致） */
const WORD_CHAIN_FOLD = 4;
const WORD_CHAIN_FOLD_SHOW = 2;

/** 不套文字气泡、内容铺满气泡的消息体 */
export function isMediaBody(body: MsgBody): body is Extract<MsgBody, { kind: 'image' | 'video' }> {
  return body.kind === 'image' || body.kind === 'video';
}

export function isStickerBody(body: MsgBody): body is Extract<MsgBody, { kind: 'rich' }> {
  return body.kind === 'rich' && !!body.sticker;
}

/** 图片、视频：按比例占位，图片晚到不改变高度 */
export function MediaBody({ body, tone, overlay, maxBox = MEDIA_BOX }: {
  body: Extract<MsgBody, { kind: 'image' | 'video' }>; tone: BubbleTone; overlay?: React.ReactNode;
  /** 最大显示框，默认同会话页 */
  maxBox?: { width: number; height: number };
}) {
  const box = fitSize(body.width, body.height, maxBox);
  return (
    <View style={[box, styles.media, { backgroundColor: tone.overlay }]}>
      <Image source={body.src} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={body.src} cachePolicy="memory-disk" transition={150} />
      {body.kind === 'video' && (
        <View style={styles.playWrap}>
          <View style={[styles.play, { backgroundColor: tone.scrim }]}><Icon icon={Play} color="#FFFFFF" size={22} /></View>
        </View>
      )}
      {overlay}
    </View>
  );
}

export function StickerBody({ body }: { body: Extract<MsgBody, { kind: 'rich' }> }) {
  const img = body.blocks[0];
  if (img?.t !== 'img') return null;
  return <Image source={img.src} style={fitSize(img.width, img.height, STICKER_BOX)} contentFit="contain" recyclingKey={img.src} />;
}

/**
 * 文字气泡里的消息体（AI 回复另见 ai/AiBody）
 */
export function MessageBody({ body, msgId, tone, users, handlers, unplayed, onVote, onWordChain }: {
  body: Exclude<MsgBody, AiBody>;
  /** 所属消息（文件消息据此显示下载进度） */
  msgId?: number;
  tone: BubbleTone; users: Record<number, WebUser>; handlers?: RichHandlers; unplayed?: boolean;
  onVote?: VoteHandler;
  onWordChain?: () => void;
}) {
  switch (body.kind) {
    case 'rich':
      return (
        <>
          <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />
          {body.long && <Text style={[typography.footnote, styles.more, { color: tone.link }]}>{t('查看全文')}</Text>}
        </>
      );
    case 'typing':
      return <TypingDots color={tone.muted} />;
    case 'expired':
      return <Text style={[typography.body, styles.italic, { color: tone.muted }]}>{t('此消息已经过期')}</Text>;
    case 'image':
    case 'video':
      return <MediaBody body={body} tone={tone} />;
    case 'file':
      return msgId === undefined
        ? <FileCard name={body.name} ext={body.ext} size={body.size} tone={tone} />
        : <DownloadableFile msgId={msgId} body={body} tone={tone} />;
    case 'record':
      return <RecordBody url={body.url} duration={body.duration} text={body.text} tone={tone} unplayed={unplayed} />;
    case 'location':
      return <IconCard icon={MapPin} color={tileColors.location} title={body.title} subtitle={body.address} tone={tone} />;
    case 'meeting':
      return <MeetingBody body={body} tone={tone} users={users} />;
    case 'vote':
      return <VoteBody body={body} tone={tone} users={users} handlers={handlers} onVote={onVote} />;
    case 'wordChain':
      return <WordChainBody body={body} tone={tone} handlers={handlers} onWordChain={onWordChain} />;
    case 'mergeForward':
      return (
        <View style={[styles.cardGap, styles.minCard]}>
          <Text style={[typography.callout, styles.bold, { color: tone.text }]} numberOfLines={1}>{body.title}</Text>
          <View>
            {body.lines.map((line, index) => (
              <Text key={index} style={[typography.footnote, { color: tone.muted }]} numberOfLines={1}>
                {users[line.userid]?.nickname ?? ''}: {line.text}
              </Text>
            ))}
          </View>
          <View style={[styles.divider, { backgroundColor: tone.separator }]} />
          <Text style={[typography.caption, { color: tone.muted }]}>{t('共(*)条消息', body.count)}</Text>
        </View>
      );
    case 'template':
      return <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />;
    case 'system':
    case 'unknown':
      return <Text style={[typography.body, styles.italic, { color: tone.muted }]}>{t('未知的消息')}</Text>;
  }
}

/** 接龙名单较长时先收起中间，点开看全部 */
function WordChainBody({ body, tone, handlers, onWordChain }: {
  body: Extract<MsgBody, { kind: 'wordChain' }>; tone: BubbleTone; handlers?: RichHandlers; onWordChain?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { ref: cardRef, expect, settle } = useKeepTop();
  useLayoutEffect(() => settle(), [settle, expanded]);
  const fold = !expanded && body.entries.length > WORD_CHAIN_FOLD;
  return (
    <View ref={cardRef} style={[styles.cardGap, styles.minCard]}>
      <CardLabel tone={tone} text={t('接龙')} />
      <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />
      {!!body.example && <Text style={[typography.subhead, { color: tone.muted }]}>{t('[example_label].例')} {body.example}</Text>}
      {(fold ? body.entries.slice(0, WORD_CHAIN_FOLD_SHOW) : body.entries).map((entry, index) => (
        <Text key={index} style={[typography.subhead, { color: tone.text }]}>{index + 1}. {entry}</Text>
      ))}
      {fold && (
        <Text
          onPress={() => {
            expect();
            setExpanded(true);
          }}
          style={[typography.subhead, { color: tone.link }]}>...{t('展开')}...</Text>
      )}
      {!!onWordChain && (
        <TapPressable onPress={onWordChain} style={({ pressed }) => [styles.chainButton, { backgroundColor: tone.overlay }, pressed && { opacity: 0.7 }]}>
          <Text style={[typography.subhead, { color: tone.text }]}>{t('参与接龙')}</Text>
        </TapPressable>
      )}
    </View>
  );
}

function CardLabel({ icon, text, tone }: { icon?: LucideIcon; text: string; tone: BubbleTone }) {
  return (
    <View style={styles.cardLabel}>
      {icon && <Icon icon={icon} color={tone.accent} size={14} />}
      <Text style={[typography.caption, { color: tone.accent }]}>{text}</Text>
    </View>
  );
}

/** 左侧色块图标 + 标题 / 副标题（文件、位置、会议） */
/** 文件消息：点了下载后用系统打开；下载中图标变成取消、图标底色自下而上填充表示进度，气泡尺寸不变 */
function DownloadableFile({ msgId, body, tone }: { msgId: number; body: Extract<MsgBody, { kind: 'file' }>; tone: BubbleTone }) {
  const progress = useDownloadProgress(msgId);
  if (progress === null) return <FileCard name={body.name} ext={body.ext} size={body.size} tone={tone} />;
  const [color] = fileKind(body.ext);
  return (
    <IconCard
      icon={X}
      color={color}
      progress={progress}
      title={body.name}
      subtitle={`${formatBytes(body.size * progress)} / ${formatBytes(body.size)}`}
      tone={tone}
    />
  );
}

function IconCard({ icon, color, title, subtitle, tone, progress }: {
  icon: LucideIcon; color: string; title: string; subtitle?: string; tone: BubbleTone;
  /** 下载进度（0–1），在图标底色上自下而上填充 */
  progress?: number;
}) {
  return (
    <View style={[styles.iconCard, styles.minCard]}>
      <View style={[styles.iconTile, { backgroundColor: color }]}>
        {progress !== undefined && <View style={[styles.tileFill, { height: `${progress * 100}%` }]} />}
        <Icon icon={icon} color="#FFFFFF" size={22} />
      </View>
      <View style={styles.iconCardText}>
        <Text style={[typography.callout, { color: tone.text }]} numberOfLines={2}>{title}</Text>
        {!!subtitle && <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={2}>{subtitle}</Text>}
      </View>
    </View>
  );
}

/** 频道 ID 按 3 3 5 分段，方便念给别人（与网页一致） */
const channelId = (id: string) => id.replace(/^(.{3})(.{3})(.*)$/, '$1 $2 $3');

/** 会议：主题与状态，下面创建人、频道 ID 各一行；进行中再给个「加入会议」按钮（点整个气泡加入） */
function MeetingBody({ body, tone, users }: {
  body: Extract<MsgBody, { kind: 'meeting' }>; tone: BubbleTone; users: Record<number, WebUser>;
}) {
  const creator = users[body.creatorId];
  return (
    <View style={[styles.cardGap, styles.meetingCard]}>
      <IconCard
        icon={Video}
        color={body.ended ? tileColors.other : tileColors.meeting}
        title={body.name}
        subtitle={t(body.ended ? '会议已结束' : '进行中')}
        tone={tone}
      />
      <View style={[styles.meetingRow, styles.meetingSection]}>
        <Text style={[typography.footnote, { color: tone.muted }]}>{t('创建人')}</Text>
        <View style={styles.meetingCreator}>
          <UserAvatar userid={body.creatorId} uri={creator?.userimg} name={creator?.nickname ?? ''} size={20} />
          <Text style={[typography.footnote, styles.meetingName, { color: tone.text }]} numberOfLines={1}>{creator?.nickname ?? ''}</Text>
        </View>
      </View>
      <View style={styles.meetingRow}>
        <Text style={[typography.footnote, { color: tone.muted }]}>{t('频道ID')}</Text>
        <Text style={[typography.footnote, styles.meetingId, { color: tone.text }]}>{channelId(body.meetingId)}</Text>
      </View>
      {!body.ended && (
        <View style={[styles.meetingJoin, styles.meetingSection, { backgroundColor: tone.overlay }]}>
          <Text style={[typography.subhead, styles.meetingJoinText, { color: tone.text }]}>{t('加入会议')}</Text>
        </View>
      )}
    </View>
  );
}

const FILE_KINDS: [keyof typeof tileColors, LucideIcon, string[]][] = [
  ['pdf', FileText, ['pdf']],
  ['doc', FileText, ['doc', 'docx', 'wps', 'txt', 'md', 'rtf', 'pages']],
  ['sheet', FileSpreadsheet, ['xls', 'xlsx', 'csv', 'et', 'numbers']],
  ['slide', Presentation, ['ppt', 'pptx', 'dps', 'key']],
  ['archive', FileArchive, ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']],
  ['image', FileImage, ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'psd']],
  ['video', FileVideoCamera, ['mp4', 'mov', 'avi', 'mkv', 'webm', 'flv', 'wmv']],
  ['audio', FileMusic, ['mp3', 'wav', 'm4a', 'aac', 'amr', 'flac', 'ogg']],
  ['code', FileCode, ['js', 'ts', 'json', 'php', 'py', 'java', 'go', 'html', 'css', 'sh', 'xml', 'yml', 'yaml', 'sql', 'c', 'cpp', 'swift', 'kt']],
];

export function fileKind(ext: string): [string, LucideIcon] {
  const found = FILE_KINDS.find(([, , exts]) => exts.includes(ext));
  return found ? [tileColors[found[0]], found[1]] : [tileColors.other, File];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function FileCard({ name, ext, size, tone }: { name: string; ext: string; size: number; tone: BubbleTone }) {
  const [color, icon] = fileKind(ext);
  return <IconCard icon={icon} color={color} title={name} subtitle={formatBytes(size)} tone={tone} />;
}

export function formatSeconds(seconds: number): string {
  return seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}″`;
}

/** 语音：宽度随时长增长，点气泡播放 / 停止，播放时进度条走动、时间显示剩余；转写文字在下方；没播放过的时间后有红点 */
export function RecordBody({ url, duration, text, tone, unplayed }: {
  url: string; duration: number; text: string; tone: BubbleTone; unplayed?: boolean;
}) {
  const progress = useVoiceProgress(url);
  const seconds = Math.max(1, Math.round(duration / 1000));
  const shown = progress === null ? seconds : Math.max(0, Math.ceil(seconds * (1 - progress)));
  return (
    <View style={styles.cardGap}>
      <View style={[styles.record, { width: 112 + Math.min(120, seconds * 3) }]}>
        <View style={[styles.recordPlay, { backgroundColor: tone.accent }]}>
          <Icon icon={progress === null ? Play : Pause} color="#FFFFFF" size={16} />
        </View>
        <View style={[styles.recordTrack, { backgroundColor: tone.overlay }]}>
          <View style={[styles.recordFill, { width: `${(progress ?? 0) * 100}%`, backgroundColor: tone.accent }]} />
        </View>
        <Text style={[typography.subhead, styles.recordTime, { color: tone.muted }]}>{formatSeconds(shown)}</Text>
        {unplayed && progress === null && <View style={[styles.recordDot, { backgroundColor: tone.danger }]} />}
      </View>
      {!!text && (
        <>
          <View style={[styles.divider, { backgroundColor: tone.separator }]} />
          <Text style={[typography.body, { color: tone.text }]}>{text}</Text>
        </>
      )}
    </View>
  );
}

/** AI 回复还没有内容时的三个跳动点 */
function TypingDots({ color }: { color: string }) {
  return (
    <View style={styles.typing}>
      {[0, 1, 2].map((i) => <Dot key={i} index={i} color={color} />)}
    </View>
  );
}

function Dot({ index, color }: { index: number; color: string }) {
  const opacity = useSharedValue(0.3);
  useEffect(() => {
    opacity.value = withDelay(index * 160, withRepeat(withSequence(withTiming(1, { duration: 360 }), withTiming(0.3, { duration: 360 })), -1));
  }, [index, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  media: { borderRadius: radius.bubble - spacing.xs, overflow: 'hidden' },
  playWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  play: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  cardGap: { gap: spacing.sm },
  minCard: { minWidth: 200 },
  bold: { fontWeight: '600' },
  more: { marginTop: spacing.sm },
  italic: { fontStyle: 'italic' },
  cardLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  chainButton: { alignItems: 'center', justifyContent: 'center', minHeight: 38, borderRadius: radius.block },
  divider: { height: StyleSheet.hairlineWidth },
  iconCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconTile: { width: 44, height: 44, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  iconCardText: { flexShrink: 1, gap: 2 },
  meetingCard: { minWidth: 240 },
  meetingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 20 },
  /** 创建人、加入按钮各自与上一块拉开一点 */
  meetingSection: { marginTop: spacing.xs },
  meetingCreator: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  meetingName: { flexShrink: 1 },
  meetingId: { fontVariant: ['tabular-nums'] },
  meetingJoin: { alignItems: 'center', justifyContent: 'center', minHeight: 36, borderRadius: radius.block },
  meetingJoinText: { fontWeight: '600' },
  record: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  recordPlay: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  recordTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  recordFill: { height: 4 },
  tileFill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.35)' },
  recordTime: { fontVariant: ['tabular-nums'] },
  recordDot: { width: 8, height: 8, borderRadius: 4 },
  typing: { flexDirection: 'row', gap: 5, height: typography.body.lineHeight, alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
});
