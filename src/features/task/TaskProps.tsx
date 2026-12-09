import { Bot, CalendarClock, CalendarPlus, Check, ChevronDown, CircleDot, Eye, Flag, PencilLine, Plus, Repeat, RotateCcw, Tag, Trash2, Undo2, UserRound, UsersRound, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';

import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { UserAvatar } from '../../ui/Avatar';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showInputSheet } from '../../ui/InputSheet';
import { SheetAction } from '../../ui/SheetForm';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebMember, WebUser } from '../dialog/message/types';
import { formatDay, formatTime } from '../dialog/parts';
import { MemberPicker } from '../dialog/TodoSetSheet';
import { flowColor, taskApi, type CustomField, type Msg } from './api';
import { CUSTOM_FIELD_TEXTS, CustomFieldValue, isCustomFieldEmpty, useCustomFieldEditor } from './CustomFieldEditors';
import { resolveCustomFieldIcon } from './customFieldIcons';
import { confirmDialog } from '../../ui/Dialog';
import { DELAY_TEXTS, DelaySheet } from './DelaySheet';
import { TAG_TEXTS, TagPill, TagSheet } from './TagSheet';
import { TaskTimeSheet, TIME_SHEET_TEXTS } from './TaskTimeSheet';
import { formatCountdown, formatRange } from './times';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { TaskEmployeeStatus, WebTask } from './useTaskSession';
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
  ...DELAY_TEXTS, ...TAG_TEXTS, ...TIME_SHEET_TEXTS, ...TIMES_CHANGE_TEXTS, ...CUSTOM_FIELD_TEXTS, ...LOOPS.map((item) => item.label),
  '属性', '状态', '负责人', '协助人员', '计划时间', '优先级', '标签', '可见性', '重复周期', '未设置', '项目人员', '任务人员', '指定成员', '项目人员可见',
  '任务人员可见', '任务延期', '修改时间', '清除时间', '超期未完成', '下个周期', '自定义', '每(*)天', '重复周期（天）', '请输入1-999之间的整数', '修改负责人', '修改协助人员',
  '选择指定人员', '添加成员', '未指定成员', '最多只能选择(*)个', '你当前是负责人，确定要转为协助人员吗？', '周期任务的子任务时间将被重置，是否继续？', '确定', '加载失败', '重试', '暂无',
  'AI 员工', '交给 AI 员工', 'AI 干活中', 'AI 已完成，待审阅', 'AI 需要帮助', '没做成', '通过', '再改改', '重试', '收回',
  '写下要改的地方，(*)会按意见重做一版', '请写下要改的地方', '收回后(*)会停止干活并退出讨论区，确定收回吗？',
] as const;

/** 交给 AI 员工的状态标记（同网页 TaskEmployeeChip） */
const EMPLOYEE_STATUS: Record<TaskEmployeeStatus, { label: string; color: (colors: Colors) => string }> = {
  working: { label: 'AI 干活中', color: (colors) => colors.link },
  review: { label: 'AI 已完成，待审阅', color: (colors) => colors.primaryText },
  help: { label: 'AI 需要帮助', color: (colors) => colors.warning },
  failed: { label: '没做成', color: (colors) => colors.danger },
};

