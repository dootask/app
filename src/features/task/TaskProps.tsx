import * as Haptics from 'expo-haptics';
import { CalendarClock, CalendarPlus, Eye, Flag, PencilLine, Repeat, Tag, Trash2, UserRound, UsersRound, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showInputModal } from '../../ui/InputModal';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { MenuItem, MenuRequest, Rect } from '../dialog/ActionMenu';
import type { WebMember, WebUser } from '../dialog/message/types';
import { formatDay, formatTime } from '../dialog/parts';
import { MemberPicker } from '../dialog/TodoSetSheet';
import { taskApi, type Msg } from './api';
import { confirmAlert } from './confirm';
import { DELAY_TEXTS, DelaySheet } from './DelaySheet';
import { TAG_TEXTS, TagPill, TagSheet } from './TagSheet';
import { TaskTimeSheet, TIME_SHEET_TEXTS } from './TaskTimeSheet';
import { formatCountdown, formatRange } from './times';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';
import { TIMES_CHANGE_TEXTS, useTimesChange } from './useTimesChange';

const LOOPS = [
  { key: 'never', label: '从不' },
  { key: 'day', label: '每天' },
  { key: 'weekdays', label: '工作日' },
  { key: 'week', label: '每周' },
  { key: 'twoweeks', label: '每两周' },
  { key: 'month', label: '每月' },
  { key: 'year', label: '每年' },
] as const;

export const PROPS_TEXTS = [
  ...DELAY_TEXTS, ...TAG_TEXTS, ...TIME_SHEET_TEXTS, ...TIMES_CHANGE_TEXTS, ...LOOPS.map((item) => item.label),
  '属性', '负责人', '协助人员', '计划时间', '优先级', '标签', '可见性', '重复周期', '未设置', '项目人员', '任务人员', '指定成员', '项目人员可见',
  '任务人员可见', '任务延期', '修改时间', '清除时间', '超期未完成', '下个周期', '自定义', '每(*)天', '天数', '修改负责人', '修改协助人员',
  '选择指定人员', '最多只能选择(*)个', '你当前是负责人，确定要转为协助人员吗？', '周期任务的子任务时间将被重置，是否继续？', '确定', '加载失败', '暂无',
] as const;

/** 负责人、协助人员最多几个（同网页） */
export const MEMBER_LIMIT = 10;
const DAY_MS = 24 * 3600 * 1000;
/** setTimeout 能等的最长时间 */
const MAX_TIMEOUT = 2 ** 31 - 1;

function loopLabel(loop: string): string {
  const item = LOOPS.find((entry) => entry.key === (loop || 'never'));
  if (item) return t(item.label);
  return /^\d+$/.test(loop) ? t('每(*)天', Number(loop)) : loop;
}

type Picking = 'owners' | 'assists' | 'visibility';

/**
 * 任务属性的编辑操作与弹窗（弹窗要盖住整页，由任务页渲染在滚动内容之外）
 */
