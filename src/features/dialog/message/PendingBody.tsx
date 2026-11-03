import { Image } from 'expo-image';
import { Play, X } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Icon } from '../../../ui/Icon';
import { TapPressable } from '../../../ui/TapPressable';
import { radius, spacing } from '../../../ui/tokens';
import { useUploadProgress, type LocalFile } from '../upload';
import { fitSize, MEDIA_BOX } from './media';
import { FileCard } from './MessageBody';
import type { BubbleTone } from './RichText';

/**
 * 待发送文件消息的内容：本地预览 + 上传进度；X 取消上传或丢弃发送失败的
 */

/** 图片、视频：本地文件按比例占位，中间是取消按钮，底部进度条 */
export function PendingMedia({ localId, file, tone, onDiscard }: { localId: string; file: LocalFile; tone: BubbleTone; onDiscard: () => void }) {
  const progress = useUploadProgress(localId);
  const box = fitSize(file.media?.width ?? 0, file.media?.height ?? 0, MEDIA_BOX);
  return (
    <View style={[box, styles.media, { backgroundColor: tone.overlay }]}>
      <Image source={file.uri} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={file.uri} />
      {file.media?.kind === 'video' && progress === null && (
        <View style={styles.corner}><Icon icon={Play} color="#FFFFFF" size={16} /></View>
      )}
      <View style={styles.center}>
        <DiscardButton color={tone.scrim} onPress={onDiscard} />
      </View>
      {progress !== null && (
        <View style={[styles.mediaTrack, { backgroundColor: tone.scrim }]}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: '#FFFFFF' }]} />
        </View>
      )}
    </View>
  );
}

/** 其他文件：文件卡片 + 右侧取消按钮，下方进度条 */
export function PendingFile({ localId, file, tone, onDiscard }: { localId: string; file: LocalFile; tone: BubbleTone; onDiscard: () => void }) {
  const progress = useUploadProgress(localId);
  const ext = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';
  return (
    <View style={styles.file}>
      <View style={styles.fileRow}>
        <View style={styles.fileCard}><FileCard name={file.name} ext={ext} size={file.size} tone={tone} /></View>
        <DiscardButton color={tone.overlay} iconColor={tone.muted} onPress={onDiscard} />
      </View>
      {progress !== null && (
        <View style={[styles.track, { backgroundColor: tone.overlay }]}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: tone.accent }]} />
        </View>
      )}
    </View>
  );
}

function DiscardButton({ color, iconColor = '#FFFFFF', onPress }: { color: string; iconColor?: string; onPress: () => void }) {
  return (
    <TapPressable onPress={onPress} hitSlop={spacing.sm} style={({ pressed: down }) => [styles.discard, { backgroundColor: color, opacity: down ? 0.6 : 1 }]}>
      <Icon icon={X} color={iconColor} size={18} />
    </TapPressable>
  );
}

const styles = StyleSheet.create({
  media: { borderRadius: radius.bubble - spacing.xs, overflow: 'hidden' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', left: spacing.sm, bottom: spacing.sm },
  mediaTrack: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.md, height: 4, borderRadius: 2, overflow: 'hidden' },
  file: { gap: spacing.sm },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fileCard: { flexShrink: 1 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4 },
  discard: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