/** 属性行的「首行」高度：图标、标签与内容第一行（文字、头像、胶囊）都在这个高度里居中 */
const LINE = 26;
const ICON_SIZE = 18;
const LABEL_WIDTH = 72;
/** 文字上下补到首行高度 */
const padToLine = (style: TextStyle) => (LINE - (style.lineHeight ?? LINE)) / 2;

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
export function useTaskProps(task: WebTask, userId: number, defaultTime: [string, string], language: string, colors: Colors) {
  const [sheet, setSheet] = useState<'time' | 'delay' | 'tags' | Picking | null>(null);
  const times = useTimesChange(task, colors);
  const fieldEditor = useCustomFieldEditor({ language, colors });
  const { id } = task;

  const save = useCallback((call: Promise<Msg>) => call.then(toastMsg, (error: unknown) => {
    toastError(error);
    throw error;
  }), []);

  const pressTime = () => {
    if (!(task.startAt > 0 && task.endAt > 0)) {
      setSheet('time');
      return;
    }
    showActionSheet({ groups: [
      [
        { key: 'delay', label: t('任务延期'), icon: CalendarPlus, onPress: () => setSheet('delay') },
        { key: 'edit', label: t('修改时间'), icon: PencilLine, onPress: () => setSheet('time') },
      ],
      [{ key: 'clear', label: t('清除时间'), icon: Trash2, danger: true, onPress: () => times.change({ start: 0, end: 0 }).catch(() => {}) }],
    ] });
  };

  const pressPriority = () => {
    taskApi.priorities().then((list) => showActionSheet({ groups: [list.map((item) => ({
      key: String(item.level),
      label: item.name,
      dot: item.color,
      checked: item.level === task.priority?.level,
      onPress: () => {
        if (item.level !== task.priority?.level) save(taskApi.setPriority(id, item.level)).catch(() => {});
      },
    }))] }), toastError);
  };

  const pressVisibility = () => {
    // 指定成员但一个人都没有：直接选人（同网页的加号）
    if (task.visibility === 3 && task.visibilityUsers.length === 0) {
      setSheet('visibility');
      return;
    }
    showActionSheet({ groups: [[
      ...[1, 2].map((value): MenuItem => ({
        key: String(value),
        label: t(value === 1 ? '项目人员' : '任务人员'),
        checked: task.visibility === value,
        onPress: () => {
          if (task.visibility !== value) save(taskApi.setVisibility(id, value)).catch(() => {});
        },
      })),
      { key: '3', label: t('指定成员'), checked: task.visibility === 3, onPress: () => setSheet('visibility') },
    ]] });
  };

  const setLoop = (loop: string | number) => {
    const turningOn = (task.loop || 'never') === 'never' && loop !== 'never' && task.subtasks.length > 0;
    (turningOn ? confirmDialog({ title: t('周期任务的子任务时间将被重置，是否继续？') }) : Promise.resolve())
      .then(() => save(taskApi.setLoop(id, loop)))
      .catch(() => {});
  };

  const customLoop = () => {
    showInputSheet({
      title: t('重复周期（天）'),
      value: /^\d+$/.test(task.loop) ? task.loop : '1',
      keyboardType: 'number-pad',
      maxLength: 3,
      onOk: (value) => {
        const days = /^\d+$/.test(value.trim()) ? Number(value) : 0;
        if (days < 1) return Promise.reject(new Error(t('请输入1-999之间的整数')));
        if (String(days) !== task.loop) setLoop(days);
        return Promise.resolve();
      },
    });
  };

  const pressLoop = () => {
    const current = task.loop || 'never';
    showActionSheet({ groups: [[
      ...LOOPS.map((item): MenuItem => ({
        key: item.key,
        label: t(item.label),
        checked: item.key === current,
        onPress: () => {
          if (item.key !== current) setLoop(item.key);
        },
      })),
      { key: 'custom', label: t('自定义'), checked: /^\d+$/.test(current), onPress: customLoop },
    ]] });
  };

  // —— 交给 AI 员工 ——
  const { assignment } = task.employee;
  /** 负责人或指派人可以审阅、收回 */
  const reviewer = !!assignment && (assignment.assigner === userId || task.owners.includes(userId));

  const pickEmployee = () => showActionSheet({
    title: t('交给 AI 员工'),
    groups: [task.employee.options.map((item) => ({
      key: String(item.userid),
      label: item.name,
      avatar: { uri: item.avatar, name: item.name },
      onPress: () => save(taskApi.assignEmployee(id, item.userid)).catch(() => {}),
    }))],
  });

  const pressEmployee = () => {
    if (!assignment) return;
    const { name, status } = assignment;
    const revise = () => showInputSheet({
      title: t('再改改'),
      placeholder: t('写下要改的地方，(*)会按意见重做一版', name),
      multiline: true,
      maxLength: 2000,
      onOk: (value) => value.trim()
        ? save(taskApi.reviewEmployee(id, 'revise', value))
        : Promise.reject(new Error(t('请写下要改的地方'))),
    });
    const recall = () => {
      confirmDialog({ title: t('收回'), message: t('收回后(*)会停止干活并退出讨论区，确定收回吗？', name), okText: t('收回'), okStyle: 'destructive' })
        .then(() => save(taskApi.recallEmployee(id)))
        .catch(() => {});
    };
    const review: MenuItem[] = [];
    if (status === 'review') {
      review.push(
        { key: 'approve', label: t('通过'), icon: Check, onPress: () => save(taskApi.reviewEmployee(id, 'approve')).catch(() => {}) },
        { key: 'revise', label: t('再改改'), icon: PencilLine, onPress: revise },
      );
    }
    if (status === 'failed') {
      review.push({ key: 'retry', label: t('重试'), icon: RotateCcw, onPress: () => save(taskApi.reviewEmployee(id, 'retry')).catch(() => {}) });
    }
    showActionSheet({
      title: name,
      groups: [review, [{ key: 'recall', label: t('收回'), icon: Undo2, danger: true, onPress: recall }]].filter((group) => group.length > 0),
    });
  };

  const pressCustomField = (field: CustomField) => {
    fieldEditor.edit(
      field,
      field.value,
      (next) => save(taskApi.setCustomFields(id, { [field.id]: next })),
      { projectId: task.projectId },
    );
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
          members={() => taskApi.members(id)}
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
          members={() => taskApi.members(id)}
          title={t('修改协助人员')}
          initial={task.assists}
          limit={MEMBER_LIMIT}
          colors={colors}
          onSubmit={(assists) => {
            const toAssist = task.owners.includes(userId) && assists.includes(userId) && !task.assists.includes(userId);
            return (toAssist ? confirmDialog({ title: t('你当前是负责人，确定要转为协助人员吗？') }) : Promise.resolve())
              .then(() => save(taskApi.setAssists(id, assists)));
          }}
          onClose={close}
        />
      )}
      {sheet === 'visibility' && (
        <MemberSheet
          members={() => taskApi.members(id)}
          title={t('选择指定人员')}
          initial={task.visibility === 3 ? task.visibilityUsers : []}
          required
          colors={colors}
          onSubmit={(users) => save(taskApi.setVisibility(id, 3, users))}
          onClose={close}
        />
      )}
      {times.sheet}
      {fieldEditor.sheets}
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
    pressCustomField,
    reviewer,
    pressEmployee,
    pickEmployee,
  };
}

