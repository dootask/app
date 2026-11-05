import { ShieldCheck, UserRound } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t } from '../../ui/i18n';
import { inputTypography, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebUser } from '../dialog/message/types';
import { taskApi, type HandoffOptions } from './api';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AvatarStack, RowSeparator, SHEET_ROW_INDENT, SheetRow } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';

export const ASSIGN_TEXTS = [
  '指派负责人', '指派', '负责人', '保留负责人', '管理范围外，不可移除', '指派留言', '必填', '选填', '保留', '新增', '移除',
  '请填写指派留言', '负责人未发生变化', '未设置', '加载失败', '未知成员',
] as const;

/**
 * 指派负责人（同网页任务流转里的「指派」）：管理范围外的负责人保留不可移除，其余从候选成员里选，可附留言
 */
export function TaskAssignSheet({ taskId, colors, onClose }: { taskId: number; colors: Colors; onClose: () => void }) {
  const [options, setOptions] = useState<HandoffOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    taskApi.handoffOptions(taskId).then((res) => {
      setOptions(res);
      setSelected(res.owners.filter((id) => !res.protected.includes(id)));
    }, () => setFailed(true));
  }, [taskId]);

  const users = useMemo<Record<number, WebUser>>(
    () => Object.fromEntries((options?.members ?? []).map((member) => [member.userid, member])),
    [options],
  );
  const kept = options?.protected ?? [];
  const owners = [...new Set([...kept, ...selected])].sort((a, b) => a - b);
  const before = options?.owners ?? [];
  const added = owners.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !owners.includes(id));
  const changed = added.length > 0 || removed.length > 0;
  const valid = !!options && changed && (!options.noteRequired || note.trim() !== '');

  const submit = (close: () => void) => {
    if (!options) return;
    if (!changed) {
      showToast({ message: t('负责人未发生变化'), type: 'error' });
      return;
    }
    if (options.noteRequired && !note.trim()) {
      showToast({ message: t('请填写指派留言'), type: 'error' });
      return;
    }
    setSaving(true);
    taskApi.assign(taskId, { owners, version: options.version, note: note.trim() })
      .then((res) => {
        toastMsg(res);
        close();
      }, toastError)
      .finally(() => setSaving(false));
  };

  if (picking && options) {
    return (
      <MemberSheet
        taskId={taskId}
        title={t('负责人')}
        initial={selected}
        limit={MEMBER_LIMIT - kept.length}
        loaded={options.members.filter((member) => !kept.includes(member.userid))}
        colors={colors}
        onSubmit={async (ids) => setSelected(ids)}
        onClose={() => setPicking(false)}
      />
    );
  }

  const names = (ids: number[]) => ids.map((id) => users[id]?.nickname || t('未知成员')).join('、');
  const changes = [
    { label: t('保留'), ids: owners.filter((id) => before.includes(id)), color: colors.text2 },
    { label: t('新增'), ids: added, color: colors.primaryText },
    { label: t('移除'), ids: removed, color: colors.danger },
  ];

  return (
    <BottomSheet
      title={t('指派负责人')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={!valid || saving} onPress={() => submit(close)} hitSlop={8}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: valid ? colors.primaryText : colors.text4 }]}>{t('指派')}</Text>}
        </Pressable>
      )}
    >
      {!options ? (
        <View style={styles.loading}>
          {failed
            ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
            : <ActivityIndicator color={colors.text3} />}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
            {kept.length > 0 && (
              <>
                <SheetRow icon={ShieldCheck} label={t('保留负责人')} disabled colors={colors} onPress={() => {}}>
                  <AvatarStack ids={kept} users={users} max={5} />
                </SheetRow>
                <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
              </>
            )}
            <SheetRow icon={UserRound} label={t('负责人')} colors={colors} onPress={() => setPicking(true)}>
              {selected.length > 0
                ? <AvatarStack ids={selected} users={users} max={5} />
                : <Text style={[typography.callout, { color: colors.text4 }]}>{t('未设置')}</Text>}
            </SheetRow>
          </View>
          {kept.length > 0 && (
            <Text style={[typography.footnote, styles.caption, { color: colors.text3 }]}>
              {`${names(kept)}: ${t('管理范围外，不可移除')}`}
            </Text>
          )}
          <Text style={[typography.footnote, styles.caption, { color: colors.text3 }]}>{t('指派留言')}</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={500}
            placeholder={t(options.noteRequired ? '必填' : '选填')}
            placeholderTextColor={colors.text4}
            selectionColor={colors.primary}
            style={[inputTypography.body, styles.note, { backgroundColor: colors.surface2, color: colors.text }]}
          />
          {changed && (
            <View style={styles.changes}>
              {changes.filter((item) => item.ids.length > 0).map((item) => (
                <Text key={item.label} style={[typography.footnote, { color: colors.text3 }]}>
                  {`${item.label}: `}
                  <Text style={{ color: item.color }}>{names(item.ids)}</Text>
                </Text>
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md, gap: spacing.sm },
  group: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  caption: { marginTop: spacing.sm, paddingHorizontal: spacing.page + spacing.lg },
  action: { fontWeight: '600' },
  loading: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  note: {
    marginHorizontal: spacing.page, minHeight: 88, maxHeight: 160, borderRadius: radius.card,
    paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.md, textAlignVertical: 'top',
  },
  changes: { paddingHorizontal: spacing.page + spacing.lg, gap: 2, marginTop: spacing.xs },
});
