import * as Haptics from 'expo-haptics';
import { router, usePreventRemove } from 'expo-router';
import { AlignLeft, CalendarClock, ChevronDown, Eye, Flag, FolderKanban, ListPlus, PencilLine, SquarePen, Trash2, UserRound, UsersRound } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../ui/Avatar';
import { Chip } from '../../ui/Chip';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { showInputModal } from '../../ui/InputModal';
import { PageHeader } from '../../ui/PageHeader';
import { inputTypography, pressed, radius, size, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import { ActionMenu, type MenuItem, type MenuRequest, type Rect } from '../dialog/ActionMenu';
import { RichBlocks } from '../dialog/message/RichText';
import type { Block, WebMember, WebUser } from '../dialog/message/types';
import { formatDay, formatTime } from '../dialog/parts';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { addDraft, useAddDraftContent } from './addDraft';
import { taskAddApi, taskApi, type AddPlace, type Place, type Priority, type TaskTemplate } from './api';
import { CONFIRM_TEXTS, confirmAlert } from './confirm';
import { DESCRIPTION_TEXTS, descriptionTone } from './TaskDescription';
import { MOVE_TEXTS, PlaceSheet } from './TaskMoveSheet';
import { MEMBER_LIMIT, MemberSheet, People, PriorityPill, PROPS_TEXTS, PropRow, PropText } from './TaskProps';
import { AddRow, RowSeparator, SectionButton, TaskSection } from './TaskSection';
import { TaskTimeSheet } from './TaskTimeSheet';
import { TEMPLATE_SHEET_TEXTS, TemplateSheet } from './TemplateSheet';
import { atTime, formatRange } from './times';
import { toastError } from './useTaskStatusMenu';
import { ConflictSheet, type ConflictPrompt } from './useTimesChange';

const TEXTS = [
  ...PROPS_TEXTS, ...MOVE_TEXTS, ...DESCRIPTION_TEXTS, ...TEMPLATE_SHEET_TEXTS, ...CONFIRM_TEXTS,
  '新建任务', '添加', '任务名称', '添加描述', '暂无项目', '更多', '查看', '添加成功', '选择项目', '选择列表', '子任务', '添加子任务',
  '修改名称', '删除', '(*)天', '无时间限制', '当前已有修改的内容，是否要覆盖？', '确定要放弃新建任务吗？', '放弃', '加载失败',
] as const;

const NAME_MAX = 255;
const SUBTASK_INDENT = spacing.lg + 22 + spacing.md;
/** 描述预览超过这个高度先折叠，点「展开」看完整 */
const PREVIEW_MAX = 240;

interface Init {
  userId: number;
  self: WebUser[];
  defaultTime: [string, string];
  language: string;
}

interface DraftSubtask {
  key: number;
  name: string;
  owner: number;
  start: number;
  end: number;
}

type Sheet =
  | { kind: 'project' }
  | { kind: 'column'; project: Place; columns: Place[] }
  | { kind: 'owners' | 'assists' | 'visibility' | 'time' | 'templates' }
  | { kind: 'subOwner' | 'subTime'; key: number };

/** 优先级自带的计划时间：今天上班 → days 天后下班，0 天为不限时（同网页 choosePriority） */
function priorityTimes(priority: Priority, defaultTime: [string, string]) {
  if (priority.days <= 0) return { start: 0, end: 0 };
  const today = new Date();
  const last = new Date(today.getFullYear(), today.getMonth(), today.getDate() + priority.days);
  return { start: atTime(today, defaultTime[0]).getTime(), end: atTime(last, defaultTime[1]).getTime() };
}

/**
 * 原生新建任务页（/task-add，由 openTaskAdd 打开，描述初值取自 addDraft）：
 * 项目与列表、名称、模板、属性（负责人 / 协助人员 / 计划时间 / 优先级 / 可见性）、描述、子任务，能力同网页 TaskAdd
 */
export function TaskAddScreen() {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const content = useAddDraftContent();
  const [initialContent] = useState(content);

  const [init, setInit] = useState<Init | null>(null);
  const [failed, setFailed] = useState(false);
  const [place, setPlace] = useState<AddPlace | null>(null);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<{ projectId: number; list: WebMember[] } | null>(null);
  const [owners, setOwners] = useState<number[]>([]);
  const [assists, setAssists] = useState<number[]>([]);
  const [times, setTimes] = useState({ start: 0, end: 0 });
  const [priorities, setPriorities] = useState<Priority[]>([]);
  const [priority, setPriority] = useState<Priority | null>(null);
  const [visibility, setVisibility] = useState(1);
  const [visibilityUsers, setVisibilityUsers] = useState<number[]>([]);
  const [subtasks, setSubtasks] = useState<DraftSubtask[]>([]);
  const [templates, setTemplates] = useState<{ projectId: number; list: TaskTemplate[]; more: boolean; defaultId: number } | null>(null);
  const [templateId, setTemplateId] = useState(0);
  // 套用模板时的名称与描述：之后改过（且不为空）再换模板要先确认覆盖
  const [baseline, setBaseline] = useState({ name: '', content: '' });
  const [preview, setPreview] = useState<{ html: string; blocks: Block[] } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [conflict, setConflict] = useState<ConflictPrompt | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const subtaskSeq = useRef(0);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);

  // 菜单：每次打开换个 key
  const [menu, setMenu] = useState<{ key: number; request: MenuRequest } | null>(null);
  const menuSeq = useRef(0);
  const openMenu = useCallback((anchor: Rect, items: MenuItem[] | MenuItem[][]) => {
    Haptics.selectionAsync().catch(() => {});
    const groups = Array.isArray(items[0]) ? items as MenuItem[][] : [items as MenuItem[]];
    setMenu({ key: ++menuSeq.current, request: { anchor, align: 'left', inset: anchor.x, groups } });
  }, []);

  useEffect(() => {
    Promise.all([taskAddApi.init(), taskApi.priorities()]).then(([res, list]) => {
      setInit({ userId: res.userId, self: res.users, defaultTime: res.defaultTime, language: res.language });
      setPlace(res.place);
      setOwners([res.userId]);
      setPriorities(list);
      const first = list.find((item) => item.isDefault) ?? list[0];
      if (first) {
        setPriority(first);
        setTimes(priorityTimes(first, res.defaultTime));
      }
    }, () => setFailed(true));
  }, []);

  const projectId = place?.projectId ?? 0;

  // 换了项目：取新项目的成员，不在其中的人从负责人、协助人员、指定可见、子任务负责人里去掉
  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    taskAddApi.members(projectId).then((list) => {
      if (!alive) return;
      setMembers({ projectId, list });
      const inProject = (userid: number) => list.some((member) => member.userid === userid);
      setOwners((prev) => prev.filter(inProject));
      setAssists((prev) => prev.filter(inProject));
      setVisibilityUsers((prev) => prev.filter(inProject));
      setSubtasks((prev) => prev.map((item) => (item.owner && !inProject(item.owner) ? { ...item, owner: 0 } : item)));
    }, () => {});
    return () => {
      alive = false;
    };
  }, [projectId]);


  const users = useMemo(() => {
    const map: Record<number, WebUser> = {};
    init?.self.forEach((user) => { map[user.userid] = user; });
    members?.list.forEach((member) => { map[member.userid] = member; });
    return map;
  }, [init, members]);

  const applyTemplate = useCallback((template: TaskTemplate) => {
    setTemplateId(template.id);
    setName(template.title);
    addDraft.set(template.content);
    setBaseline({ name: template.title, content: template.content });
  }, []);

  // 模板随项目取；本项目有默认模板时，表单还是空的才自动套用
  const nameRef = useRef(name);
  useEffect(() => {
    nameRef.current = name;
  }, [name]);
  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    taskAddApi.templates(projectId).then((res) => {
      if (!alive) return;
      setTemplates({ projectId, ...res });
      const template = res.list.find((item) => item.id === res.defaultId);
      if (template && !nameRef.current.trim() && !addDraft.get()) applyTemplate(template);
    }, () => {});
    return () => {
      alive = false;
    };
  }, [projectId, applyTemplate]);

  const pickTemplate = (template: TaskTemplate) => {
    const changed = (name !== baseline.name && name !== '') || (content !== baseline.content && content !== '');
    (changed ? confirmAlert({ title: template.name, message: t('当前已有修改的内容，是否要覆盖？') }) : Promise.resolve())
      .then(() => applyTemplate(template), () => {});
  };

  // 描述的预览：取回的是哪段 HTML 的，与当前的不同时显示加载中
  useEffect(() => {
    if (!content) return undefined;
    let alive = true;
    taskAddApi.preview(content).then((blocks) => alive && setPreview({ html: content, blocks }), () => {});
    return () => {
      alive = false;
    };
  }, [content]);

  const dirty = !done && (!!name.trim() || content !== initialContent || subtasks.length > 0);
  const disablePrevention = usePreventRemove(dirty, ({ repeat }) => {
    Alert.alert(t('确定要放弃新建任务吗？'), undefined, [
      { text: t('取消'), style: 'cancel' },
      { text: t('放弃'), style: 'destructive', onPress: repeat },
    ]);
  });

  const close = () => setSheet(null);

  const pickProject = (project: Place) => {
    taskAddApi.columns(project.id).then((columns) => {
      // 只有一个列表时不用再选
      if (columns.length === 1) {
        setPlace({ projectId: project.id, projectName: project.name, columnId: columns[0].id, columnName: columns[0].name });
        close();
      } else {
        setSheet({ kind: 'column', project, columns });
      }
    }, toastError);
  };

  const setOwnerList = (list: number[]) => {
    setOwners(list);
    // 负责人不再兼任协助人员；自己不是负责人且没有协助人员时，自己当协助人员（同网页）
    const rest = assists.filter((userid) => !list.includes(userid));
    setAssists(rest.length === 0 && init && !list.includes(init.userId) ? [init.userId] : rest);
    return Promise.resolve();
  };

  const pressTime = (anchor: Rect) => {
    if (!(times.start > 0)) {
      setSheet({ kind: 'time' });
      return;
    }
    openMenu(anchor, [
      [{ key: 'edit', label: t('修改时间'), icon: PencilLine, onPress: () => setSheet({ kind: 'time' }) }],
      [{ key: 'clear', label: t('清除时间'), icon: Trash2, danger: true, onPress: () => setTimes({ start: 0, end: 0 }) }],
    ]);
  };

  const pressPriority = (anchor: Rect) => {
    if (!init) return;
    openMenu(anchor, priorities.map((item) => ({
      key: String(item.level),
      label: `${item.name} · ${item.days > 0 ? t('(*)天', item.days) : t('无时间限制')}`,
      dot: item.color,
      checked: item.level === priority?.level,
      onPress: () => {
        setPriority(item);
        setTimes(priorityTimes(item, init.defaultTime));
      },
    })));
  };

  const pressVisibility = (anchor: Rect) => {
    openMenu(anchor, [
      ...[1, 2].map((value) => ({
        key: String(value),
        label: t(value === 1 ? '项目人员' : '任务人员'),
        checked: visibility === value,
        onPress: () => setVisibility(value),
      })),
      { key: '3', label: t('指定成员'), checked: visibility === 3, onPress: () => setSheet({ kind: 'visibility' }) },
    ]);
  };

  const updateSubtask = (key: number, change: Partial<DraftSubtask>) => {
    setSubtasks((prev) => prev.map((item) => (item.key === key ? { ...item, ...change } : item)));
  };

  const pressSubtask = (item: DraftSubtask, anchor: Rect) => {
    openMenu(anchor, [
      [
        {
          key: 'rename', label: t('修改名称'), icon: PencilLine, onPress: () => showInputModal({
            title: t('修改名称'),
            value: item.name,
            maxLength: NAME_MAX,
            onOk: (value) => {
              if (!value.trim()) return Promise.reject(new Error(''));
              updateSubtask(item.key, { name: value.trim() });
              return Promise.resolve();
            },
          }),
        },
        { key: 'owner', label: t('修改负责人'), icon: UserRound, onPress: () => setSheet({ kind: 'subOwner', key: item.key }) },
        { key: 'time', label: t('计划时间'), icon: CalendarClock, onPress: () => setSheet({ kind: 'subTime', key: item.key }) },
      ],
      [{ key: 'remove', label: t('删除'), icon: Trash2, danger: true, onPress: () => setSubtasks((prev) => prev.filter((sub) => sub.key !== item.key)) }],
    ]);
  };

  const addSubtask = (subtaskName: string) => {
    if (!init) return;
    setSubtasks((prev) => [...prev, { key: ++subtaskSeq.current, name: subtaskName, owner: init.userId, start: 0, end: 0 }]);
  };

  // 负责人在这段时间里已有任务：列出来让用户决定是否继续
  const checkConflicts = () => {
    if (!(owners.length > 0 && times.start > 0)) return Promise.resolve();
    return taskAddApi.conflicts(owners, times.start, times.end).then(({ list, users: people }) => {
      if (list.length === 0) return undefined;
      return new Promise<void>((resolve, reject) => {
        setConflict({ list, users: Object.fromEntries(people.map((user) => [user.userid, user])), resolve, reject });
      });
    });
  };

  const valid = !!place && !!name.trim() && !saving;
  const submit = () => {
    if (!place || !valid) return;
    setSaving(true);
    checkConflicts()
      .then(() => taskAddApi.submit({
        projectId: place.projectId,
        columnId: place.columnId,
        name: name.trim(),
        content,
        owners,
        assists,
        start: times.start,
        end: times.end,
        priority: priority?.level ?? 0,
        visibility,
        visibilityUsers,
        subtasks: subtasks.map(({ name: subName, owner, start, end }) => ({ name: subName, owner, start, end })),
        templateId,
      }))
      .then(({ msg, id }) => {
        setDone(true);
        disablePrevention();
        showToast({ message: msg || t('添加成功'), type: 'success', duration: 5000 }, { label: t('查看'), onPress: () => taskApi.open(id).catch(() => {}) });
        router.back();
      })
      .catch((error: unknown) => {
        if (error instanceof Error && !error.message) return;
        toastError(error);
      })
      .finally(() => setSaving(false));
  };

  const header = (
    <PageHeader
      title={t('新建任务')}
      colors={colors}
      onBack={() => router.back()}
      right={init && place && (
        <Pressable
          disabled={!valid}
          onPress={submit}
          style={({ pressed: down }) => [styles.submit, { backgroundColor: valid || saving ? colors.primary : colors.fill, opacity: down ? 0.85 : 1 }]}
        >
          {saving
            ? <ActivityIndicator size="small" color="#FFFFFF" />
            : <Text style={[typography.subhead, styles.submitText, { color: valid ? '#FFFFFF' : colors.text4 }]}>{t('添加')}</Text>}
        </Pressable>
      )}
    />
  );

  if (!init || !place) {
    const message = failed ? t('加载失败') : init ? t('暂无项目') : '';
    return (
      <View style={[styles.page, { backgroundColor: colors.surface }]}>
        {header}
        {message
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{message}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  const memberLoader = () => (members?.projectId === projectId ? Promise.resolve(members.list) : taskAddApi.members(projectId));
  const editing = sheet && (sheet.kind === 'subOwner' || sheet.kind === 'subTime') ? subtasks.find((item) => item.key === sheet.key) : undefined;
  const templateList = templates?.projectId === projectId ? templates : null;
  const openContent = () => router.push({ pathname: '/task-content', params: { id: 0 } });

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      {header}
      <KeyboardAwareScrollView
        bottomOffset={spacing.xl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
      >
        <View style={styles.hero}>
          <Pressable
            onPress={() => setSheet({ kind: 'project' })}
            hitSlop={6}
            style={({ pressed: down }) => [styles.place, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}
          >
            <Icon icon={FolderKanban} color={colors.text3} size={14} />
            <Text style={[typography.footnote, styles.placeText, { color: colors.text2 }]} numberOfLines={1}>
              {`${place.projectName} › ${place.columnName}`}
            </Text>
            <Icon icon={ChevronDown} color={colors.text3} size={14} />
          </Pressable>
          <TextInput
            ref={nameInput}
            value={name}
            onChangeText={(text) => {
              // 回车当作完成（名称不换行）
              if (text.includes('\n')) nameInput.current?.blur();
              setName(text.replace(/\n/g, ' '));
            }}
            autoFocus
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            maxLength={NAME_MAX}
            placeholder={t('任务名称')}
            placeholderTextColor={colors.text4}
            selectionColor={colors.primary}
            style={[inputTypography.body, typography.title1, styles.name, { color: colors.text }]}
          />
        </View>
        {!!templateList && (templateList.list.length > 0 || templateList.more) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.templates}>
            {templateList.list.map((item) => (
              <Chip key={item.id} label={item.name} active={item.id === templateId} colors={colors} onPress={() => pickTemplate(item)} />
            ))}
            {templateList.more && <Chip label={t('更多')} active={false} colors={colors} onPress={() => setSheet({ kind: 'templates' })} />}
          </ScrollView>
        )}

        <View style={styles.props}>
          <PropRow icon={UserRound} label={t('负责人')} editable colors={colors} onPress={() => setSheet({ kind: 'owners' })}>
            {owners.length > 0 ? <People ids={owners} users={users} colors={colors} /> : <Unset colors={colors} />}
          </PropRow>
          <PropRow icon={UsersRound} label={t('协助人员')} editable colors={colors} onPress={() => setSheet({ kind: 'assists' })}>
            {assists.length > 0 ? <People ids={assists} users={users} colors={colors} /> : <Unset colors={colors} />}
          </PropRow>
          <PropRow icon={CalendarClock} label={t('计划时间')} editable colors={colors} onPress={pressTime}>
            {times.start > 0 ? <PropText colors={colors}>{formatRange(times.start, times.end)}</PropText> : <Unset colors={colors} />}
          </PropRow>
          {priorities.length > 0 && (
            <PropRow icon={Flag} label={t('优先级')} editable colors={colors} onPress={pressPriority}>
              {priority ? <PriorityPill name={priority.name} color={priority.color} colors={colors} /> : <Unset colors={colors} />}
            </PropRow>
          )}
          <PropRow icon={Eye} label={t('可见性')} editable colors={colors} onPress={pressVisibility}>
            {visibility === 3
              ? <People ids={visibilityUsers} users={users} colors={colors} />
              : <PropText colors={colors}>{t(visibility === 1 ? '项目人员可见' : '任务人员可见')}</PropText>}
          </PropRow>
        </View>

        <TaskSection
          title={t('描述')}
          colors={colors}
          action={content ? <SectionButton icon={SquarePen} label={t('编辑描述')} colors={colors} onPress={openContent} /> : undefined}
        >
          {content
            ? (
              <View style={styles.preview}>
                {preview?.html === content
                  ? <DraftPreview blocks={preview.blocks} colors={colors} onPress={openContent} />
                  : <ActivityIndicator color={colors.text3} />}
              </View>
            )
            : <AddRow icon={AlignLeft} label={t('添加描述')} colors={colors} onPress={openContent} />}
        </TaskSection>

        <TaskSection title={t('子任务')} count={subtasks.length} colors={colors}>
          {subtasks.map((item, index) => (
            <View key={item.key}>
              {index > 0 && <RowSeparator left={SUBTASK_INDENT} colors={colors} />}
              <SubtaskRow subtask={item} users={users} colors={colors} onPress={(anchor) => pressSubtask(item, anchor)} />
            </View>
          ))}
          {subtasks.length > 0 && <RowSeparator left={SUBTASK_INDENT} colors={colors} />}
          <SubtaskInput colors={colors} onAdd={addSubtask} />
        </TaskSection>
      </KeyboardAwareScrollView>

      {sheet?.kind === 'project' && (
        <PlaceSheet
          title={t('选择项目')}
          searchable
          load={taskAddApi.projects}
          selected={place.projectId}
          colors={colors}
          onPick={pickProject}
          onClose={close}
        />
      )}
      {sheet?.kind === 'column' && (
        <PlaceSheet
          title={t('选择列表')}
          load={() => Promise.resolve(sheet.columns)}
          selected={sheet.project.id === place.projectId ? place.columnId : 0}
          colors={colors}
          onPick={(column) => {
            setPlace({ projectId: sheet.project.id, projectName: sheet.project.name, columnId: column.id, columnName: column.name });
            close();
          }}
          onBack={() => setSheet({ kind: 'project' })}
          onClose={close}
        />
      )}
      {sheet?.kind === 'owners' && (
        <MemberSheet members={memberLoader} title={t('修改负责人')} initial={owners} limit={MEMBER_LIMIT} colors={colors} onSubmit={setOwnerList} onClose={close} />
      )}
      {sheet?.kind === 'assists' && (
        <MemberSheet
          members={memberLoader}
          title={t('修改协助人员')}
          initial={assists}
          limit={MEMBER_LIMIT}
          colors={colors}
          onSubmit={(list) => {
            setAssists(list);
            setOwners(owners.filter((userid) => !list.includes(userid)));
            return Promise.resolve();
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'visibility' && (
        <MemberSheet
          members={memberLoader}
          title={t('选择指定人员')}
          initial={visibilityUsers}
          required
          colors={colors}
          onSubmit={(list) => {
            setVisibilityUsers(list);
            setVisibility(3);
            return Promise.resolve();
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'time' && (
        <TaskTimeSheet
          title={t('计划时间')}
          start={times.start}
          end={times.end}
          defaultTime={init.defaultTime}
          language={init.language}
          clearable={times.start > 0}
          colors={colors}
          onSubmit={(range) => {
            setTimes(range);
            return Promise.resolve();
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'templates' && (
        <TemplateSheet projectId={projectId} selected={templateId} colors={colors} onPick={pickTemplate} onClose={close} />
      )}
      {sheet?.kind === 'subOwner' && editing && (
        <MemberSheet
          members={memberLoader}
          title={t('修改负责人')}
          initial={editing.owner ? [editing.owner] : []}
          single
          colors={colors}
          onSubmit={(list) => {
            updateSubtask(editing.key, { owner: list[0] ?? 0 });
            return Promise.resolve();
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'subTime' && editing && (
        <TaskTimeSheet
          title={t('计划时间')}
          start={editing.start}
          end={editing.end}
          defaultTime={init.defaultTime}
          language={init.language}
          clearable={editing.start > 0}
          colors={colors}
          onSubmit={(range) => {
            updateSubtask(editing.key, range);
            return Promise.resolve();
          }}
          onClose={close}
        />
      )}
      {conflict && (
        <ConflictSheet
          prompt={conflict}
          colors={colors}
          onContinue={() => conflict.resolve()}
          onClose={() => {
            conflict.reject(new Error(''));
            setConflict(null);
          }}
        />
      )}
      {menu && <ActionMenu key={menu.key} request={menu.request} colors={colors} onClose={() => setMenu(null)} />}
    </View>
  );
}

function Unset({ colors }: { colors: Colors }) {
  return <PropText muted colors={colors}>{t('未设置')}</PropText>;
}

/** 一条待添加的子任务：名称、计划时间，负责人头像；点按弹出菜单 */
function SubtaskRow({ subtask, users, colors, onPress }: {
  subtask: DraftSubtask; users: Record<number, WebUser>; colors: Colors; onPress: (anchor: Rect) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const owner = subtask.owner ? users[subtask.owner] : undefined;
  const press = () => {
    if (ref.current) measureInWindow(ref.current).then((row) => onPress({ ...row, x: row.x + SUBTASK_INDENT, width: row.width - SUBTASK_INDENT })).catch(() => {});
  };
  return (
    <Pressable ref={ref} onPress={press} style={({ pressed: down }) => [styles.subtask, down && { backgroundColor: colors.fillPressed }]}>
      <View style={[styles.check, { borderColor: colors.text4 }]} />
      <View style={styles.subtaskMain}>
        <Text style={[typography.callout, { color: colors.text }]} numberOfLines={2}>{subtask.name}</Text>
        {subtask.end > 0 && (
          <Text style={[typography.caption, { color: colors.text3 }]}>{`${formatDay(subtask.end)} ${formatTime(subtask.end)}`}</Text>
        )}
      </View>
      {!!subtask.owner && <UserAvatar userid={subtask.owner} uri={owner?.userimg} name={owner?.nickname ?? ''} bot={owner?.bot} size={20} />}
    </Pressable>
  );
}

/** 描述预览：点内容去编辑；太长先折叠 */
function DraftPreview({ blocks, colors, onPress }: { blocks: Block[]; colors: Colors; onPress: () => void }) {
  const [height, setHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const collapsible = height > PREVIEW_MAX;
  return (
    <>
      <Pressable onPress={onPress} style={collapsible && !expanded && { maxHeight: PREVIEW_MAX, overflow: 'hidden' }}>
        {/* 折叠后量到的高度会被截短，只认量到过的最大值（内容变了会重新挂载） */}
        <View pointerEvents="none" onLayout={(event) => setHeight(Math.max(height, event.nativeEvent.layout.height))}>
          <RichBlocks blocks={blocks} tone={descriptionTone(colors)} />
        </View>
      </Pressable>
      {collapsible && (
        <Pressable
          hitSlop={8}
          onPress={() => setExpanded(!expanded)}
          style={({ pressed: down }) => [styles.toggle, down && { opacity: pressed.iconOpacity }]}
        >
          <Text style={[typography.subhead, styles.toggleText, { color: colors.primaryText }]}>{t(expanded ? '收起' : '展开')}</Text>
        </Pressable>
      )}
    </>
  );
}

/** 输入名称回车添加，清空后接着输入 */
function SubtaskInput({ colors, onAdd }: { colors: Colors; onAdd: (name: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <View style={styles.subtask}>
      <Icon icon={ListPlus} color={colors.primaryText} size={22} />
      <TextInput
        value={value}
        onChangeText={setValue}
        placeholder={t('添加子任务')}
        placeholderTextColor={colors.text4}
        selectionColor={colors.primary}
        returnKeyType="next"
        submitBehavior="submit"
        maxLength={NAME_MAX}
        onSubmitEditing={() => {
          if (!value.trim()) return;
          onAdd(value.trim());
          setValue('');
        }}
        style={[inputTypography.callout, styles.subtaskInput, { color: colors.text }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  submit: { minWidth: 56, height: 30, marginRight: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  submitText: { fontWeight: '600' },
  hero: { paddingHorizontal: spacing.page, paddingTop: spacing.md, gap: spacing.md },
  place: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', maxWidth: '100%', height: 28,
    paddingHorizontal: spacing.sm + 2, borderRadius: radius.pill,
  },
  placeText: { flexShrink: 1 },
  name: { padding: 0, margin: 0, textAlignVertical: 'top' },
  templates: { gap: spacing.sm, paddingHorizontal: spacing.page, paddingTop: spacing.md },
  props: { paddingVertical: spacing.sm },
  preview: { paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
  toggle: { alignItems: 'center', paddingTop: spacing.sm },
  toggleText: { fontWeight: '600' },
  subtask: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: size.rowSingle, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
  subtaskMain: { flex: 1, gap: 2 },
  subtaskInput: { flex: 1, paddingVertical: spacing.xs },
});