export function useTaskProps(task: WebTask, userId: number, defaultTime: [string, string], language: string, colors: Colors,
  openMenu: (request: MenuRequest) => void) {
  const [sheet, setSheet] = useState<'time' | 'delay' | 'tags' | Picking | null>(null);
  const times = useTimesChange(task, colors);
  const { id } = task;

  const menu = useCallback((anchor: Rect, items: MenuItem[] | MenuItem[][]) => {
    Haptics.selectionAsync().catch(() => {});
    const groups = Array.isArray(items[0]) ? items as MenuItem[][] : [items as MenuItem[]];
    openMenu({ anchor, align: 'right', inset: spacing.page, groups });
  }, [openMenu]);

  const save = useCallback((call: Promise<Msg>) => call.then(toastMsg, (error: unknown) => {
    toastError(error);
    throw error;
  }), []);

  const pressTime = (anchor: Rect) => {
    if (!(task.startAt > 0 && task.endAt > 0)) {
      setSheet('time');
      return;
    }
    menu(anchor, [
      [
        { key: 'delay', label: t('任务延期'), icon: CalendarPlus, onPress: () => setSheet('delay') },
        { key: 'edit', label: t('修改时间'), icon: PencilLine, onPress: () => setSheet('time') },
      ],
      [{ key: 'clear', label: t('清除时间'), icon: Trash2, danger: true, onPress: () => times.change({ start: 0, end: 0 }).catch(() => {}) }],
    ]);
  };

  const pressPriority = (anchor: Rect) => {
    taskApi.priorities().then((list) => menu(anchor, list.map((item) => ({
      key: String(item.level),
      label: item.name,
      dot: item.color,
      checked: item.level === task.priority?.level,
      onPress: () => {
        if (item.level !== task.priority?.level) save(taskApi.setPriority(id, item.level)).catch(() => {});
      },
    }))), toastError);
  };

  const pressVisibility = (anchor: Rect) => {
    menu(anchor, [
      ...[1, 2].map((value) => ({
        key: String(value),
        label: t(value === 1 ? '项目人员' : '任务人员'),
        checked: task.visibility === value,
        onPress: () => {
          if (task.visibility !== value) save(taskApi.setVisibility(id, value)).catch(() => {});
        },
      })),
      { key: '3', label: t('指定成员'), checked: task.visibility === 3, onPress: () => setSheet('visibility') },
    ]);
  };

  const setLoop = (loop: string | number) => {
    const turningOn = (task.loop || 'never') === 'never' && loop !== 'never' && task.subtasks.length > 0;
    (turningOn ? confirmAlert({ title: t('周期任务的子任务时间将被重置，是否继续？') }) : Promise.resolve())
      .then(() => save(taskApi.setLoop(id, loop)))
      .catch(() => {});
  };

  const customLoop = () => {
    showInputModal({
      title: t('重复周期'),
      value: /^\d+$/.test(task.loop) ? task.loop : '',
      placeholder: t('天数'),
      keyboardType: 'number-pad',
      maxLength: 3,
      onOk: (value) => {
        const days = Number(value);
        if (!(Number.isInteger(days) && days > 0)) return Promise.reject(new Error(''));
        if (String(days) !== task.loop) setLoop(days);
        return Promise.resolve();
      },
    });
  };

  const pressLoop = (anchor: Rect) => {
    const current = task.loop || 'never';
    menu(anchor, [
      ...LOOPS.map((item) => ({
        key: item.key,
        label: t(item.label),
        checked: item.key === current,
        onPress: () => {
          if (item.key !== current) setLoop(item.key);
        },
      })),
      { key: 'custom', label: t('自定义'), checked: /^\d+$/.test(current), onPress: customLoop },
    ]);
  };

  const close = () => setSheet(null);

  const sheets: ReactNode = (
    <>
      {sheet === 'time' && (
        <TaskTimeSheet
          title={t('计划时间')}
          start={task.startAt}
          end={task.endAt}
          defaultTime={defaultTime}
          language={language}
          colors={colors}
          onSubmit={(range) => times.change(range)}
          onClose={close}
        />
      )}
      {sheet === 'delay' && (
        <DelaySheet
          endAt={task.endAt}
          offDuty={defaultTime[1]}
          colors={colors}
          onSubmit={(end, desc) => times.change({ start: task.startAt, end }, desc)}
          onClose={close}
        />
      )}
      {sheet === 'tags' && <TagSheet taskId={id} current={task.tags} colors={colors} onClose={close} />}
      {sheet === 'owners' && (
        <MemberSheet
          taskId={id}
          title={t('修改负责人')}
          initial={task.owners}
          limit={MEMBER_LIMIT}
          colors={colors}
          onSubmit={(owners) => save(taskApi.setOwners(id, owners))}
          onClose={close}
        />
      )}
      {sheet === 'assists' && (
        <MemberSheet
          taskId={id}
          title={t('修改协助人员')}
          initial={task.assists}
          limit={MEMBER_LIMIT}
          colors={colors}
          onSubmit={(assists) => {
            const toAssist = task.owners.includes(userId) && assists.includes(userId) && !task.assists.includes(userId);
            return (toAssist ? confirmAlert({ title: t('你当前是负责人，确定要转为协助人员吗？') }) : Promise.resolve())
              .then(() => save(taskApi.setAssists(id, assists)));
          }}
          onClose={close}
        />
      )}
      {sheet === 'visibility' && (
        <MemberSheet
          taskId={id}
          title={t('选择指定人员')}
          initial={task.visibility === 3 ? task.visibilityUsers : []}
          required
          colors={colors}
          onSubmit={(users) => save(taskApi.setVisibility(id, 3, users))}
          onClose={close}
        />
      )}
      {times.sheet}
    </>
  );

  return {
    sheets,
    pressTime,
    pressPriority,
    pressVisibility,
    pressLoop,
    pressTags: () => setSheet('tags'),
    pressOwners: () => setSheet('owners'),
    pressAssists: () => setSheet('assists'),
  };
}

export type TaskPropsActions = ReturnType<typeof useTaskProps>;

/**
 * 属性卡片：负责人、协助人员、计划时间（含截止提示）、优先级、标签、可见性、重复周期。
 * 能编辑时都列出（没设置的显示「未设置」），点按编辑；只读时只列有值的
 */
