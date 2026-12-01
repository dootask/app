import type { LucideIcon } from 'lucide-react-native';
import { Camera, FolderOpen, Images, ListOrdered, Phone, Sparkles, VenetianMask, Video, Vote } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useChat } from '../../../../packages/chat-ui/src';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { ChatStyles } from '../parts';
import type { LocalFile } from '../upload';
import { PHOTO_STRIP_HEIGHT, PHOTO_STRIP_TEXTS, PhotoStrip } from './PhotoStrip';

export const MORE_TEXTS = ['相册', '拍摄', '文件', 'AI 生成', '发起投票', '发起接龙', '会议', '打电话', '匿名消息', ...PHOTO_STRIP_TEXTS] as const;

export type MoreSource = 'library' | 'camera' | 'file' | 'ai' | 'vote' | 'wordChain' | 'meeting' | 'call' | 'anon';

/** 按会话类型才有的入口 */
export type MoreExtra = Exclude<MoreSource, 'library' | 'camera' | 'file'>;

const ITEMS: { key: MoreSource; label: string; icon: LucideIcon }[] = [
  { key: 'library', label: '相册', icon: Images },
  { key: 'camera', label: '拍摄', icon: Camera },
  { key: 'file', label: '文件', icon: FolderOpen },
  { key: 'ai', label: 'AI 生成', icon: Sparkles },
  { key: 'vote', label: '发起投票', icon: Vote },
  { key: 'wordChain', label: '发起接龙', icon: ListOrdered },
  { key: 'meeting', label: '会议', icon: Video },
  { key: 'call', label: '打电话', icon: Phone },
  { key: 'anon', label: '匿名消息', icon: VenetianMask },
];

const BASE: MoreSource[] = ['library', 'camera', 'file'];

const COLUMNS = 4;
const TILE = 60;
/** 入口一格的高度：图块 + 间距 + 一行说明 + 下方间距 */
const CELL_HEIGHT = TILE + spacing.sm + (typography.caption.lineHeight ?? 0) + spacing.xl;

/** 面板高度：一排最近照片（showPhotos 时）+ 两排入口（只有一排时按一排），更多入口往下滚 */
export function morePanelHeight(extraCount: number, showPhotos = true): number {
  const rows = Math.min(2, Math.ceil((BASE.length + extraCount) / COLUMNS));
  return (showPhotos ? PHOTO_STRIP_HEIGHT : 0) + spacing.xl + rows * CELL_HEIGHT;
}

function isExtra(key: MoreSource): key is MoreExtra {
  return !BASE.includes(key);
}

/** 加号面板：顶部最近照片（AI 机器人会话不展示），下面是入口；选一项先收起面板再执行 */
export function MorePanel({ colors, styles, extras, showPhotos = true, onPick, onPreviewPhotos, onSendPhotos }: {
  colors: Colors;
  styles: ChatStyles;
  extras: MoreExtra[];
  showPhotos?: boolean;
  onPick: (source: MoreSource) => void;
  onPreviewPhotos: (files: LocalFile[], original: boolean) => void;
  onSendPhotos: (files: LocalFile[], original: boolean) => void;
}) {
  const { closePanel } = useChat();
  const items = ITEMS.filter((item) => !isExtra(item.key) || extras.includes(item.key));
  return (
    <ScrollView style={styles.panel} keyboardShouldPersistTaps="handled">
      {showPhotos && (
        <PhotoStrip
          colors={colors}
          onPreview={(files, original) => {
            closePanel();
            onPreviewPhotos(files, original);
          }}
          onSend={(files, original) => {
            closePanel();
            onSendPhotos(files, original);
          }}
        />
      )}
      <View style={panelStyles.grid}>
      {items.map((item) => (
        <Pressable
          key={item.key}
          style={panelStyles.cell}
          onPress={() => {
            closePanel();
            onPick(item.key);
          }}
        >
          {({ pressed: down }) => (
            <>
              <View style={[panelStyles.tile, { backgroundColor: down ? colors.fillPressed : colors.fill }]}>
                <Icon icon={item.icon} color={colors.text} size={26} />
              </View>
              <Text style={[typography.caption, { color: colors.text2 }]} numberOfLines={1}>{t(item.label)}</Text>
            </>
          )}
        </Pressable>
      ))}
      </View>
    </ScrollView>
  );
}

const panelStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.sm, paddingTop: spacing.xl },
  cell: { width: `${100 / COLUMNS}%`, alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xl },
  tile: { width: TILE, height: TILE, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
});
