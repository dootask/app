import { router, useFocusEffect } from 'expo-router';
import { Ellipsis } from 'lucide-react-native';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { pressed, size, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import { ActionMenu, type MenuRequest } from '../dialog/ActionMenu';
import { FORWARD_TEXTS, ForwardPicker } from '../dialog/ForwardPicker';
import { claimNativeOpen } from '../shared-webview/coordinator';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { taskApi } from './api';
import { ACTIVITY_TEXTS, TaskActivity } from './TaskActivity';
import { ASSIGN_TEXTS, TaskAssignSheet } from './TaskAssignSheet';
import { CONFIRM_TEXTS, submitTimes } from './confirm';
import { DESCRIPTION_TEXTS, TaskDescription } from './TaskDescription';
import { DISCUSS_TEXTS, TaskDiscussBar } from './TaskDiscussBar';
import { HERO_TEXTS, TaskHero } from './TaskHero';
import { NOTICE_TEXTS, TaskNotices } from './TaskNotices';
import { FILES_TEXTS, TaskFiles } from './TaskFiles';
import { PROPS_TEXTS, TaskProps, useTaskProps } from './TaskProps';
import { RELATED_TEXTS, TaskRelated } from './TaskRelated';
import { SUBTASK_TEXTS, TaskSubtasks, useSubtasks, type SubtaskFocus } from './TaskSubtasks';
import { TaskTimeSheet } from './TaskTimeSheet';
import { ACTION_TEXTS, useTaskActions } from './useTaskActions';
import { MOVE_TEXTS, TaskMoveSheet } from './TaskMoveSheet';
import { useTaskSession, type TaskState, type WebTask } from './useTaskSession';
import { STATUS_MENU_TEXTS, toastMsg, useTaskStatusMenu } from './useTaskStatusMenu';

const SEND_TEXTS = ['发送任务', '发送', ...FORWARD_TEXTS] as const;

const TEXTS = [
  '任务详情', '任务不存在或已被删除', '更多', '确认计划时间领取任务',
  ...HERO_TEXTS, ...NOTICE_TEXTS, ...DESCRIPTION_TEXTS, ...ACTION_TEXTS, ...MOVE_TEXTS, ...SEND_TEXTS, ...STATUS_MENU_TEXTS, ...CONFIRM_TEXTS, ...PROPS_TEXTS,
  ...FILES_TEXTS, ...SUBTASK_TEXTS, ...RELATED_TEXTS, ...DISCUSS_TEXTS, ...ACTIVITY_TEXTS, ...ASSIGN_TEXTS,
] as const;

/**
 * 原生任务详情页，由网页 openTask 经壳协议 shellOpenNative('task', {taskId}) 打开（竖屏；横屏仍用网页任务弹窗）。
 * 数据全部订阅自网页端 store（见 useTaskSession），网页收到推送后本页随之更新。
 */
export function TaskScreen({ id }: { id: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const session = useTaskSession(id);

  if (!session.task) {
    // 没打开成功（不存在、无权限、网络错误），或打开后任务被删除
    const message = session.opened ? t('任务不存在或已被删除') : session.error;
    return (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <PageHeader title={t('任务详情')} colors={colors} onBack={() => router.back()} />
        {message
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{message}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }
  return <TaskDetail task={session.task} session={session} colors={colors} />;
}

function TaskDetail({ task, session, colors }: { task: WebTask; session: TaskState; colors: Colors }) {
  const insets = useSafeAreaInsets();
  const editable = !task.readonly;
  // 只读的任务没有对话时无从讨论（无权创建）
  const discussable = editable || task.dialogId > 0;
  // 大标题的下边缘（相对滚动内容）：滚过它之后导航栏显示任务名
  const [nameBottom, setNameBottom] = useState(0);
  const [nameCovered, setNameCovered] = useState(false);

  // 菜单：每次打开换个 key，选中项里再弹菜单（如颜色）时重新挂载
  const [menu, setMenu] = useState<{ key: number; request: MenuRequest } | null>(null);
  const menuSeq = useRef(0);
  const openMenu = useCallback((request: MenuRequest) => setMenu({ key: ++menuSeq.current, request }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openStatusMenu = useTaskStatusMenu(colors, openMenu);
  const actions = useTaskActions(task, session.colorList, openMenu);
  const props = useTaskProps(task, session.userId, session.defaultTime, session.language, colors, openMenu);
  const subtasks = useSubtasks(task, session.defaultTime, session.language, session.users, colors, openStatusMenu);
  const moreRef = useRef<ComponentRef<typeof View>>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewportHeight = useRef(0);

  // 定位的子任务：打开的是子任务，或本页开着时网页又打开了其中一个子任务
  const [focus, setFocus] = useState<SubtaskFocus | null>(session.focusId ? { id: session.focusId, seq: 1 } : null);
  const reveal = useCallback((view: ComponentRef<typeof View>) => {
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    if (!scroll || !content) return;
    view.measureLayout(content, (_x, y) => scroll.scrollTo({ y: Math.max(0, y - viewportHeight.current / 3) }));
  }, []);

  // 动态里点了子任务：本任务的子任务就地定位，否则（已被移出等）照常打开
  const openSubtask = useCallback((target: number) => {
    if (task.subtasks.some((item) => item.id === target)) setFocus((prev) => ({ id: target, seq: (prev?.seq ?? 0) + 1 }));
    else taskApi.open(target).catch(() => {});
  }, [task.subtasks]);
  const [assigning, setAssigning] = useState(false);

  const [receiving, setReceiving] = useState(false);
  // 网页点了「领取任务」（打开时或已打开时）：还没人领取才弹出
  const [receiveSeen, setReceiveSeen] = useState(0);
  if (session.receiveSeq !== receiveSeen) {
    setReceiveSeen(session.receiveSeq);
    if (!task.readonly && !task.projectInvalid && task.owners.length === 0) setReceiving(true);
  }

  // 正在看的任务（或它的子任务）又被网页打开：留在本页
  useFocusEffect(useCallback(() => claimNativeOpen('task', (params) => {
    const target = Number(params.taskId) || 0;
    if (target === task.id) return true;
    if (!task.subtasks.some((item) => item.id === target)) return false;
    setFocus((prev) => ({ id: target, seq: (prev?.seq ?? 0) + 1 }));
    return true;
  }), [task]));

  const back = () => router.back();

  const pressMore = () => {
    if (moreRef.current) measureInWindow(moreRef.current).then(actions.more).catch(() => {});
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader
        title={task.name}
        titleHidden={!nameCovered}
        right={editable ? (
          <Pressable
            ref={moreRef}
            hitSlop={8}
            accessibilityLabel={t('更多')}
            onPress={pressMore}
            style={({ pressed: down }) => [styles.barButton, down && { opacity: pressed.iconOpacity }]}
          >
            <Icon icon={Ellipsis} color={colors.text} size={22} />
          </Pressable>
        ) : undefined}
        colors={colors}
        onBack={back}
      />
      <ScrollView
        ref={scrollRef}
        scrollEventThrottle={16}
        onLayout={(event) => { viewportHeight.current = event.nativeEvent.layout.height; }}
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => setNameCovered(nameBottom > 0 && event.nativeEvent.contentOffset.y >= nameBottom)}
        contentContainerStyle={[styles.body, !discussable && { paddingBottom: insets.bottom + spacing.xxl }]}
      >
        <View style={{ backgroundColor: colors.surface }} onLayout={(event) => setNameBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height)}>
          <TaskHero
            task={task}
            editable={editable}
            colors={colors}
            onStatus={(anchor) => openStatusMenu(task.id, anchor)}
            onArchived={actions.toggleArchive}
            onRename={actions.rename}
          />
        </View>
        <TaskNotices task={task} busy={actions.busy} colors={colors} onRemove={actions.remove} onReceive={() => setReceiving(true)} />
        <TaskProps task={task} users={session.users} editable={editable} colors={colors} actions={props} />
        <TaskDescription
          taskId={task.id}
          content={session.content}
          editable={editable}
          language={session.language}
          colors={colors}
          onEdit={() => router.push({ pathname: '/task-content', params: { id: task.id } })}
          onHistory={() => router.push({ pathname: '/task-content-history', params: { id: task.id, language: session.language } })}
        />
        <TaskFiles
          taskId={task.id}
          files={task.files}
          fileNum={task.fileNum}
          editable={editable}
          language={session.language}
          colors={colors}
          openMenu={openMenu}
        />
        <TaskSubtasks
          task={task}
          users={session.users}
          editable={editable}
          focus={focus}
          colors={colors}
          onEdit={subtasks.edit}
          onStatus={openStatusMenu}
          onReveal={reveal}
        />
        <TaskRelated taskId={task.id} projectId={task.projectId} related={task.related} editable={editable} colors={colors} />
        <TaskActivity
          task={task}
          handoff={session.handoff}
          language={session.language}
          colors={colors}
          onSubtask={openSubtask}
          onAssign={() => setAssigning(true)}
        />
      </ScrollView>
      {discussable && <TaskDiscussBar taskId={task.id} msgNum={task.msgNum} colors={colors} />}
      {receiving && (
        <TaskTimeSheet
          title={t('领取任务')}
          hint={t('确认计划时间领取任务')}
          start={task.startAt}
          end={task.endAt}
          defaultTime={session.defaultTime}
          language={session.language}
          colors={colors}
          onSubmit={({ start, end }) => submitTimes((confirmed) => taskApi.receive(task.id, { start, end, confirmed }))}
          onClose={() => setReceiving(false)}
        />
      )}
      {assigning && <TaskAssignSheet taskId={task.id} colors={colors} onClose={() => setAssigning(false)} />}
      {props.sheets}
      {subtasks.sheets}
      {(actions.sheet === 'move' || actions.sheet === 'copy') && (
        <TaskMoveSheet key={actions.sheet} task={task} copy={actions.sheet === 'copy'} colors={colors} openMenu={openMenu} onClose={actions.closeSheet} />
      )}
      {actions.sheet === 'send' && (
        <ForwardPicker
          title={t('发送任务')}
          action={t('发送')}
          sourceOption={false}
          colors={colors}
          loadTargets={taskApi.sendTargets}
          onSubmit={({ targets, message }) => taskApi.send(task.id, targets, message).then((res) => {
            toastMsg(res);
            actions.closeSheet();
          })}
          onClose={actions.closeSheet}
        />
      )}
      {menu && <ActionMenu key={menu.key} request={menu.request} colors={colors} onClose={closeMenu} />}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, marginHorizontal: spacing.page, textAlign: 'center' },
  body: { gap: spacing.lg, paddingBottom: spacing.xxl },
  barButton: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
});
