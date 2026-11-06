import { router, useFocusEffect } from 'expo-router';
import { AlignLeft, Ellipsis, ListChecks, Paperclip } from 'lucide-react-native';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { Dimensions, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { KeyboardController, KeyboardEvents, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Extrapolation, interpolate, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '../../bridge/messages/theme';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { pressed, size, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import { ActionMenu, type MenuRequest, type Rect } from '../dialog/ActionMenu';
import { FORWARD_TEXTS, ForwardPicker } from '../dialog/ForwardPicker';
import { claimNativeOpen } from '../shared-webview/coordinator';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { taskApi } from './api';
import { ACTIVITY_TEXTS, currentActivityTab, TaskActivity, type ActivityTab } from './TaskActivity';
import { ASSIGN_TEXTS, TaskAssignSheet } from './TaskAssignSheet';
import { submitTimes } from './confirm';
import { DESCRIPTION_TEXTS, TaskDescription } from './TaskDescription';
import { DISCUSS_BAR_HEIGHT, DISCUSS_TEXTS, TaskDiscussBar } from './TaskDiscussBar';
import { CRUMB_SPACE, HEADER_TEXTS, heroPalette, SHEET_RADIUS, TaskCrumb, TaskHeaderBackground, TaskNav } from './TaskHeader';
import { HERO_TEXTS, TaskHero } from './TaskHero';
import { NOTICE_TEXTS, TaskNotices } from './TaskNotices';
import { FILES_TEXTS, TaskFiles, uploadSources, useTaskUploads } from './TaskFiles';
import { PROPS_TEXTS, TaskProps, useTaskProps, type AddableSection } from './TaskProps';
import { RELATED_TEXTS, TaskRelated } from './TaskRelated';
import { SUBTASK_TEXTS, TaskSubtasks, useSubtasks, type SubtaskFocus } from './TaskSubtasks';
import { TaskTimeSheet } from './TaskTimeSheet';
import { ACTION_TEXTS, useTaskActions } from './useTaskActions';
import { MOVE_TEXTS, TaskMoveSheet } from './TaskMoveSheet';
import { useTaskSession, type TaskSession, type WebTask } from './useTaskSession';
import { STATUS_MENU_TEXTS, toastError, toastMsg, useTaskStatusMenu } from './useTaskStatusMenu';

const SEND_TEXTS = ['发送任务', '发送', ...FORWARD_TEXTS] as const;

const TEXTS = [
  '任务详情', '任务不存在或已被删除', '更多', '确认计划时间领取任务', '描述', '附件', '子任务',
  ...HEADER_TEXTS, ...HERO_TEXTS, ...NOTICE_TEXTS, ...DESCRIPTION_TEXTS, ...ACTION_TEXTS, ...MOVE_TEXTS, ...SEND_TEXTS, ...STATUS_MENU_TEXTS, ...PROPS_TEXTS,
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
    if (message) {
      return (
        <View style={[styles.page, { backgroundColor: colors.bg }]}>
          <PageHeader title={t('任务详情')} colors={colors} onBack={() => router.back()} />
          <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{message}</Text>
        </View>
      );
    }
    return <TaskBlank colors={colors} />;
  }
  return <TaskDetail task={session.task} session={session} colors={colors} />;
}

/** 网页缓存里没有、要等网络取回时的占位：与详情页同样的色块、标题栏和卡片，卡片里先摆几条灰条 */
function TaskBlank({ colors }: { colors: Colors }) {
  const insets = useSafeAreaInsets();
  const { themeName } = useAppTheme();
  const named = useSharedValue(0);
  const palette = heroPalette([], '', themeName === 'dark', colors);
  const headerHeight = insets.top + size.navBar + CRUMB_SPACE + SHEET_RADIUS;
  const bar = { backgroundColor: colors.fill };
  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <TaskHeaderBackground height={headerHeight} palette={palette} />
      <View style={[styles.blankSheet, { marginTop: insets.top + size.navBar + CRUMB_SPACE, backgroundColor: colors.surface }]}>
        <View style={[styles.blankTitle, bar]} />
        <View style={[styles.blankTitleShort, bar]} />
        {BLANK_ROWS.map((width) => (
          <View key={width} style={styles.blankRow}>
            <View style={[styles.blankLabel, bar]} />
            <View style={[styles.blankValue, { width }, bar]} />
          </View>
        ))}
      </View>
      <TaskNav title="" named={named} top={insets.top} bgHeight={headerHeight} palette={palette} onBack={() => router.back()} />
    </View>
  );
}

/** 占位属性行的值宽度 */
const BLANK_ROWS = [120, 88, 144, 72];

function TaskDetail({ task, session, colors }: { task: WebTask; session: TaskSession; colors: Colors }) {
  const insets = useSafeAreaInsets();
  const { themeName } = useAppTheme();
  const editable = !task.readonly;
  // 只读的任务没有对话时无从讨论（无权创建）
  const discussable = editable || task.dialogId > 0;
  const [activityTab, setActivityTab] = useState<ActivityTab>('discussion');
  // 底部讨论栏只跟着「讨论」页签出现，看动态、流转时收起
  const discussBar = currentActivityTab(activityTab, discussable, session.handoff) === 'discussion';
  // 下拉刷新：任务及描述等由网页重新取回后推送，下面的讨论 / 动态 / 流转跟着静默重取
  const [refreshing, setRefreshing] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const dragging = useRef(false);
  const pendingRefresh = useRef(false);
  const runRefresh = () => {
    setRefreshSeq((seq) => seq + 1);
    session.refresh().catch(toastError).finally(() => setRefreshing(false));
  };
  // iOS 下拉过了阈值、手指还没松开就会触发，等松手再刷新（Android 本就松手才触发）
  const pullRefresh = () => {
    setRefreshing(true);
    if (Platform.OS === 'ios' && dragging.current) pendingRefresh.current = true;
    else runRefresh();
  };
  const endDrag = () => {
    dragging.current = false;
    if (!pendingRefresh.current) return;
    pendingRefresh.current = false;
    runRefresh();
  };
  const palette = heroPalette(session.colorList, task.color, themeName === 'dark', colors);
  const navHeight = insets.top + size.navBar;
  // 色块：标题栏 + 面包屑 + 卡片圆角下面
  const headerHeight = navHeight + CRUMB_SPACE + SHEET_RADIUS;

  // 任务名的下边缘（相对滚动内容）：滚过它之后标题栏显示任务名
  const nameBottom = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const named = useSharedValue(0);
  const namedTarget = useSharedValue(0);
  // 卡片顶部从面包屑下面滚到标题栏底部的过程中，圆角逐渐收成直角
  const sheetCorner = useAnimatedStyle(() => {
    const corner = interpolate(scrollY.get(), [0, CRUMB_SPACE], [SHEET_RADIUS, 0], Extrapolation.CLAMP);
    return { borderTopLeftRadius: corner, borderTopRightRadius: corner };
  });
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
    const target = nameBottom.get() > 0 && event.contentOffset.y >= nameBottom.get() ? 1 : 0;
    if (target !== namedTarget.get()) {
      namedTarget.set(target);
      named.set(withTiming(target, { duration: 200 }));
    }
  });

  // 菜单：每次打开换个 key，选中项里再弹菜单（如颜色）时重新挂载
  const [menu, setMenu] = useState<{ key: number; request: MenuRequest } | null>(null);
  const menuSeq = useRef(0);
  const openMenu = useCallback((request: MenuRequest) => setMenu({ key: ++menuSeq.current, request }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const status = useTaskStatusMenu(colors, openMenu);
  const actions = useTaskActions(task, session.colorList, openMenu);
  const props = useTaskProps(task, session.userId, session.defaultTime, session.language, colors, openMenu);
  const subtasks = useSubtasks(task, session.defaultTime, session.language, session.users, colors, status.open);
  const moreRef = useRef<ComponentRef<typeof View>>(null);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const viewportHeight = useRef(0);
  // 卡片底部留白：讨论栏浮在页面底部，显示时留出它的高度
  const bottomSpace = useCallback((tab: ActivityTab) => insets.bottom + spacing.xxl
    + (currentActivityTab(tab, discussable, session.handoff) === 'discussion' ? DISCUSS_BAR_HEIGHT : 0), [insets.bottom, discussable, session.handoff]);
  // 从 view 顶部到可视区域底边、再扣掉 tab 页签下的底部留白：内容至少要这么高，页面才不用往回滚
  const fillHeight = useCallback((view: ComponentRef<typeof View>, tab: ActivityTab) => new Promise<number>((resolve, reject) => {
    const content = scrollRef.current?.getInnerViewRef();
    if (!content) return reject(new Error('no scroll'));
    view.measureLayout(content, (_x, y) => resolve(scrollY.get() + viewportHeight.current - bottomSpace(tab) - y), reject);
  }), [scrollRef, scrollY, bottomSpace]);

  const uploads = useTaskUploads(task.id);
  const showFiles = task.files.length > 0 || task.fileNum > 0 || uploads.pending.length > 0;
  // 从属性的加号里添加子任务：先显示出空的子任务区，直接是输入框
  const [addingSubtask, setAddingSubtask] = useState(false);
  const showSubtasks = task.subtasks.length > 0 || (editable && addingSubtask);
  const openContent = () => router.push({ pathname: '/task-content', params: { id: task.id } });
  const sections: AddableSection[] = [
    ...(session.content?.length === 0 ? [{ key: 'content', label: t('描述'), icon: AlignLeft, onAdd: openContent }] : []),
    // 附件：在加号菜单的位置接着选来源，开始上传后附件区随之出现
    ...(showFiles ? [] : [{
      key: 'files', label: t('附件'), icon: Paperclip,
      onAdd: (anchor: Rect) => openMenu({ anchor, align: 'left', inset: anchor.x, groups: [uploadSources(uploads.upload)] }),
    }]),
    ...(showSubtasks ? [] : [{ key: 'subtasks', label: t('子任务'), icon: ListChecks, onAdd: () => setAddingSubtask(true) }]),
  ];

  // 定位的子任务：打开的是子任务，或本页开着时网页又打开了其中一个子任务
  const [focus, setFocus] = useState<SubtaskFocus | null>(session.focusId ? { id: session.focusId, seq: 1 } : null);
  const reveal = useCallback((view: ComponentRef<typeof View>) => {
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    if (!scroll || !content) return;
    view.measureLayout(content, (_x, y) => scroll.scrollTo({ y: Math.max(0, y - viewportHeight.current / 3) }));
  }, [scrollRef]);

  // 键盘弹出时内容底部垫出键盘的高度，输入框才滚得上来
  const keyboard = useReanimatedKeyboardAnimation();
  const keyboardSpace = useAnimatedStyle(() => ({ height: -keyboard.height.get() }));
  // 输入框获得焦点：键盘出来后若被挡住，滚到键盘上方
  const revealInput = useCallback((view: ComponentRef<typeof View>) => {
    const lift = (keyboardHeight: number) => measureInWindow(view).then(({ y, height }) => {
      const over = y + height + spacing.lg - (Dimensions.get('window').height - keyboardHeight);
      if (over > 0) scrollRef.current?.scrollTo({ y: scrollY.get() + over });
    }).catch(() => {});
    if (KeyboardController.isVisible()) {
      lift(KeyboardController.state().height).catch(() => {});
      return;
    }
    const sub = KeyboardEvents.addListener('keyboardDidShow', (event) => {
      sub.remove();
      lift(event.height).catch(() => {});
    });
  }, [scrollRef, scrollY]);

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
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <TaskHeaderBackground height={headerHeight} palette={palette} />
      <Animated.ScrollView
        ref={scrollRef}
        style={{ marginTop: navHeight }}
        scrollEventThrottle={16}
        onLayout={(event) => { viewportHeight.current = event.nativeEvent.layout.height; }}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        onScrollBeginDrag={() => { dragging.current = true; }}
        onScrollEndDrag={endDrag}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pullRefresh}
            tintColor={palette.fg}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        )}
        contentContainerStyle={styles.content}
      >
        <TaskCrumb task={task} palette={palette} scrollY={scrollY} />
        <Animated.View style={[styles.sheet, { backgroundColor: colors.surface }, { paddingBottom: bottomSpace(activityTab) }, sheetCorner]}>
          {/* iOS 上拉回弹时卡片下面接着是卡片色 */}
          <View pointerEvents="none" style={[styles.sheetTail, { backgroundColor: colors.surface }]} />
          <View onLayout={(event) => nameBottom.set(CRUMB_SPACE + event.nativeEvent.layout.y + event.nativeEvent.layout.height)}>
            <TaskHero
              task={task}
              editable={editable}
              colors={colors}
              onToggle={(anchor) => status.check(task, anchor)}
              onArchived={actions.toggleArchive}
              onRename={actions.rename}
            />
          </View>
          <TaskNotices task={task} busy={actions.busy} colors={colors} onRemove={actions.remove} onReceive={() => setReceiving(true)} />
          <TaskProps
            task={task}
            users={session.users}
            editable={editable}
            colors={colors}
            actions={props}
            sections={sections}
            onStatus={(anchor) => status.open(task.id, anchor)}
            openMenu={openMenu}
          />
          <TaskDescription
            taskId={task.id}
            content={session.content}
            editable={editable}
            language={session.language}
            colors={colors}
            onEdit={openContent}
            onHistory={() => router.push({ pathname: '/task-content-history', params: { id: task.id, language: session.language } })}
          />
          {showFiles && (
            <TaskFiles
              files={task.files}
              fileNum={task.fileNum}
              uploads={uploads}
              editable={editable}
              language={session.language}
              colors={colors}
              openMenu={openMenu}
            />
          )}
          {showSubtasks && (
            <TaskSubtasks
              task={task}
              users={session.users}
              editable={editable}
              focus={focus}
              startAdding={task.subtasks.length === 0}
              colors={colors}
              onEdit={subtasks.edit}
              onToggle={status.check}
              onReveal={reveal}
              onRevealInput={revealInput}
            />
          )}
          <TaskRelated taskId={task.id} projectId={task.projectId} related={task.related} editable={editable} colors={colors} />
          <TaskActivity
            task={task}
            refreshKey={refreshSeq}
            tab={activityTab}
            discussion={discussable}
            handoff={session.handoff}
            language={session.language}
            colors={colors}
            scrollY={scrollY}
            bottomSpace={bottomSpace}
            fillHeight={fillHeight}
            onTab={setActivityTab}
            onSubtask={openSubtask}
            onAssign={() => setAssigning(true)}
          />
          <Animated.View style={keyboardSpace} />
        </Animated.View>
      </Animated.ScrollView>
      <TaskNav
        title={task.name}
        named={named}
        top={insets.top}
        bgHeight={headerHeight}
        palette={palette}
        right={editable ? (
          <Pressable
            ref={moreRef}
            hitSlop={8}
            accessibilityLabel={t('更多')}
            onPress={pressMore}
            style={({ pressed: down }) => [styles.barButton, down && { opacity: pressed.iconOpacity }]}
          >
            <Icon icon={Ellipsis} color={palette.fg} size={22} />
          </Pressable>
        ) : undefined}
        onBack={back}
      />
      {discussBar && <TaskDiscussBar taskId={task.id} msgNum={task.msgNum} colors={colors} />}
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
          onSubmit={({ targets, message, aiNew, aiUserids }) => taskApi.send(task.id, { targets, message, aiNew, aiUserids }).then((res) => {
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
  content: { flexGrow: 1 },
  sheet: { flexGrow: 1, paddingTop: spacing.xl },
  sheetTail: { position: 'absolute', top: '100%', left: 0, right: 0, height: 800 },
  blankSheet: { flex: 1, borderTopLeftRadius: SHEET_RADIUS, borderTopRightRadius: SHEET_RADIUS, paddingTop: spacing.xl, paddingHorizontal: spacing.page, gap: spacing.md },
  blankTitle: { height: 20, borderRadius: 6 },
  blankTitleShort: { width: '55%', height: 20, borderRadius: 6, marginBottom: spacing.lg },
  blankRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl, height: 28 },
  blankLabel: { width: 56, height: 12, borderRadius: 6 },
  blankValue: { height: 12, borderRadius: 6 },
  barButton: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
});
