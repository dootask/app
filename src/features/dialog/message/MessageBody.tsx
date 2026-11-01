import { Image } from 'expo-image';
import type { LucideIcon } from 'lucide-react-native';
import {
  File, FileArchive, FileCode, FileImage, FileMusic, FileSpreadsheet, FileText, FileVideoCamera, MapPin, Pause, Play,
  Presentation, Square, Circle, Video, Vote,
} from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { tileColors, radius, spacing, typography } from '../../../ui/tokens';
import { fitSize, MEDIA_BOX, STICKER_BOX } from './media';
import { RichBlocks, RICH_TEXTS, type BubbleTone, type RichHandlers } from './RichText';
import type { MsgBody, WebUser } from './types';
import { useVoiceProgress } from './voice';

export const BODY_TEXTS = [
  ...RICH_TEXTS, '投票', '单选', '多选', '匿名', '实名', '接龙', '[example_label].例', '共(*)条消息', '会议已结束', '点击加入会议', '未知的消息',
] as const;

/** 不套文字气泡、内容铺满气泡的消息体 */
export function isMediaBody(body: MsgBody): body is Extract<MsgBody, { kind: 'image' | 'video' }> {
  return body.kind === 'image' || body.kind === 'video';
}

export function isStickerBody(body: MsgBody): body is Extract<MsgBody, { kind: 'rich' }> {
  return body.kind === 'rich' && !!body.sticker;
}

/** 图片、视频：按比例占位，图片晚到不改变高度 */
export function MediaBody({ body, tone, overlay }: {
  body: Extract<MsgBody, { kind: 'image' | 'video' }>; tone: BubbleTone; overlay?: React.ReactNode;
}) {
  const box = fitSize(body.width, body.height, MEDIA_BOX);
  return (
    <View style={[box, styles.media, { backgroundColor: tone.overlay }]}>
      <Image source={body.src} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={body.src} transition={150} />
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
 * 文字气泡里的消息体
 */
export function MessageBody({ body, tone, users, handlers }: {
  body: MsgBody; tone: BubbleTone; users: Record<number, WebUser>; handlers?: RichHandlers;
}) {
  switch (body.kind) {
    case 'rich':
      return <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />;
    case 'typing':
      return <TypingDots color={tone.muted} />;
    case 'image':
    case 'video':
      return <MediaBody body={body} tone={tone} />;
    case 'file':
      return <FileCard name={body.name} ext={body.ext} size={body.size} tone={tone} />;
    case 'record':
      return <RecordBody url={body.url} duration={body.duration} text={body.text} tone={tone} />;
    case 'location':
      return <IconCard icon={MapPin} color={tileColors.location} title={body.title} subtitle={body.address} tone={tone} />;
    case 'meeting':
      return (
        <IconCard
          icon={Video}
          color={body.ended ? tileColors.other : tileColors.meeting}
          title={body.name}
          subtitle={t(body.ended ? '会议已结束' : '点击加入会议')}
          tone={tone}
        />
      );
    case 'vote':
      return (
        <View style={styles.cardGap}>
          <CardLabel icon={Vote} tone={tone} text={[t('投票'), t(body.multiple ? '多选' : '单选'), t(body.anonymous ? '匿名' : '实名')].join(' · ')} />
          <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />
          <View style={styles.options}>
            {body.options.map((option) => (
              <View key={option.id} style={[styles.option, { backgroundColor: tone.overlay }]}>
                <Icon icon={body.multiple ? Square : Circle} color={tone.muted} size={18} />
                <Text style={[typography.subhead, styles.optionText, { color: tone.text }]}>{option.text}</Text>
              </View>
            ))}
          </View>
        </View>
      );
    case 'wordChain':
      return (
        <View style={styles.cardGap}>
          <CardLabel tone={tone} text={t('接龙')} />
          <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />
          {!!body.example && <Text style={[typography.subhead, { color: tone.muted }]}>{t('[example_label].例')} {body.example}</Text>}
          {body.entries.map((entry, index) => (
            <Text key={index} style={[typography.subhead, { color: tone.text }]}>{index + 1}. {entry}</Text>
          ))}
        </View>
      );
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
      return <Text style={[typography.body, { color: tone.text }]}>{body.title}</Text>;
    case 'system':
    case 'unknown':
      return <Text style={[typography.body, styles.italic, { color: tone.muted }]}>{t('未知的消息')}</Text>;
  }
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
function IconCard({ icon, color, title, subtitle, tone }: { icon: LucideIcon; color: string; title: string; subtitle?: string; tone: BubbleTone }) {
  return (
    <View style={[styles.iconCard, styles.minCard]}>
      <View style={[styles.iconTile, { backgroundColor: color }]}>
        <Icon icon={icon} color="#FFFFFF" size={22} />
      </View>
      <View style={styles.iconCardText}>
        <Text style={[typography.callout, { color: tone.text }]} numberOfLines={2}>{title}</Text>
        {!!subtitle && <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={2}>{subtitle}</Text>}
      </View>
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

function fileKind(ext: string): [string, LucideIcon] {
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

/** 语音：宽度随时长增长，点气泡播放 / 停止，播放时进度条走动、时间显示剩余；转写文字在下方 */
export function RecordBody({ url, duration, text, tone }: { url: string; duration: number; text: string; tone: BubbleTone }) {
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
  italic: { fontStyle: 'italic' },
  cardLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  options: { gap: spacing.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  optionText: { flexShrink: 1 },
  divider: { height: StyleSheet.hairlineWidth },
  iconCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconTile: { width: 44, height: 44, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  iconCardText: { flexShrink: 1, gap: 2 },
  record: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  recordPlay: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  recordTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  recordFill: { height: 4 },
  recordTime: { fontVariant: ['tabular-nums'] },
  typing: { flexDirection: 'row', gap: 5, height: typography.body.lineHeight, alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
});
