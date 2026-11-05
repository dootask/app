import { ArrowUpFromLine, CalendarClock, Check, CircleDot, ListPlus, Plus, Trash2, UserRound } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { inputTypography, radius, size, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { Rect } from '../dialog/ActionMenu';
import type { WebUser } from '../dialog/message/types';
import { formatDay, formatTime } from '../dialog/parts';
import { flowColor, taskApi, type Msg } from './api';
import { confirmAlert } from './confirm';
import { MEMBER_LIMIT, MemberSheet } from './TaskProps';
import { AddRow, AvatarStack, RowSeparator, SectionButton, SHEET_ROW_INDENT, SheetRow, TaskSection } from './TaskSection';
import { TaskTimeSheet } from './TaskTimeSheet';
import { formatRange } from './times';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { Subtask, WebTask } from './useTaskSession';
import { useTimesChange } from './useTimesChange';

export const SUBTASK_TEXTS = [
  '子任务', '添加子任务', '请输入子任务名称', '状态', '已完成', '未完成', '计划时间', '负责人', '未设置', '修改负责人', '升级为主任务',
  '你确定要将子任务【(*)】升级为主任务吗？', '删除', '删除子任务', '你确定要删除子任务【(*)】吗？', '任务描述不能为空',
] as const;

const CHECK_SIZE = 22;
const ROW_INDENT = spacing.lg + CHECK_SIZE + spacing.md;

/** 子任务有自己的截止时间（没完成、设了时间且与主任务不同，同网页 showSubTime）；否则跟着主任务 */
export function ownTime(subtask: Subtask, mainEndAt: number): boolean {
  return !subtask.completeAt && subtask.endAt > 0 && subtask.endAt !== mainEndAt;
}

/** 要定位的子任务；seq 变化时重新定位（同一个子任务再次被打开） */
export interface SubtaskFocus {
  id: number;
  seq: number;
}

/**
 * 子任务的编辑弹窗（盖住整页，由任务页渲染在滚动内容之外）
 */
export function useSubtasks(task: WebTask, defaultTime: [string, string], language: string, users: Record<number, WebUser>, colors: Colors,
  openStatusMenu: (taskId: number, anchor: Rect) => void) {
  const [editing, setEditing] = useState(0);
  // 被删除或升为主任务后不在列表里，弹窗随之消失
  const subtask = task.subtasks.find((item) => item.id === editing);

  const sheets = subtask ? (
    <SubtaskEditor
      key={subtask.id}
      subtask={subtask}
      mainEndAt={task.endAt}
      defaultTime={defaultTime}
      language={language}
      users={users}
      colors={colors}
      openStatusMenu={openStatusMenu}
      onClose={() => setEditing(0)}
    />
  ) : null;

  return { sheets, edit: setEditing };
}

/**
 * 子任务列表：左侧完成圈，名称，工作流状态与截止时间，负责人头像；点按弹出编辑。
 * 底部输入名称添加，回车连续添加。没有子任务时只在能编辑时显示
 */
export function TaskSubtasks({ task, users, editable, focus, startAdding, colors, onEdit, onToggle, onReveal, onRevealInput }: {
  task: WebTask;
  users: Record<number, WebUser>;
  editable: boolean;
  focus: SubtaskFocus | null;
  /** 从属性的加号里添加：一出现就是输入框 */
  startAdding?: boolean;
  colors: Colors;
  onEdit: (id: number) => void;
  /** 点完成圈 */
  onToggle: (subtask: Subtask, anchor: Rect) => void;
  /** 滚动到这一行 */
  onReveal: (view: ComponentRef<typeof View>) => void;
  /** 添加的输入框获得焦点：滚到键盘上方 */
  onRevealInput: (view: ComponentRef<typeof View>) => void;
}) {
  const [adding, setAdding] = useState(!!startAdding);
  const { subtasks } = task;
  if (!editable && subtasks.length === 0) return null;

  return (
    <TaskSection
      title={t('子任务')}
      count={subtasks.length}
      action={editable && subtasks.length > 0 && !adding
        ? <SectionButton icon={Plus} label={t('添加子任务')} colors={colors} onPress={() => setAdding(true)} />
        : undefined}
      colors={colors}
    >
      {subtasks.map((item, index) => (
        <View key={item.id}>
          {index > 0 && <RowSeparator left={ROW_INDENT} colors={colors} />}
          <SubtaskRow
            subtask={item}
            users={users}
            editable={editable}
            focusSeq={focus?.id === item.id ? focus.seq : 0}
            colors={colors}
            onPress={() => onEdit(item.id)}
            onToggle={(anchor) => onToggle(item, anchor)}
            onReveal={onReveal}
          />
        </View>
      ))}
      {editable && (adding
        ? (
          <>
            {subtasks.length > 0 && <RowSeparator left={ROW_INDENT} colors={colors} />}
            <AddInput taskId={task.id} colors={colors} onFocus={onRevealInput} onDone={() => setAdding(false)} />
          </>
        )
        : subtasks.length === 0 && <AddRow icon={ListPlus} label={t('添加子任务')} colors={colors} onPress={() => setAdding(true)} />)}
    </TaskSection>
  );
}

/** 完成圈：点了切换完成，有工作流时弹出状态菜单 */
function StatusMark({ subtask, editable, colors, onToggle }: {
  subtask: Subtask; editable: boolean; colors: Colors; onToggle: (anchor: Rect) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const done = subtask.completeAt > 0;
  const press = () => {
    if (ref.current) measureInWindow(ref.current).then(onToggle).catch(() => {});
  };
  return (
    <Pressable ref={ref} hitSlop={10} disabled={!editable} onPress={press}>
      <View style={[styles.check, done ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
        {done && <Icon icon={Check} color="#FFFFFF" size={14} />}
      </View>
    </Pressable>
  );
}

function SubtaskRow({ subtask, users, editable, focusSeq, colors, onPress, onToggle, onReveal }: {
  subtask: Subtask;
  users: Record<number, WebUser>;
  editable: boolean;
  focusSeq: number;
  colors: Colors;
  onPress: () => void;
  onToggle: (anchor: Rect) => void;
  onReveal: (view: ComponentRef<typeof View>) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const highlight = useSharedValue(0);
  const highlightStyle = useAnimatedStyle(() => ({ opacity: highlight.get() }));
  const done = subtask.completeAt > 0;
  // 设了时间就显示（与主任务相同也显示），完成后不显示
  const showTime = !done && subtask.endAt > 0;
  const [now] = useState(Date.now);
  const timeColor = subtask.endAt < now ? colors.danger
    : new Date(subtask.endAt).toDateString() === new Date(now).toDateString() ? colors.warning : colors.text3;

  // 被定位：滚到这一行并闪一下底色
  useEffect(() => {
    if (!focusSeq) return undefined;
    const timer = setTimeout(() => {
      if (ref.current) onReveal(ref.current);
      highlight.set(withSequence(withTiming(1, { duration: 250 }), withDelay(1200, withTiming(0, { duration: 600 }))));
    }, 300);
    return () => clearTimeout(timer);
  }, [focusSeq, onReveal, highlight]);

  return (
    <View ref={ref} collapsable={false}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.primarySoft }, highlightStyle]} />
      <Pressable
        disabled={!editable}
        onPress={onPress}
        style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
      >
        <StatusMark subtask={subtask} editable={editable} colors={colors} onToggle={onToggle} />
        <View style={styles.main}>
          <Text
            style={[typography.callout, { color: done ? colors.text3 : colors.text }, done && styles.done]}
            numberOfLines={2}
          >
            {subtask.name}
          </Text>
          {(subtask.flow || showTime) && (
            <View style={styles.meta}>
              {subtask.flow && <FlowTag flow={subtask.flow} colors={colors} />}
              {showTime && <Text style={[typography.caption, { color: timeColor }]}>{`${formatDay(subtask.endAt)} ${formatTime(subtask.endAt)}`}</Text>}
            </View>
          )}
        </View>
        {subtask.owners.length > 0 && <AvatarStack ids={subtask.owners} users={users} max={3} />}
      </Pressable>
    </View>
  );
}

/** 工作流状态标签：状态色的字，压在同色的淡底上 */
function FlowTag({ flow, colors }: { flow: NonNullable<Subtask['flow']>; colors: Colors }) {
  const color = flowColor(flow.color, flow.status, colors);
  return (
    <View style={[styles.flowTag, { backgroundColor: colors.fill }]}>
      <View style={[styles.flowDot, { backgroundColor: color }]} />
      <Text style={[typography.caption2, { color: colors.text2 }]} numberOfLines={1}>{flow.name}</Text>
    </View>
  );
}

/** 输入名称添加，回车提交后清空继续输入；失焦时没有内容就收起 */
function AddInput({ taskId, colors, onFocus, onDone }: {
  taskId: number; colors: Colors; onFocus: (view: ComponentRef<typeof View>) => void; onDone: () => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = () => {
    if (busy) return;
    if (!name.trim()) {
      onDone();
      return;
    }
    setBusy(true);
    taskApi.addSub(taskId, name).then(() => setName(''), toastError).finally(() => setBusy(false));
  };
  return (
    <View ref={ref} style={styles.row}>
      <View style={[styles.check, { borderColor: colors.text4, borderStyle: 'dashed' }]} />
      <TextInput
        value={name}
        onChangeText={setName}
        autoFocus
        placeholder={t('请输入子任务名称')}
        placeholderTextColor={colors.text4}
        selectionColor={colors.primary}
        returnKeyType="next"
        submitBehavior="submit"
        maxLength={255}
        onSubmitEditing={submit}
        onFocus={() => ref.current && onFocus(ref.current)}
        onBlur={() => !name.trim() && onDone()}
        style={[inputTypography.callout, styles.input, { color: colors.text }]}
      />
      {busy && <ActivityIndicator size="small" color={colors.text3} />}
    </View>
  );
}

/**
 * 编辑子任务：名称、状态、计划时间、负责人，升为主任务、删除。
 * 时间与负责人换成对应的弹窗，关掉后回到这里
 */
function SubtaskEditor({ subtask, mainEndAt, defaultTime, language, users, colors, openStatusMenu, onClose }: {
  subtask: Subtask;
  mainEndAt: number;
  defaultTime: [string, string];
  language: string;
  users: Record<number, WebUser>;
  colors: Colors;
  openStatusMenu: (taskId: number, anchor: Rect) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'detail' | 'time' | 'owners'>('detail');
  const own = ownTime(subtask, mainEndAt);
  const times = useTimesChange({ id: subtask.id, startAt: subtask.startAt, endAt: subtask.endAt, subtask: own ? 'own' : 'follow' }, colors);
  const back = () => setStep('detail');

  const save = useCallback((call: Promise<Msg>) => call.then(toastMsg, (error: unknown) => {
    toastError(error);
    throw error;
  }), []);

  return (
    <>
      {step === 'detail' && (
        <SubtaskDetail subtask={subtask} own={own} users={users} colors={colors} openStatusMenu={openStatusMenu} onStep={setStep} onClose={onClose} />
      )}
      {step === 'time' && (
        <TaskTimeSheet
          title={t('计划时间')}
          start={subtask.startAt}
          end={subtask.endAt}
          defaultTime={defaultTime}
          language={language}
          clearable={subtask.startAt > 0}
          colors={colors}
          onSubmit={(range) => times.change(range)}
          onClose={back}
        />
      )}
      {step === 'owners' && (
        <MemberSheet
          members={() => taskApi.members(subtask.id)}
          title={t('修改负责人')}
          initial={subtask.owners}
          limit={MEMBER_LIMIT}
          colors={colors}
          onSubmit={(owners) => save(taskApi.setOwners(subtask.id, owners))}
          onClose={back}
        />
      )}
      {times.sheet}
    </>
  );
}

function SubtaskDetail({ subtask, own, users, colors, openStatusMenu, onStep, onClose }: {
  subtask: Subtask;
  own: boolean;
  users: Record<number, WebUser>;
  colors: Colors;
  openStatusMenu: (taskId: number, anchor: Rect) => void;
  onStep: (step: 'time' | 'owners') => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(subtask.name);
  const statusRef = useRef<ComponentRef<typeof View>>(null);

  const rename = () => {
    const next = name.trim();
    if (!next) {
      setName(subtask.name);
      return;
    }
    if (next !== subtask.name) taskApi.update(subtask.id, { name: next }).then(toastMsg, toastError);
  };

  const pressStatus = () => {
    if (statusRef.current) measureInWindow(statusRef.current).then((anchor) => openStatusMenu(subtask.id, anchor)).catch(() => {});
  };

  const upgrade = (close: () => void) => {
    confirmAlert({ title: t('升级为主任务'), message: t('你确定要将子任务【(*)】升级为主任务吗？', subtask.name) })
      .then(() => taskApi.upgrade(subtask.id))
      .then((res) => {
        toastMsg(res);
        close();
        // 同网页：升级后打开它
        taskApi.open(subtask.id).catch(() => {});
      }, (error: unknown) => error instanceof Error && error.message && toastError(error));
  };

  const remove = (close: () => void) => {
    confirmAlert({ title: t('删除子任务'), message: t('你确定要删除子任务【(*)】吗？', subtask.name), okText: t('删除'), destructive: true })
      .then(() => taskApi.remove(subtask.id))
      .then((res) => {
        toastMsg(res);
        close();
      }, (error: unknown) => error instanceof Error && error.message && toastError(error));
  };

  const status = subtask.flow
    ? <Text style={[typography.callout, { color: flowColor(subtask.flow.color, subtask.flow.status, colors) }]}>{subtask.flow.name}</Text>
    : <Text style={[typography.callout, { color: subtask.completeAt ? colors.primaryText : colors.text }]}>{t(subtask.completeAt ? '已完成' : '未完成')}</Text>;

  return (
    <BottomSheet title={t('子任务')} onClose={onClose}>
      {({ close }) => (
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* 输入框去掉内边距放进定高的底里居中：多行输入框的文字默认贴顶 */}
          <View style={[styles.name, { backgroundColor: colors.fill }]}>
            <TextInput
              value={name}
              onChangeText={setName}
              onBlur={rename}
              onSubmitEditing={rename}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              maxLength={255}
              selectionColor={colors.primary}
              style={[inputTypography.body, styles.nameInput, { color: colors.text }]}
            />
          </View>
          <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
            <View ref={statusRef} collapsable={false}>
              <SheetRow icon={CircleDot} label={t('状态')} colors={colors} onPress={pressStatus}>{status}</SheetRow>
            </View>
            <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
            <SheetRow icon={CalendarClock} label={t('计划时间')} colors={colors} onPress={() => onStep('time')}>
              {subtask.startAt > 0 && subtask.endAt > 0
                ? <Text style={[typography.callout, styles.value, { color: own ? colors.text : colors.text3 }]}>{formatRange(subtask.startAt, subtask.endAt)}</Text>
                : <Text style={[typography.callout, { color: colors.text4 }]}>{t('未设置')}</Text>}
            </SheetRow>
            <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
            <SheetRow icon={UserRound} label={t('负责人')} colors={colors} onPress={() => onStep('owners')}>
              {subtask.owners.length > 0
                ? <AvatarStack ids={subtask.owners} users={users} max={5} />
                : <Text style={[typography.callout, { color: colors.text4 }]}>{t('未设置')}</Text>}
            </SheetRow>
          </View>
          <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
            <SheetRow icon={ArrowUpFromLine} label={t('升级为主任务')} colors={colors} onPress={() => upgrade(close)} />
            <RowSeparator left={SHEET_ROW_INDENT} colors={colors} />
            <SheetRow icon={Trash2} label={t('删除')} danger colors={colors} onPress={() => remove(close)} />
          </View>
        </ScrollView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: size.rowSingle, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  check: { width: CHECK_SIZE, height: CHECK_SIZE, borderRadius: CHECK_SIZE / 2, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  flowTag: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 18, paddingHorizontal: 6, borderRadius: 4, flexShrink: 1 },
  flowDot: { width: 6, height: 6, borderRadius: 3 },
  main: { flex: 1, gap: 2 },
  done: { textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: { flex: 1, paddingVertical: spacing.xs },
  body: { paddingBottom: spacing.md, gap: spacing.md },
  name: { marginHorizontal: spacing.page, minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.block },
  nameInput: { maxHeight: 104, padding: 0, margin: 0 },
  group: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  value: { textAlign: 'right' },
});
