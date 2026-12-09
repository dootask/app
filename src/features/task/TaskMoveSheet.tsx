import { AlertTriangle, CircleDot, FolderKanban, Info, UserRound, Users } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { showActionSheet } from '../../ui/ActionSheet';
import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { SheetAction, SheetCard, SheetLabel, sheetForm } from '../../ui/SheetForm';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebMember, WebUser } from '../dialog/message/types';
import { flowColor, taskApi, type AddPlace, type CustomField, type FlowItem, type MoveFieldPreview } from './api';
import {
  CUSTOM_FIELD_TEXTS,
  CustomFieldValue,
  satisfiesCustomFieldRequired,
  useCustomFieldEditor,
} from './CustomFieldEditors';
import { resolveCustomFieldIcon } from './customFieldIcons';
import { PLACE_PICKER_TEXTS, PlacePicker } from './PlacePicker';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AvatarStack, SHEET_ROW_INDENT, SheetRow } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';

export const MOVE_TEXTS = [
  ...PLACE_PICKER_TEXTS,
  ...CUSTOM_FIELD_TEXTS,
  '移动任务', '复制任务', '移动', '复制', '移动后', '复制后', '移动到', '复制到', '状态', '负责人', '协助人员', '请选择', '未设置',
  '已完成', '未完成', '修改负责人', '修改协助人员', '加载失败',
  '以下自定义字段在目标项目未启用，移动后将会丢弃：',
  '以下自定义字段在目标项目未启用，复制后将不会保留：',
  '以下全局成员字段中的部分成员不在目标项目中，将自动移除：',
  '目标项目自定义字段',
  '已按目标项目默认值预填，可按需调整',
] as const;

type Step = 'form' | 'place' | 'owners' | 'assists';

const EMPTY_PREVIEW: MoveFieldPreview = { kept: [], dropped: [], added: [], users: [] };

/** 目标项目的工作流状态、成员与跨项目自定义字段预检 */
interface Target {
  projectId: number;
  flow: FlowItem[];
  members: WebMember[];
  preview: MoveFieldPreview;
}

/**
 * 移动 / 复制任务（同网页 TaskMove）：选项目里的列表（同新建任务的选择器），再定目标项目里的状态（有工作流时必选）、负责人与协助人员；
 * 跨项目时附带自定义字段预检（丢弃警告、全局成员过滤提示、目标项目必填与默认值预填）
 */
