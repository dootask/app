import { Check, ChevronLeft, CircleDot, Columns3, FolderKanban, UserRound, Users } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { MenuRequest } from '../dialog/ActionMenu';
import type { WebMember, WebUser } from '../dialog/message/types';
import { flowColor, taskApi, type FlowItem, type Place } from './api';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AvatarStack, RowSeparator, SHEET_ROW_INDENT, SheetRow } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';

export const MOVE_TEXTS = [
  '移动任务', '复制任务', '移动', '复制', '移动后', '复制后', '项目', '列表', '状态', '负责人', '协助人员', '请选择', '未设置',
  '已完成', '未完成', '选择项目', '选择列表', '修改负责人', '修改协助人员', '搜索', '暂无', '加载失败',
] as const;

type Step = 'form' | 'project' | 'column' | 'owners' | 'assists';

/** 目标项目的工作流状态与成员 */
interface Target {
  projectId: number;
  flow: FlowItem[];
  members: WebMember[];
}

/**
 * 移动 / 复制任务（同网页 TaskMove）：选项目、列表，再定目标项目里的状态（有工作流时必选）、负责人与协助人员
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
  const [project, setProject] = useState<Place>({ id: origin.projectId, name: origin.projectName });
  const [column, setColumn] = useState<Place | null>({ id: origin.columnId, name: origin.columnName });
  const [target, setTarget] = useState<Target | null>(null);
  const [failed, setFailed] = useState(false);
  const [flowItemId, setFlowItemId] = useState(origin.flow?.id ?? 0);
  const [complete, setComplete] = useState<boolean>();
  const [owners, setOwners] = useState<number[]>([]);
  const [assists, setAssists] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const statusRef = useRef<ComponentRef<typeof View>>(null);
  const ready = target?.projectId === project.id;

  useEffect(() => {
    let stale = false;
    Promise.all([taskApi.moveFlow(origin.id, project.id), taskApi.members(origin.id, project.id)]).then(([flow, members]) => {
      if (stale) return;
      const ids = new Set(members.map((item) => item.userid));
      setTarget({ projectId: project.id, flow, members });
      setOwners(origin.owners.filter((id) => ids.has(id)));
      setAssists(origin.assists.filter((id) => ids.has(id)));
    }, () => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [origin, project.id]);

  const users = useMemo(() => Object.fromEntries((target?.members ?? []).map((item) => [item.userid, item])) as Record<number, WebUser>, [target]);

  const pickProject = (next: Place) => {
    setStep('column');
    if (next.id === project.id) return;
    setProject(next);
    setColumn(null);
    setTarget(null);
    setFailed(false);
    setFlowItemId(next.id === origin.projectId ? origin.flow?.id ?? 0 : 0);
    setComplete(undefined);
  };

  const flow = ready ? target.flow : [];
  const flowItem = flow.find((item) => item.id === flowItemId);
  const done = complete ?? origin.completeAt > 0;
  const unchanged = !copy && project.id === origin.projectId && column?.id === origin.columnId;
  const valid = ready && !!column && (flow.length === 0 || !!flowItem) && !unchanged;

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
    if (!column) return;
    setSaving(true);
    taskApi.move(origin.id, { copy, projectId: project.id, columnId: column.id, flowItemId: flowItem?.id ?? 0, complete, owners, assists })
      .then((res) => {
        toastMsg(res);
        close();
      }, toastError)
      .finally(() => setSaving(false));
  };

  const back = () => setStep('form');

  if (step === 'project') {
    return (
      <PlaceSheet
        title={t('选择项目')}
        searchable
        load={() => taskApi.moveProjects(origin.id)}
        selected={project.id}
        colors={colors}
        onPick={pickProject}
        onClose={back}
        onBack={back}
      />
    );
  }
  if (step === 'column') {
    return (
      <PlaceSheet
        key={project.id}
        title={t('选择列表')}
        load={() => taskApi.moveColumns(project.id)}
        selected={column?.id ?? 0}
        colors={colors}
        onPick={(next) => {
          setColumn(next);
          back();
        }}
        onClose={back}
        onBack={back}
      />
    );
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
          <SheetRow icon={FolderKanban} label={t('项目')} colors={colors} onPress={() => setStep('project')}>
            <Text style={[typography.callout, styles.value, { color: colors.text }]} numberOfLines={1}>{project.name}</Text>
          </SheetRow>
          <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
          <SheetRow icon={Columns3} label={t('列表')} colors={colors} onPress={() => setStep('column')}>
            {column
              ? <Text style={[typography.callout, styles.value, { color: colors.text }]} numberOfLines={1}>{column.name}</Text>
              : placeholder(t('请选择'))}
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

/** 选项目 / 列表：单选列表，项目可搜索 */
export function PlaceSheet({ title, searchable, load, selected, colors, onPick, onClose, onBack }: {
  title: string;
  searchable?: boolean;
  load: () => Promise<Place[]>;
  selected: number;
  colors: Colors;
  onPick: (place: Place) => void;
  /** 关闭（右上角、下滑） */
  onClose: () => void;
  /** 有上一步时给：左上角显示返回 */
  onBack?: () => void;
}) {
  const [list, setList] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [key, setKey] = useState('');
  const [loader] = useState(() => load);

  useEffect(() => {
    loader().then(setList, () => setFailed(true));
  }, [loader]);

  const word = key.trim().toLowerCase();
  const shown = list && word ? list.filter((item) => item.name.toLowerCase().includes(word)) : list;

  return (
    <BottomSheet
      title={title}
      fill
      onClose={onClose}
      left={onBack && (
        <Pressable onPress={onBack} hitSlop={10} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={ChevronLeft} color={colors.text2} size={24} />
        </Pressable>
      )}
    >
      {searchable && (
        <TextInput
          value={key}
          onChangeText={setKey}
          placeholder={t('搜索')}
          placeholderTextColor={colors.text3}
          selectionColor={colors.primary}
          style={[inputTypography.body, styles.search, { backgroundColor: colors.fill, color: colors.text }]}
        />
      )}
      {!shown && (
        <View style={styles.loading}>
          {failed
            ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
            : <ActivityIndicator color={colors.text3} />}
        </View>
      )}
      {!!shown && (
        <FlatList
          data={shown}
          keyExtractor={(item) => `${item.id}`}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={[typography.subhead, styles.empty, { color: colors.text3 }]}>{t('暂无')}</Text>}
          renderItem={({ item }) => (
            <Pressable onPress={() => onPick(item)} style={({ pressed: down }) => [styles.place, down && { backgroundColor: colors.fillPressed }]}>
              <Text style={[typography.body, styles.placeName, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
              {item.id === selected && <Icon icon={Check} color={colors.primaryText} size={20} />}
            </Pressable>
          )}
        />
      )}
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
  search: { marginHorizontal: spacing.page, marginBottom: spacing.sm, minHeight: 40, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  empty: { paddingVertical: spacing.xxl, textAlign: 'center' },
  place: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.page },
  placeName: { flex: 1 },
});
