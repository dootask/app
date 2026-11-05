import * as Haptics from 'expo-haptics';
import { History, SquarePen } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { TapPressable } from '../../ui/TapPressable';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { imageUrls } from '../dialog/message/gallery';
import { RICH_TEXTS, RichBlocks, type BubbleTone, type RichHandlers } from '../dialog/message/RichText';
import type { Block } from '../dialog/message/types';
import { useRunPress } from '../dialog/message/useRunPress';
import { openMediaPreview } from '../media';
import { taskApi } from './api';

export const DESCRIPTION_TEXTS = [...RICH_TEXTS, '描述', '添加描述', '编辑描述', '历史记录', '展开', '收起', '操作失败'] as const;

/** 超过这个高度先折叠，点「展开」看完整 */
const COLLAPSED_HEIGHT = 320;

/** 描述的配色（页面卡片上，不是气泡） */
export function descriptionTone(colors: Colors): BubbleTone {
  return {
    text: colors.text,
    muted: colors.text3,
    accent: colors.primaryText,
    link: colors.link,
    overlay: colors.fill,
    separator: colors.separator,
    scrim: colors.mediaScrim,
    danger: colors.danger,
  };
}

/**
 * 描述：块结构渲染，图片点开画廊、链接 / @ / #任务 可点，待办直接勾选；
 * 标题行右侧是历史记录与编辑，没有描述时整块是「添加描述」
 */
export function TaskDescription({ taskId, content, editable, language, colors, onEdit, onHistory }: {
  taskId: number;
  /** null：还没取回 */
  content: Block[] | null;
  editable: boolean;
  language: string;
  colors: Colors;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const [height, setHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const onPressRun = useRunPress();
  const tone = useMemo(() => descriptionTone(colors), [colors]);
  const handlers = useMemo<RichHandlers>(() => ({
    selectable: true,
    onPressRun,
    onPressImage: (block) => {
      if (!block.url || !content) return;
      const paths = imageUrls(content);
      openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(block.url)), language });
    },
    onToggleCheck: editable
      ? (index, checked) => {
          Haptics.selectionAsync().catch(() => {});
          taskApi.check(taskId, index, checked).catch((error: unknown) => {
            showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
          });
        }
      : undefined,
  }), [onPressRun, content, language, editable, taskId]);

  const empty = content !== null && content.length === 0;
  const collapsible = height > COLLAPSED_HEIGHT;
  const clipped = collapsible && !expanded;

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={[typography.footnote, styles.title, { color: colors.text3 }]}>{t('描述')}</Text>
        {!empty && content !== null && (
          <HeaderButton icon={History} label={t('历史记录')} colors={colors} onPress={onHistory} />
        )}
        {editable && !empty && content !== null && (
          <HeaderButton icon={SquarePen} label={t('编辑描述')} colors={colors} onPress={onEdit} />
        )}
      </View>
      {content === null ? (
        <View style={[styles.card, styles.loading, { backgroundColor: colors.surface }]}>
          <ActivityIndicator color={colors.text3} />
        </View>
      ) : empty ? (
        <TapPressable
          disabled={!editable}
          onPress={onEdit}
          style={[styles.card, { backgroundColor: colors.surface }]}
        >
          <Text style={[typography.body, { color: colors.text4 }]}>{editable ? t('添加描述') : '-'}</Text>
        </TapPressable>
      ) : (
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <View style={clipped && { maxHeight: COLLAPSED_HEIGHT, overflow: 'hidden' }}>
            <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
              <RichBlocks blocks={content} tone={tone} handlers={handlers} />
            </View>
          </View>
          {collapsible && (
            <Pressable
              hitSlop={8}
              onPress={() => setExpanded(!expanded)}
              style={({ pressed: down }) => [styles.toggle, { borderTopColor: colors.separator }, down && { opacity: pressed.iconOpacity }]}
            >
              <Text style={[typography.subhead, { color: colors.link }]}>{t(expanded ? '收起' : '展开')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function HeaderButton({ icon, label, colors, onPress }: { icon: typeof History; label: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable
      hitSlop={10}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed: down }) => [styles.headerButton, down && { opacity: pressed.iconOpacity }]}
    >
      <Icon icon={icon} color={colors.text2} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: spacing.page, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: spacing.lg, minHeight: 24 },
  title: { flex: 1 },
  headerButton: { padding: 2 },
  card: { borderRadius: radius.card, padding: spacing.lg },
  loading: { alignItems: 'center' },
  toggle: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'center' },
});
