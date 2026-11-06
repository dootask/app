import { ArrowLeft, ArrowLeftRight, ArrowRight, X } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, spacing, typography, type Colors } from '../../ui/tokens';
import { flowColor, taskApi } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { RowSeparator, TaskSection } from './TaskSection';
import { toastError } from './useTaskStatusMenu';
import type { RelatedTask } from './useTaskSession';

export const RELATED_TEXTS = ['关联任务', '已完成', '已归档', '温馨提示', '确定要解除与任务 #(*) 的关联吗？', '解除关联'] as const;

const ROW_INDENT = spacing.lg + 18 + spacing.md;

/**
 * 关联任务（描述或评论里互相提到的任务）：方向、编号与名称，其他项目的任务带项目名；点按打开，右侧解除关联
 */
export function TaskRelated({ taskId, projectId, related, editable, colors }: {
  taskId: number;
  projectId: number;
  related: RelatedTask[];
  editable: boolean;
  colors: Colors;
}) {
  if (related.length === 0) return null;

  const remove = (item: RelatedTask) => {
    confirmDialog({ title: t('温馨提示'), message: t('确定要解除与任务 #(*) 的关联吗？', item.id), okText: t('解除关联'), okStyle: 'destructive' })
      .then(() => taskApi.removeRelated(taskId, item.id))
      .catch((error: unknown) => error instanceof Error && error.message && toastError(error));
  };

  return (
    <TaskSection title={t('关联任务')} count={related.length} colors={colors}>
      {related.map((item, index) => (
        <View key={item.id}>
          {index > 0 && <RowSeparator left={ROW_INDENT} colors={colors} />}
          <RelatedRow item={item} external={item.projectId !== projectId} editable={editable} colors={colors} onRemove={() => remove(item)} />
        </View>
      ))}
    </TaskSection>
  );
}

function RelatedRow({ item, external, editable, colors, onRemove }: {
  item: RelatedTask; external: boolean; editable: boolean; colors: Colors; onRemove: () => void;
}) {
  const direction = item.mention && item.mentionedBy ? ArrowLeftRight : item.mentionedBy ? ArrowLeft : ArrowRight;
  const status = item.flow
    ? { label: item.flow.name, color: flowColor(item.flow.color, item.flow.status, colors) }
    : item.completeAt ? { label: t('已完成'), color: colors.primaryText }
      : item.archivedAt ? { label: t('已归档'), color: colors.text3 } : null;
  const place = [external && item.projectName, item.columnName].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={() => taskApi.open(item.id).catch(toastError)}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      <Icon icon={direction} color={colors.text3} size={18} />
      <View style={styles.main}>
        <Text style={[typography.callout, { color: colors.text }]} numberOfLines={2}>
          <Text style={{ color: colors.text3 }}>{`#${item.id} `}</Text>
          {item.name}
        </Text>
        {(place || status) && (
          <View style={styles.meta}>
            {place ? <Text style={[typography.caption, styles.place, { color: colors.text3 }]} numberOfLines={1}>{place}</Text> : null}
            {status && <Text style={[typography.caption, { color: status.color }]} numberOfLines={1}>{status.label}</Text>}
          </View>
        )}
      </View>
      {editable && (
        <Pressable
          hitSlop={10}
          accessibilityLabel={t('解除关联')}
          onPress={onRemove}
          style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
        >
          <Icon icon={X} color={colors.text4} size={18} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  main: { flex: 1, gap: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  place: { flexShrink: 1 },
});
