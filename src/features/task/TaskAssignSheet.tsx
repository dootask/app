import { ShieldCheck, UserRound } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { FilledInput } from '../../ui/FilledInput';
import { t } from '../../ui/i18n';
import { SheetAction, SheetCard, SheetLabel, sheetForm } from '../../ui/SheetForm';
import { typography, type Colors } from '../../ui/tokens';
import type { WebUser } from '../dialog/message/types';
import { taskApi, type HandoffOptions } from './api';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AvatarStack, SHEET_ROW_INDENT, SheetRow } from './TaskSection';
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

  const names = (ids: number[]) => ids.map((id) => users[id]?.nickname || t('未知成员')).join('、');
  const changes = [
    { label: t('保留'), ids: owners.filter((id) => before.includes(id)), color: colors.text2 },
    { label: t('新增'), ids: added, color: colors.primaryText },
    { label: t('移除'), ids: removed, color: colors.danger },
  ];

  return (
    <BottomSheet
      list
      title={t('指派负责人')}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('指派')} disabled={!valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
      overlay={picking && options && (
        <MemberSheet
          members={options.members.filter((member) => !kept.includes(member.userid))}
          title={t('负责人')}
          initial={selected}
          limit={MEMBER_LIMIT - kept.length}
          colors={colors}
          onSubmit={async (ids) => setSelected(ids)}
          onClose={() => setPicking(false)}
        />
      )}
    >
      {!options ? (
        <View style={styles.loading}>
          {failed
            ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
            : <ActivityIndicator color={colors.text3} />}
        </View>
      ) : (
        <SheetScrollView contentContainerStyle={sheetForm.body} keyboardShouldPersistTaps="handled">
          <SheetCard indent={SHEET_ROW_INDENT} colors={colors}>
            {kept.length > 0 && (
              <SheetRow icon={ShieldCheck} label={t('保留负责人')} disabled colors={colors} onPress={() => {}}>
                <AvatarStack ids={kept} users={users} max={5} />
              </SheetRow>
            )}
            <SheetRow icon={UserRound} label={t('负责人')} colors={colors} onPress={() => setPicking(true)}>
              {selected.length > 0
                ? <AvatarStack ids={selected} users={users} max={5} />
                : <Text style={[typography.callout, { color: colors.text4 }]}>{t('未设置')}</Text>}
            </SheetRow>
          </SheetCard>
          {kept.length > 0 && (
            <Text style={[typography.footnote, sheetForm.inset, { color: colors.text3 }]}>
              {`${names(kept)}: ${t('管理范围外，不可移除')}`}
            </Text>
          )}
          <SheetLabel label={t('指派留言')} colors={colors} />
          <FilledInput
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={500}
            placeholder={t(options.noteRequired ? '必填' : '选填')}
            style={sheetForm.inset}
          />
          {changed && (
            <View style={[styles.changes, sheetForm.inset]}>
              {changes.filter((item) => item.ids.length > 0).map((item) => (
                <Text key={item.label} style={[typography.footnote, { color: colors.text3 }]}>
                  {`${item.label}: `}
                  <Text style={{ color: item.color }}>{names(item.ids)}</Text>
                </Text>
              ))}
            </View>
          )}
        </SheetScrollView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  loading: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  changes: { gap: 2 },
});