export function TaskProps({ task, users, editable, colors, actions }: {
  task: WebTask;
  users: Record<number, WebUser>;
  editable: boolean;
  colors: Colors;
  actions: TaskPropsActions;
}) {
  const hasTime = task.startAt > 0 && task.endAt > 0;
  const loop = task.loop && task.loop !== 'never' ? task.loop : '';
  const unset = <Text style={[typography.callout, { color: colors.text4 }]}>{t('未设置')}</Text>;

  const rows: { key: string; icon: LucideIcon; label: string; set: boolean; onPress: (anchor: Rect) => void; content: ReactNode }[] = [
    {
      key: 'owners', icon: UserRound, label: t('负责人'), set: task.owners.length > 0, onPress: actions.pressOwners,
      content: <People ids={task.owners} users={users} colors={colors} />,
    },
    {
      key: 'assists', icon: UsersRound, label: t('协助人员'), set: task.assists.length > 0, onPress: actions.pressAssists,
      content: <People ids={task.assists} users={users} colors={colors} />,
    },
    {
      key: 'time', icon: CalendarClock, label: t('计划时间'), set: hasTime, onPress: actions.pressTime,
      content: (
        <View style={styles.end}>
          <Text style={[typography.callout, styles.value, { color: colors.text }]}>{hasTime ? formatRange(task.startAt, task.endAt) : ''}</Text>
          <Deadline endAt={task.endAt} completed={task.completeAt > 0} colors={colors} />
        </View>
      ),
    },
    {
      key: 'priority', icon: Flag, label: t('优先级'), set: !!task.priority, onPress: actions.pressPriority,
      content: task.priority && (
        <View style={styles.inline}>
          <View style={[styles.dot, { backgroundColor: task.priority.color || colors.text3 }]} />
          <Text style={[typography.callout, { color: colors.text }]} numberOfLines={1}>{task.priority.name}</Text>
        </View>
      ),
    },
    {
      key: 'tags', icon: Tag, label: t('标签'), set: task.tags.length > 0, onPress: actions.pressTags,
      content: <View style={styles.tags}>{task.tags.map((tag) => <TagPill key={tag.name} tag={tag} />)}</View>,
    },
    {
      key: 'visibility', icon: Eye, label: t('可见性'), set: true, onPress: actions.pressVisibility,
      content: task.visibility === 3
        ? <People ids={task.visibilityUsers} users={users} colors={colors} />
        : <Text style={[typography.callout, { color: colors.text }]}>{t(task.visibility === 2 ? '任务人员可见' : '项目人员可见')}</Text>,
    },
    {
      key: 'loop', icon: Repeat, label: t('重复周期'), set: !!loop, onPress: actions.pressLoop,
      content: (
        <View style={styles.end}>
          <Text style={[typography.callout, { color: colors.text }]}>{loopLabel(loop)}</Text>
          {task.loopAt > 0 && (
            <Text style={[typography.caption, { color: colors.text3 }]}>
              {`${t('下个周期')} ${formatDay(task.loopAt)} ${formatTime(task.loopAt)}`}
            </Text>
          )}
        </View>
      ),
    },
  ].filter((row) => editable || row.set);

  return (
    <View style={styles.section}>
      <Text style={[typography.footnote, styles.title, { color: colors.text3 }]}>{t('属性')}</Text>
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {rows.map((row, index) => (
          <PropRow key={row.key} icon={row.icon} label={row.label} first={index === 0} editable={editable} colors={colors} onPress={row.onPress}>
            {row.set ? row.content : unset}
          </PropRow>
        ))}
      </View>
    </View>
  );
}