export function TaskMoveSheet({ task, copy, language = 'zh-Hans', colors, onClose }: {
  task: WebTask;
  copy: boolean;
  language?: string;
  colors: Colors;
  onClose: () => void;
}) {
  // 打开时的任务（推送更新不打断正在做的选择）
  const [origin] = useState(task);
  const [step, setStep] = useState<Step>('form');
  const [place, setPlace] = useState<AddPlace>({ projectId: origin.projectId, projectName: origin.projectName, columnId: origin.columnId, columnName: origin.columnName });
  const projectId = place.projectId;
  const [target, setTarget] = useState<Target | null>(null);
  const [failed, setFailed] = useState(false);
  const [flowItemId, setFlowItemId] = useState(origin.flow?.id ?? 0);
  const [complete, setComplete] = useState<boolean>();
  const [owners, setOwners] = useState<number[]>([]);
  const [assists, setAssists] = useState<number[]>([]);
  const [fieldOverrides, setFieldOverrides] = useState<Record<number, unknown>>({});
  const [saving, setSaving] = useState(false);
  const ready = target?.projectId === projectId;
  const fieldEditor = useCustomFieldEditor({ language, colors });

  useEffect(() => {
    let stale = false;
    const previewReq = projectId !== origin.projectId
      ? taskApi.movePreview(origin.id, projectId).catch(() => EMPTY_PREVIEW)
      : Promise.resolve(EMPTY_PREVIEW);
    Promise.all([taskApi.moveFlow(origin.id, projectId), taskApi.members(origin.id, projectId), previewReq]).then(([flow, members, preview]) => {
      if (stale) return;
      const ids = new Set(members.map((item) => item.userid));
      const nextOverrides: Record<number, unknown> = {};
      for (const item of preview.kept) {
        if (item.needsRefill) nextOverrides[item.field.id] = item.field.value ?? null;
      }
      for (const item of preview.added) {
        if (item.needsInput || item.hasDefault) {
          nextOverrides[item.field.id] = item.hasDefault ? item.field.value : null;
        }
      }
      setTarget({ projectId, flow, members, preview });
      setOwners(origin.owners.filter((id) => ids.has(id)));
      setAssists(origin.assists.filter((id) => ids.has(id)));
      setFieldOverrides(nextOverrides);
    }, () => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [origin, projectId]);

  const users = useMemo(
    () => Object.fromEntries([...(target?.members ?? []), ...(target?.preview.users ?? [])].map((item) => [item.userid, item])) as Record<number, WebUser>,
    [target],
  );

  const pickPlace = (next: AddPlace) => {
    setPlace(next);
    if (next.projectId === projectId) return;
    setTarget(null);
    setFailed(false);
    setFlowItemId(next.projectId === origin.projectId ? origin.flow?.id ?? 0 : 0);
    setComplete(undefined);
    setFieldOverrides({});
  };

  const flow = ready ? target.flow : [];
  const preview = ready ? target.preview : EMPTY_PREVIEW;
  const flowItem = flow.find((item) => item.id === flowItemId);
  const done = complete ?? origin.completeAt > 0;
  const unchanged = !copy && projectId === origin.projectId && place.columnId === origin.columnId;
  const crossProject = projectId !== origin.projectId;

  const editableFields = useMemo(() => {
    const list: { field: CustomField; prefilled: boolean }[] = [];
    for (const item of preview.kept) {
      if (item.needsRefill) list.push({ field: item.field, prefilled: false });
    }
    for (const item of preview.added) {
      if (item.needsInput || item.hasDefault) {
        list.push({ field: item.field, prefilled: item.hasDefault && !item.needsInput });
      }
    }
    return list;
  }, [preview]);

  const filteredKept = useMemo(() => preview.kept.filter((item) => item.filteredUserIds.length > 0), [preview]);
  const hasPrefilled = editableFields.some((item) => item.prefilled);
  const fieldsValid = editableFields.every(({ field }) => satisfiesCustomFieldRequired(field, fieldOverrides[field.id]));
  const valid = ready && (flow.length === 0 || !!flowItem) && !unchanged && fieldsValid;

  const pickStatus = () => {
    showActionSheet({
      groups: [flow.length > 0
        ? flow.map((item) => ({
          key: `${item.id}`,
          label: item.name,
          tag: flowColor(item.color, item.status, colors),
          checked: item.id === flowItemId,
          onPress: () => setFlowItemId(item.id),
        }))
        : [true, false].map((value) => ({
          key: `${value}`,
          label: t(value ? '已完成' : '未完成'),
          checked: value === done,
          // 选回原来的状态即不变
          onPress: () => setComplete(value === origin.completeAt > 0 ? undefined : value),
        }))],
    });
  };

  const submit = (close: () => void) => {
    setSaving(true);
    const customFields: Record<string, unknown> = {};
    for (const { field } of editableFields) {
      customFields[String(field.id)] = fieldOverrides[field.id] ?? null;
    }
    taskApi.move(origin.id, {
      copy,
      projectId,
      columnId: place.columnId,
      flowItemId: flowItem?.id ?? 0,
      complete,
      owners,
      assists,
      customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
    })
      .then((res) => {
        toastMsg(res);
        close();
      }, toastError)
      .finally(() => setSaving(false));
  };

  const back = () => setStep('form');

  // 选位置、选人叠在弹窗上
  const stepSheet = () => {
    if (step === 'place') {
      return <PlacePicker title={t(copy ? '复制到' : '移动到')} selected={place} colors={colors} onPick={pickPlace} onClose={back} back />;
    }
    if ((step !== 'owners' && step !== 'assists') || !ready) return null;
    const owner = step === 'owners';
    return (
      <MemberSheet
        members={target.members}
        title={t(owner ? '修改负责人' : '修改协助人员')}
        initial={owner ? owners : assists}
        limit={MEMBER_LIMIT}
        colors={colors}
        onSubmit={async (ids) => {
          // 同一个人不能既是负责人又是协助人员
          if (owner) {
            setOwners(ids);
            setAssists((list) => list.filter((id) => !ids.includes(id)));
          } else {
            setAssists(ids);
            setOwners((list) => list.filter((id) => !ids.includes(id)));
          }
        }}
        onClose={back}
      />
    );
  };

  const placeholder = (text: string) => <Text style={[typography.callout, { color: colors.text4 }]}>{text}</Text>;
  const people = (ids: number[]) => (ids.length > 0 ? <AvatarStack ids={ids} users={users} max={5} /> : placeholder(t('未设置')));

  return (
    <BottomSheet
      list
      title={t(copy ? '复制任务' : '移动任务')}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t(copy ? '复制' : '移动')} disabled={!valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
      overlay={(
        <>
          {stepSheet()}
          {fieldEditor.sheets}
        </>
      )}
    >
      <SheetScrollView contentContainerStyle={sheetForm.body}>
        <SheetCard indent={SHEET_ROW_INDENT} colors={colors}>
          <SheetRow icon={FolderKanban} label={t(copy ? '复制到' : '移动到')} colors={colors} onPress={() => setStep('place')}>
            <Text style={[typography.callout, styles.value, { color: colors.text }]} numberOfLines={2}>
              {place.projectName}
              <Text style={{ color: colors.text3 }}>{'  /  '}</Text>
              {place.columnName}
            </Text>
          </SheetRow>
        </SheetCard>
        <SheetLabel label={t(copy ? '复制后' : '移动后')} colors={colors} />
        {!ready && (
          <View style={styles.loading}>
            {failed
              ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
              : <ActivityIndicator color={colors.text3} />}
          </View>
        )}
        {ready && (
          <>
            <SheetCard indent={SHEET_ROW_INDENT} colors={colors}>
              <SheetRow icon={CircleDot} label={t('状态')} colors={colors} onPress={pickStatus}>
                {flow.length > 0
                  ? flowItem
                    ? <Text style={[typography.callout, { color: flowColor(flowItem.color, flowItem.status, colors) }]}>{flowItem.name}</Text>
                    : placeholder(t('请选择'))
                  : <Text style={[typography.callout, { color: done ? colors.primaryText : colors.text }]}>{t(done ? '已完成' : '未完成')}</Text>}
              </SheetRow>
              <SheetRow icon={UserRound} label={t('负责人')} colors={colors} onPress={() => setStep('owners')}>{people(owners)}</SheetRow>
              <SheetRow icon={Users} label={t('协助人员')} colors={colors} onPress={() => setStep('assists')}>{people(assists)}</SheetRow>
            </SheetCard>

            {crossProject && preview.dropped.length > 0 && (
              <View style={[sheetForm.inset, styles.notice, { backgroundColor: `${colors.warning}1A` }]}>
                <View style={styles.noticeHeader}>
                  <Icon icon={AlertTriangle} color={colors.warning} size={16} />
                  <Text style={[typography.footnote, styles.noticeTitle, { color: colors.warning }]}>
                    {t(copy ? '以下自定义字段在目标项目未启用，复制后将不会保留：' : '以下自定义字段在目标项目未启用，移动后将会丢弃：')}
                  </Text>
                </View>
                <View style={styles.noticeList}>
                  {preview.dropped.map((item) => (
                    <Text key={item.fieldId} style={[typography.footnote, { color: colors.text2 }]} numberOfLines={2}>
                      {`• ${item.name}${item.display ? `：${item.display}` : ''}`}
                    </Text>
                  ))}
                </View>
              </View>
            )}

            {crossProject && filteredKept.length > 0 && (
              <View style={[sheetForm.inset, styles.notice, { backgroundColor: colors.fill }]}>
                <View style={styles.noticeHeader}>
                  <Icon icon={Info} color={colors.text3} size={16} />
                  <Text style={[typography.footnote, styles.noticeTitle, { color: colors.text2 }]}>
                    {t('以下全局成员字段中的部分成员不在目标项目中，将自动移除：')}
                  </Text>
                </View>
                <View style={styles.noticeList}>
                  {filteredKept.map((item) => (
                    <Text key={item.field.id} style={[typography.footnote, { color: colors.text2 }]} numberOfLines={1}>
                      {`• ${item.field.name}`}
                    </Text>
                  ))}
                </View>
              </View>
            )}

            {crossProject && editableFields.length > 0 && (
              <>
                <SheetLabel label={t('目标项目自定义字段')} colors={colors} />
                <SheetCard indent={SHEET_ROW_INDENT} colors={colors}>
                  {editableFields.map(({ field }) => (
                    <SheetRow
                      key={field.id}
                      icon={resolveCustomFieldIcon(field)}
                      label={field.name}
                      required={field.required}
                      colors={colors}
                      onPress={() => fieldEditor.edit(
                        field,
                        fieldOverrides[field.id],
                        (next) => {
                          setFieldOverrides((prev) => ({ ...prev, [field.id]: next }));
                          return Promise.resolve();
                        },
                        { projectId, members: target.members },
                      )}
                    >
                      <CustomFieldValue
                        field={field}
                        value={fieldOverrides[field.id]}
                        users={users}
                        colors={colors}
                        align="right"
                        placeholder={t(
                          field.type === 'text' || field.type === 'textarea' || field.type === 'number' || field.type === 'url'
                            ? '请输入'
                            : '请选择',
                        )}
                      />
                    </SheetRow>
                  ))}
                </SheetCard>
                {hasPrefilled && (
                  <Text style={[sheetForm.inset, typography.footnote, styles.hint, { color: colors.text3 }]}>
                    {t('已按目标项目默认值预填，可按需调整')}
                  </Text>
                )}
              </>
            )}
          </>
        )}
      </SheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  value: { textAlign: 'right' },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  notice: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.card, gap: spacing.xs },
  noticeHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  noticeTitle: { flex: 1, fontWeight: '500' },
  noticeList: { paddingLeft: spacing.lg, gap: 2 },
  hint: { marginTop: spacing.xs, paddingHorizontal: spacing.xs },
});