export type TaskPropsActions = ReturnType<typeof useTaskProps>;

/** 还没有内容、可从属性的加号里添加的区域 */
export interface AddableSection {
  key: string;
  label: string;
  icon: LucideIcon;
  onAdd: () => void;
}

interface PropRowData {
  key: string;
  icon: LucideIcon;
  label: string;
  required?: boolean;
  set: boolean;
  onPress: () => void;
  content: ReactNode;
}

/**
 * 属性：有值的逐行列出（有工作流时第一行是状态），点按编辑；没值的属性和空的区域收进最后的加号行，
 * 点加号行弹菜单选要添加哪个。只读时只列有值的
 */
export function TaskProps({ task, users, editable, colors, actions, sections, onStatus }: {
  task: WebTask;
  users: Record<number, WebUser>;
  editable: boolean;
  colors: Colors;
  actions: TaskPropsActions;
  sections: AddableSection[];
  /** 点状态行：弹状态面板 */
  onStatus: () => void;
}) {
  const hasTime = task.startAt > 0 && task.endAt > 0;
  const loop = task.loop && task.loop !== 'never' ? task.loop : '';

  const rows: PropRowData[] = [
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
        <>
          <PropText colors={colors}>{formatRange(task.startAt, task.endAt)}</PropText>
          <Deadline endAt={task.endAt} completed={task.completeAt > 0} colors={colors} />
        </>
      ),
    },
    {
      key: 'priority', icon: Flag, label: t('优先级'), set: !!task.priority, onPress: actions.pressPriority,
      content: task.priority && <PriorityPill name={task.priority.name} color={task.priority.color} colors={colors} />,
    },
    {
      key: 'tags', icon: Tag, label: t('标签'), set: task.tags.length > 0, onPress: actions.pressTags,
      content: <View style={styles.tags}>{task.tags.map((tag) => <TagPill key={tag.name} tag={tag} />)}</View>,
    },
    {
      // 项目人员可见是默认值，算作没设置
      key: 'visibility', icon: Eye, label: t('可见性'), set: task.visibility > 1, onPress: actions.pressVisibility,
      content: task.visibility !== 3
        ? <PropText colors={colors}>{t('任务人员可见')}</PropText>
        : task.visibilityUsers.length > 0
          ? <People ids={task.visibilityUsers} users={users} colors={colors} />
          : editable
            ? <AddPeople colors={colors} />
            : <PropText muted colors={colors}>{t('未指定成员')}</PropText>,
    },
    {
      key: 'loop', icon: Repeat, label: t('重复周期'), set: !!loop, onPress: actions.pressLoop,
      content: (
        <>
          <PropText colors={colors}>{loopLabel(loop)}</PropText>
          {task.loopAt > 0 && (
            <Text style={[typography.footnote, { color: colors.text3 }]}>
              {`${t('下个周期')} ${formatDay(task.loopAt)} ${formatTime(task.loopAt)}`}
            </Text>
          )}
        </>
      ),
    },
  ];
  const { assignment, options } = task.employee;
  // 交给 AI 员工：排在协助人员后面；有指派时显示员工和状态，没有时能交就进加号行
  rows.splice(2, 0, {
    key: 'employee', icon: Bot, label: t('AI 员工'), set: !!assignment, onPress: actions.pickEmployee,
    content: assignment && <EmployeeChip assignment={assignment} colors={colors} />,
  });
  const customRows: PropRowData[] = (task.customFields ?? []).map((field) => ({
    key: `cf_${field.id}`,
    icon: resolveCustomFieldIcon(field),
    label: field.name,
    required: field.required,
    set: field.required || !isCustomFieldEmpty(field, field.value),
    onPress: () => actions.pressCustomField(field),
    content: <CustomFieldValue field={field} value={field.value} users={users} colors={colors} openUrl={!editable} />,
  }));
  const shown = rows.filter((row) => row.set);
  const shownCustom = customRows.filter((row) => row.set);
  const rest = editable ? rows.filter((row) => !row.set && (row.key !== 'employee' || options.length > 0)) : [];
  const restCustom = editable ? customRows.filter((row) => !row.set) : [];
  const addable = editable ? sections : [];

  const pressPlus = () => showActionSheet({
    groups: [
      rest.map((row) => ({ key: row.key, label: row.key === 'employee' ? t('交给 AI 员工') : row.label, icon: row.icon, onPress: row.onPress })),
      restCustom.map((row) => ({ key: row.key, label: row.label, icon: row.icon, onPress: row.onPress })),
      addable.map((item) => ({ key: item.key, label: item.label, icon: item.icon, onPress: item.onAdd })),
    ].filter((group) => group.length > 0),
  });

  return (
    <View style={styles.list}>
      {task.flow && (
        <PropRow icon={CircleDot} label={t('状态')} editable={editable} colors={colors} onPress={onStatus}>
          <View style={[styles.pill, { backgroundColor: colors.fill }]}>
            <View style={[styles.dot, { backgroundColor: flowColor(task.flow.color, task.flow.status, colors) }]} />
            <Text style={[typography.subhead, styles.pillText, { color: colors.text }]} numberOfLines={1}>{task.flow.name}</Text>
            {editable && <Icon icon={ChevronDown} color={colors.text3} size={14} />}
          </View>
        </PropRow>
      )}
      {shown.map((row) => row.key === 'employee' ? (
        // 审阅、收回只给负责人和指派人，部门只读不影响
        <PropRow key={row.key} icon={row.icon} label={row.label} editable={actions.reviewer} colors={colors} onPress={actions.pressEmployee}>
          {row.content}
        </PropRow>
      ) : (
        <PropRow key={row.key} icon={row.icon} label={row.label} editable={editable} colors={colors} onPress={row.onPress}>
          {row.content}
        </PropRow>
      ))}
      {shownCustom.map((row) => (
        <PropRow key={row.key} icon={row.icon} label={row.label} required={row.required} editable={editable} colors={colors} onPress={row.onPress}>
          {row.content}
        </PropRow>
      ))}
      {rest.length + restCustom.length + addable.length > 0 && (
        <Pressable
          onPress={pressPlus}
          style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
        >
          <View style={styles.line}><Icon icon={Plus} color={colors.text3} size={ICON_SIZE} /></View>
          <Text style={[typography.subhead, styles.labelText, styles.rest, { color: colors.text3 }]} numberOfLines={1}>
            {[...rest, ...restCustom, ...addable].map((item) => item.label).join(' · ')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** 一行属性：图标、名称，右侧内容（多行时图标、名称对着第一行） */
export function PropRow({ icon, label, required, editable, colors, onPress, children }: {
  icon: LucideIcon; label: string; required?: boolean; editable: boolean; colors: Colors; onPress: () => void; children: ReactNode;
}) {
  return (
    <Pressable
      disabled={!editable}
      onPress={onPress}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      <View style={styles.line}><Icon icon={icon} color={colors.text3} size={ICON_SIZE} /></View>
      {/* 标签列定宽对齐；英文等较长的标签（如 AI employee）折成两行，不截断 */}
      <Text style={[typography.subhead, styles.labelText, styles.label, { color: colors.text3 }]} numberOfLines={2}>
        {label}
        {required && <Text style={{ color: colors.danger }}>{' *'}</Text>}
      </Text>
      <View style={styles.content}>{children}</View>
    </Pressable>
  );
}

/** 属性的文字值，muted 为未设置之类的占位 */
export function PropText({ muted, colors, children }: { muted?: boolean; colors: Colors; children: ReactNode }) {
  return <Text style={[typography.callout, styles.valueText, { color: muted ? colors.text4 : colors.text }]}>{children}</Text>;
}

/** 交给的 AI 员工：头像、名字、状态标记；没做成时下面写原因 */
function EmployeeChip({ assignment, colors }: { assignment: NonNullable<WebTask['employee']['assignment']>; colors: Colors }) {
  const status = EMPLOYEE_STATUS[assignment.status];
  const color = status.color(colors);
  return (
    <>
      <View style={styles.inline}>
        <UserAvatar uri={assignment.avatar} name={assignment.name} size={24} />
        <Text style={[typography.callout, styles.name, { color: colors.text }]} numberOfLines={1}>{assignment.name}</Text>
        <View style={[styles.statusTag, { backgroundColor: `${color}1A` }]}>
          <Text style={[typography.caption, { color }]} numberOfLines={1}>{t(status.label)}</Text>
        </View>
      </View>
      {assignment.status === 'failed' && !!assignment.error && (
        <Text style={[typography.footnote, { color: colors.text3 }]}>{assignment.error}</Text>
      )}
    </>
  );
}

/** 优先级：色点加名称的胶囊 */
export function PriorityPill({ name, color, colors }: { name: string; color: string; colors: Colors }) {
  return (
    <View style={[styles.pill, { backgroundColor: colors.fill }]}>
      <View style={[styles.dot, { backgroundColor: color || colors.text3 }]} />
      <Text style={[typography.subhead, styles.pillText, { color: colors.text }]} numberOfLines={1}>{name}</Text>
    </View>
  );
}

/** 人员：一个人显示头像与名字，多人只显示头像（最多 5 个，其余为 +N） */
export function People({ ids, users, colors }: { ids: number[]; users: Record<number, WebUser>; colors: Colors }) {
  const shown = ids.length === 1 ? ids : ids.slice(0, 5);
  return (
    <View style={styles.inline}>
      {shown.map((userid) => {
        const user = users[userid];
        return <UserAvatar key={userid} uri={user?.userimg} name={user?.nickname ?? ''} size={24} />;
      })}
      {ids.length === 1 && (
        <Text style={[typography.callout, styles.name, { color: colors.text }]} numberOfLines={1}>{users[ids[0]]?.nickname ?? ''}</Text>
      )}
      {ids.length > shown.length && <Text style={[typography.footnote, { color: colors.text3 }]}>{`+${ids.length - shown.length}`}</Text>}
    </View>
  );
}

/** 人员为空时的添加占位：头像大小的加号圆标加「添加成员」 */
function AddPeople({ colors }: { colors: Colors }) {
  return (
    <View style={styles.inline}>
      <View style={[styles.addAvatar, { backgroundColor: colors.fill }]}><Icon icon={Plus} color={colors.text3} size={14} /></View>
      <Text style={[typography.callout, styles.name, { color: colors.text3 }]} numberOfLines={1}>{t('添加成员')}</Text>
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
 * limit 为最多几个，single 为只选一个（点别人即换成别人），required 为不能一个不选
 */
export function MemberSheet({ members: source, title, initial, limit, single, required, colors, onSubmit, onClose }: {
  /** 可选的成员：已取好的（如移动时目标项目的），或打开时再取 */
  members: WebMember[] | (() => Promise<WebMember[]>);
  title: string; initial: number[]; limit?: number; single?: boolean; required?: boolean; colors: Colors;
  /** resolve 后关闭，reject 留着弹窗 */
  onSubmit: (userids: number[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<WebMember[] | null>(Array.isArray(source) ? source : null);
  const [loader] = useState(() => source);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(initial);
  const [saving, setSaving] = useState(false);
  const valid = !required || selected.length > 0;

  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    if (Array.isArray(loader)) return;
    let alive = true;
    loader().then(
      (list) => {
        if (alive) setMembers(list);
      },
      (err: unknown) => {
        if (alive) setError((err instanceof Error && err.message) || t('加载失败'));
      },
    );
    return () => {
      alive = false;
    };
  }, [loader, attempt]);

  const toggle = (userid: number) => {
    if (selected.includes(userid)) {
      setSelected(selected.filter((item) => item !== userid));
    } else if (single) {
      setSelected([userid]);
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
      failed={error !== null}
      error={error ?? undefined}
      onRetry={!Array.isArray(loader) ? retry : undefined}
      selected={selected}
      colors={colors}
      onToggle={toggle}
      onBack={onClose}
      right={({ close }) => <SheetAction label={t('确定')} disabled={!valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { paddingTop: spacing.sm, paddingBottom: spacing.xs },
  // 顶部对齐：内容多行时图标、标签对着第一行
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingHorizontal: spacing.page, paddingVertical: (44 - LINE) / 2 },
  line: { height: LINE, justifyContent: 'center' },
  labelText: { paddingVertical: padToLine(typography.subhead) },
  valueText: { paddingVertical: padToLine(typography.callout) },
  label: { width: LABEL_WIDTH },
  content: { flex: 1, alignItems: 'flex-start', gap: spacing.xs },
  rest: { flex: 1 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%', paddingHorizontal: spacing.sm, height: LINE, borderRadius: radius.pill },
  pillText: { flexShrink: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1, minHeight: LINE },
  name: { flexShrink: 1, marginLeft: spacing.xs },
  addAvatar: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  // 标签高 20，上下补到首行高度
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingVertical: (LINE - 20) / 2 },
  badge: { paddingHorizontal: spacing.sm, borderRadius: radius.pill, borderWidth: 1 },
  statusTag: { flexShrink: 0, marginLeft: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill },
  badgeText: { fontVariant: ['tabular-nums'] },
});
