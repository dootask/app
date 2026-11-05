import { CircleDot, FolderKanban, UserRound, Users } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { t } from '../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { MenuRequest } from '../dialog/ActionMenu';
import type { WebMember, WebUser } from '../dialog/message/types';
import { flowColor, taskApi, type AddPlace, type FlowItem } from './api';
import { PLACE_PICKER_TEXTS, PlacePicker } from './PlacePicker';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AvatarStack, RowSeparator, SHEET_ROW_INDENT, SheetRow } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';

export const MOVE_TEXTS = [
  ...PLACE_PICKER_TEXTS,
  '移动任务', '复制任务', '移动', '复制', '移动后', '复制后', '移动到', '复制到', '状态', '负责人', '协助人员', '请选择', '未设置',
  '已完成', '未完成', '修改负责人', '修改协助人员', '加载失败',
] as const;

type Step = 'form' | 'place' | 'owners' | 'assists';

/** 目标项目的工作流状态与成员 */
interface Target {
  projectId: number;
  flow: FlowItem[];
  members: WebMember[];
}

/**
 * 移动 / 复制任务（同网页 TaskMove）：选项目里的列表（同新建任务的选择器），再定目标项目里的状态（有工作流时必选）、负责人与协助人员
 * 负责人、协助人员默认沿用，不在目标项目里的人去掉
 */
export function TaskMoveSheet({ task, copy, colors, openMenu, onClose }: {
  task: WebTask;
  copy: boolean;
  colors: Colors;
  openMenu: (request: MenuRequest) => void;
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
  const [saving, setSaving] = useState(false);
  const statusRef = useRef<ComponentRef<typeof View>>(null);
  const ready = target?.projectId === projectId;

  useEffect(() => {
    let stale = false;
    Promise.all([taskApi.moveFlow(origin.id, projectId), taskApi.members(origin.id, projectId)]).then(([flow, members]) => {
      if (stale) return;
      const ids = new Set(members.map((item) => item.userid));
      setTarget({ projectId, flow, members });
      setOwners(origin.owners.filter((id) => ids.has(id)));
      setAssists(origin.assists.filter((id) => ids.has(id)));
    }, () => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [origin, projectId]);

  const users = useMemo(() => Object.fromEntries((target?.members ?? []).map((item) => [item.userid, item])) as Record<number, WebUser>, [target]);

  const pickPlace = (next: AddPlace) => {
    setPlace(next);
    if (next.projectId === projectId) return;
    setTarget(null);
    setFailed(false);
    setFlowItemId(next.projectId === origin.projectId ? origin.flow?.id ?? 0 : 0);
    setComplete(undefined);
  };

  const flow = ready ? target.flow : [];
  const flowItem = flow.find((item) => item.id === flowItemId);
  const done = complete ?? origin.completeAt > 0;
  const unchanged = !copy && projectId === origin.projectId && place.columnId === origin.columnId;
  const valid = ready && (flow.length === 0 || !!flowItem) && !unchanged;

  const pickStatus = () => {
    if (!statusRef.current) return;
    measureInWindow(statusRef.current).then((anchor) => openMenu({
      anchor,
      align: 'right',
      inset: spacing.sm,
      groups: [flow.length > 0
        ? flow.map((item) => ({
          key: `${item.id}`,
          label: item.name,
          dot: flowColor(item.color, item.status, colors),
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
    })).catch(() => {});
  };

  const submit = (close: () => void) => {
    setSaving(true);
    taskApi.move(origin.id, { copy, projectId, columnId: place.columnId, flowItemId: flowItem?.id ?? 0, complete, owners, assists })
      .then((res) => {
        toastMsg(res);
        close();
      }, toastError)
      .finally(() => setSaving(false));
  };

  const back = () => setStep('form');

  if (step === 'place') {
    return <PlacePicker title={t(copy ? '复制到' : '移动到')} selected={place} colors={colors} onPick={pickPlace} onClose={back} onBack={back} />;
  }
  if ((step === 'owners' || step === 'assists') && ready) {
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
  }

  const placeholder = (text: string) => <Text style={[typography.callout, { color: colors.text4 }]}>{text}</Text>;
  const people = (ids: number[]) => (ids.length > 0 ? <AvatarStack ids={ids} users={users} max={5} /> : placeholder(t('未设置')));

  return (
    <BottomSheet
      title={t(copy ? '复制任务' : '移动任务')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={!valid || saving} onPress={() => submit(close)} hitSlop={8}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: valid ? colors.primaryText : colors.text4 }]}>{t(copy ? '复制' : '移动')}</Text>}
        </Pressable>
      )}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
          <SheetRow icon={FolderKanban} label={t(copy ? '复制到' : '移动到')} colors={colors} onPress={() => setStep('place')}>
            <Text style={[typography.callout, styles.value, { color: colors.text }]} numberOfLines={2}>
              {place.projectName}
              <Text style={{ color: colors.text3 }}>{'  /  '}</Text>
              {place.columnName}
            </Text>
          </SheetRow>
        </View>
        <Text style={[typography.footnote, styles.caption, { color: colors.text3 }]}>{t(copy ? '复制后' : '移动后')}</Text>
        <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
          {!ready && (
            <View style={styles.loading}>
              {failed
                ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
                : <ActivityIndicator color={colors.text3} />}
            </View>
          )}
          {ready && (
            <>
              <View ref={statusRef} collapsable={false}>
                <SheetRow icon={CircleDot} label={t('状态')} colors={colors} onPress={pickStatus}>
                  {flow.length > 0
                    ? flowItem
                      ? <Text style={[typography.callout, { color: flowColor(flowItem.color, flowItem.status, colors) }]}>{flowItem.name}</Text>
                      : placeholder(t('请选择'))
                    : <Text style={[typography.callout, { color: done ? colors.primaryText : colors.text }]}>{t(done ? '已完成' : '未完成')}</Text>}
                </SheetRow>
              </View>
              <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
              <SheetRow icon={UserRound} label={t('负责人')} colors={colors} onPress={() => setStep('owners')}>{people(owners)}</SheetRow>
              <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
              <SheetRow icon={Users} label={t('协助人员')} colors={colors} onPress={() => setStep('assists')}>{people(assists)}</SheetRow>
            </>
          )}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md, gap: spacing.sm },
  group: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  caption: { marginTop: spacing.sm, paddingHorizontal: spacing.page + spacing.lg },
  value: { textAlign: 'right' },
  action: { fontWeight: '600' },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
});
