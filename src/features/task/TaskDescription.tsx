import * as Haptics from 'expo-haptics';
import { ClockFading, SquarePen } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, spacing, typography, type Colors } from '../../ui/tokens';
import { imageUrls } from '../dialog/message/gallery';
import { RICH_TEXTS, RichBlocks, type BubbleTone, type RichHandlers } from '../dialog/message/RichText';
import type { Block } from '../dialog/message/types';
import { useRunPress } from '../dialog/message/useRunPress';
import { openMediaPreview } from '../media';
import { taskApi } from './api';
import { TaskSection } from './TaskSection';

export const DESCRIPTION_TEXTS = [...RICH_TEXTS, '描述', '编辑描述', '历史记录', '展开', '收起', '操作失败'] as const;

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
 * 标题行右侧是历史记录与编辑；没有描述时不显示（从属性的加号里添加）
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
  // 折叠后量到的高度会被截短：同一份内容只认量到过的最大值，内容换了重新量
  const [measured, setMeasured] = useState<{ content: Block[] | null; height: number }>({ content: null, height: 0 });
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

  if (!content || content.length === 0) return null;
  const collapsible = measured.content === content && measured.height > COLLAPSED_HEIGHT;
  const clipped = collapsible && !expanded;

  return (
    <TaskSection
      title={t('描述')}
      colors={colors}
      action={(
        <View style={styles.actions}>
          <HeaderButton icon={ClockFading} label={t('历史记录')} colors={colors} onPress={onHistory} />
          {editable && <HeaderButton icon={SquarePen} label={t('编辑描述')} colors={colors} onPress={onEdit} />}
        </View>
      )}
    >
      <View style={styles.body}>
        <View style={clipped && { maxHeight: COLLAPSED_HEIGHT, overflow: 'hidden' }}>
          <View
            onLayout={(event) => {
              const { height } = event.nativeEvent.layout;
              setMeasured((prev) => (prev.content !== content ? { content, height } : height > prev.height ? { content, height } : prev));
            }}
          >
            <RichBlocks blocks={content} tone={tone} handlers={handlers} />
          </View>
        </View>
        {collapsible && (
          <Pressable
            hitSlop={8}
            onPress={() => setExpanded(!expanded)}
            style={({ pressed: down }) => [styles.toggle, down && { opacity: pressed.iconOpacity }]}
          >
            <Text style={[typography.subhead, styles.toggleText, { color: colors.primaryText }]}>{t(expanded ? '收起' : '展开')}</Text>
          </Pressable>
        )}
      </View>
    </TaskSection>
  );
}

function HeaderButton({ icon, label, colors, onPress }: { icon: typeof ClockFading; label: string; colors: Colors; onPress: () => void }) {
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
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  headerButton: { padding: 2 },
  body: { paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
  toggle: { alignItems: 'center', paddingTop: spacing.sm },
  toggleText: { fontWeight: '600' },
});
