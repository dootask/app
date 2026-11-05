import type { LucideIcon } from 'lucide-react-native';
import { CircleAlert, Info, UserRoundPlus } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebTask } from './useTaskSession';

export const NOTICE_TEXTS = [
  '当前为负责人视角，并参与讨论，但不能编辑任务。', '当前任务所属项目已被删除', '当前任务所属项目已归档', '删除任务',
  '该任务尚未被领取', '领取任务',
] as const;

/**
 * 页首提示条：部门负责人只读视角、所属项目已删除 / 已归档（可删除任务）、任务还没人领取（可领取）
 */
export function TaskNotices({ task, busy, colors, onRemove, onReceive }: {
  task: WebTask;
  /** 正在删除 / 领取：按钮转圈 */
  busy: boolean;
  colors: Colors;
  onRemove: () => void;
  onReceive: () => void;
}) {
  const notices: { key: string; icon: LucideIcon; tone: string; text: string; action?: { label: string; danger?: boolean; onPress: () => void } }[] = [];
  if (task.readonly) {
    notices.push({ key: 'readonly', icon: Info, tone: colors.link, text: t('当前为负责人视角，并参与讨论，但不能编辑任务。') });
  }
  if (task.projectInvalid) {
    notices.push({
      key: 'invalid',
      icon: CircleAlert,
      tone: colors.danger,
      text: t(task.projectInvalid === 'deleted' ? '当前任务所属项目已被删除' : '当前任务所属项目已归档'),
      action: task.readonly ? undefined : { label: t('删除任务'), danger: true, onPress: onRemove },
    });
  } else if (!task.readonly && task.owners.length === 0) {
    notices.push({
      key: 'receive',
      icon: UserRoundPlus,
      tone: colors.warning,
      text: t('该任务尚未被领取'),
      action: { label: t('领取任务'), onPress: onReceive },
    });
  }
  if (notices.length === 0) return null;

  return (
    <View style={styles.list}>
      {notices.map((notice) => (
        <View key={notice.key} style={[styles.notice, { backgroundColor: colors.surface2 }]}>
          <Icon icon={notice.icon} color={notice.tone} size={18} />
          <Text style={[typography.subhead, styles.text, { color: colors.text }]}>{notice.text}</Text>
          {notice.action && (
            <Pressable
              disabled={busy}
              onPress={notice.action.onPress}
              hitSlop={6}
              style={({ pressed: down }) => [
                styles.button,
                { backgroundColor: notice.action?.danger ? colors.danger : colors.primary },
                down && { opacity: pressed.primaryOpacity },
              ]}
            >
              {busy
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Text style={[typography.footnote, styles.buttonText]}>{notice.action.label}</Text>}
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: spacing.page, paddingTop: spacing.md, gap: spacing.sm },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.card },
  text: { flex: 1 },
  button: { minWidth: 72, height: 30, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '600' },
});