function PropRow({ icon, label, first, editable, colors, onPress, children }: {
  icon: LucideIcon; label: string; first: boolean; editable: boolean; colors: Colors; onPress: (anchor: Rect) => void; children: ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const press = () => {
    if (ref.current) measureInWindow(ref.current).then(onPress).catch(() => {});
  };
  return (
    <View ref={ref} collapsable={false}>
      {!first && <View style={[styles.separator, { backgroundColor: colors.separator }]} />}
      <Pressable
        disabled={!editable}
        onPress={press}
        style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
      >
        <Icon icon={icon} color={colors.text3} size={20} />
        <Text style={[typography.callout, styles.label, { color: colors.text2 }]} numberOfLines={1}>{label}</Text>
        <View style={styles.content}>{children}</View>
      </Pressable>
    </View>
  );
}

/** 人员：一个人显示头像与名字，多人只显示头像（最多 5 个，其余为 +N） */
function People({ ids, users, colors }: { ids: number[]; users: Record<number, WebUser>; colors: Colors }) {
  const shown = ids.length === 1 ? ids : ids.slice(0, 5);
  return (
    <View style={styles.inline}>
      {shown.map((userid) => {
        const user = users[userid];
        return <UserAvatar key={userid} userid={userid} uri={user?.userimg} name={user?.nickname ?? ''} bot={user?.bot} size={24} />;
      })}
      {ids.length === 1 && (
        <Text style={[typography.callout, styles.name, { color: colors.text }]} numberOfLines={1}>{users[ids[0]]?.nickname ?? ''}</Text>
      )}
      {ids.length > shown.length && <Text style={[typography.footnote, { color: colors.text3 }]}>{`+${ids.length - shown.length}`}</Text>}
    </View>
  );
}

/**
 * 截止提示：超期未完成；不到 24 小时时每秒倒计时（今天到期为橙色，否则蓝色）；完成后不显示
 */
function Deadline({ endAt, completed, colors }: { endAt: number; completed: boolean; colors: Colors }) {
  const [now, setNow] = useState(Date.now);
  const left = endAt - now;
  const active = endAt > 0 && !completed && left > 0;
  const far = left >= DAY_MS;

  useEffect(() => {
    if (!active) return undefined;
    // 还早时等到只剩 24 小时再开始走；走到 0 变为超期
    if (far) {
      const timer = setTimeout(() => setNow(Date.now()), Math.min(endAt - Date.now() - DAY_MS + 1000, MAX_TIMEOUT));
      return () => clearTimeout(timer);
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, far, endAt]);

  if (endAt <= 0 || completed) return null;
  if (left <= 0) return <Badge text={t('超期未完成')} color={colors.danger} />;
  if (far) return null;
  const today = new Date(endAt).toDateString() === new Date(now).toDateString();
  return <Badge text={formatCountdown(left)} color={today ? colors.warning : colors.link} />;
}

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Text style={[typography.caption, styles.badgeText, { color }]}>{text}</Text>
    </View>
  );
}

/**
 * 选人（负责人、协助人员、指定可见的人）：从项目成员里勾选，确定后提交；
 * limit 为最多几个，required 为不能一个不选
 */
export function MemberSheet({ taskId, title, initial, limit, required, loaded, colors, onSubmit, onClose }: {
  taskId: number; title: string; initial: number[]; limit?: number; required?: boolean; colors: Colors;
  /** 已取好的成员（如移动时目标项目的），不传时取任务所在项目的 */
  loaded?: WebMember[];
  /** resolve 后关闭，reject 留着弹窗 */
  onSubmit: (userids: number[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<WebMember[] | null>(loaded ?? null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(initial);
  const [saving, setSaving] = useState(false);
  const valid = !required || selected.length > 0;

  useEffect(() => {
    if (loaded) return;
    taskApi.members(taskId).then(setMembers).catch(() => setFailed(true));
  }, [taskId, loaded]);

  const toggle = (userid: number) => {
    if (selected.includes(userid)) {
      setSelected(selected.filter((item) => item !== userid));
    } else if (limit && selected.length >= limit) {
      showToast({ message: t('最多只能选择(*)个', limit), type: 'error' });
    } else {
      setSelected([...selected, userid]);
    }
  };

  const submit = (close: () => void) => {
    if (selected.length === initial.length && selected.every((userid) => initial.includes(userid))) {
      close();
      return;
    }
    setSaving(true);
    onSubmit(selected).then(close, () => {}).finally(() => setSaving(false));
  };

  return (
    <MemberPicker
      title={title}
      standalone
      members={members}
      failed={failed}
      selected={selected}
      colors={colors}
      onToggle={toggle}
      onBack={onClose}
      right={({ close }) => (
        <Pressable disabled={!valid || saving} onPress={() => submit(close)} hitSlop={8}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: valid ? colors.primaryText : colors.text4 }]}>{t('确定')}</Text>}
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: spacing.page, gap: spacing.sm },
  title: { paddingHorizontal: spacing.lg },
  card: { borderRadius: radius.card, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: spacing.lg + 20 + spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  label: { flexShrink: 0 },
  content: { flex: 1, alignItems: 'flex-end' },
  end: { alignItems: 'flex-end', gap: spacing.xs },
  value: { textAlign: 'right' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  name: { flexShrink: 1, marginLeft: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.xs },
  badge: { paddingHorizontal: spacing.sm, borderRadius: radius.pill, borderWidth: 1 },
  badgeText: { fontVariant: ['tabular-nums'] },
  action: { fontWeight: '600' },
});
