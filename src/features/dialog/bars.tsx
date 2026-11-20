import { AlarmClock, ChevronRight, CircleCheck, ListTodo, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, LinearTransition, useAnimatedStyle, ZoomIn } from 'react-native-reanimated';

import { useChatInputProgress } from '../../../packages/chat-ui/src';
import { showDialog } from '../../ui/Dialog';
import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { useRevealSelected } from '../../ui/useRevealSelected';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { MsgFilter, WebDialog, WebQuick, WebTodo, WebUser } from './message/types';
import { LINKED_COLORS, LINKED_ICONS, MSG_TYPE_COLORS, MSG_TYPE_ICONS } from './msgTypeIcons';
import { formatDay, formatTime } from './parts';

export const BARS_TEXTS = [
  '你确定取消置顶吗？', '由(*)置顶', '取消', '确定', '我有(*)条未完成', '去完成', '待办', '已读详情', '已读', '未读', '回应详情', '暂无', '加载失败',
  '消息', '标注', '图片', '文件', '链接', '打开项目', '打开任务', '打开OKR', '完成', '关闭',
] as const;

/** 待办点了打钩后，等这么久没确认就退回打钩 */
const TODO_CONFIRM_MS = 3000;
/** 打钩与「完成」互换时的形变；旁边让位的元素也用它，一起动 */
export const TODO_MORPH = LinearTransition.duration(180);

/** 快捷胶囊条：胶囊高度与整条高度（含上边距） */
const QUICK_CHIP = 32;
/** 胶囊上方 8、下方再离输入框 2 */
const QUICK_GAP_BOTTOM = 2;
const QUICK_HEIGHT = QUICK_CHIP + spacing.sm + QUICK_GAP_BOTTOM;

const FILTER_LABELS: Record<MsgFilter, string> = { '': '消息', tag: '标注', todo: '待办', image: '图片', file: '文件', link: '链接' };
/** 关联了项目 / 任务 / OKR 的群，类型条末尾可直接打开 */
const LINKED_LABELS: Record<string, string> = { project: '打开项目', task: '打开任务', okr: '打开OKR' };

/** 名单、待办弹窗的列表最高多少（超出滚动） */
const LIST_MAX_HEIGHT = 420;
/** 名单一行的高度与头像大小；骨架行数画到填满列表最高高度为止 */
const ROW_HEIGHT = 52;
const AVATAR_SIZE = 32;
const SKELETON_ROWS = Math.ceil(LIST_MAX_HEIGHT / ROW_HEIGHT);

type UserMap = Record<number, WebUser>;

/**
 * 导航栏下方：消息类型条，下面一行是置顶（筛选时隐藏）或筛选待办时的「我有几条未完成」
 */
export function DialogBars({ dialog, users, filter, colors, onFilter, onOpenLinked, onPressTop, onCancelTop, onPressTodos }: {
  dialog: WebDialog; users: UserMap; filter: MsgFilter; colors: Colors;
  onFilter: (type: MsgFilter) => void; onOpenLinked: () => void;
  onPressTop: (id: number) => void; onCancelTop: (id: number) => void; onPressTodos: () => void;
}) {
  const { top, todos } = dialog;
  const sender = top && users[top.userid]?.nickname;
  const pinner = top && users[top.byUserid]?.nickname;
  return (
    <InputCollapse>
      <TypeBar dialog={dialog} filter={filter} colors={colors} onFilter={onFilter} onOpenLinked={onOpenLinked} />
      {!!top && !filter && (
        <Pressable onPress={() => onPressTop(top.id)} style={({ pressed: down }) => [styles.bar, down && { backgroundColor: colors.fillPressed }]}>
          <View style={[styles.accent, { backgroundColor: colors.primary }]} />
          <Text style={[typography.footnote, styles.barText, { color: colors.text }]} numberOfLines={1}>
            {!!sender && <Text style={[styles.strong, { color: colors.primaryText }]}>{sender}: </Text>}
            {top.text}
          </Text>
          <Pressable
            hitSlop={12}
            onPress={() => showDialog({ title: t('你确定取消置顶吗？'), message: pinner ? t('由(*)置顶', pinner) : undefined, buttons: [
              { text: t('取消'), style: 'cancel' },
              { text: t('确定'), onPress: () => onCancelTop(top.id) },
            ] })}
            style={({ pressed: down }) => down && styles.pressed}
          >
            <Icon icon={X} color={colors.text3} size={16} />
          </Pressable>
        </Pressable>
      )}
      {filter === 'todo' && todos.length > 0 && (
        <Pressable onPress={onPressTodos} style={({ pressed: down }) => [styles.bar, down && { backgroundColor: colors.fillPressed }]}>
          <View style={[styles.accent, { backgroundColor: colors.warning }]} />
          <Text style={[typography.footnote, styles.strong, styles.barText, { color: colors.text }]} numberOfLines={1}>{t('我有(*)条未完成', todos.length)}</Text>
          <Text style={[typography.footnote, styles.strong, { color: colors.primaryText }]}>{t('去完成')}</Text>
          <Icon icon={ChevronRight} color={colors.primaryText} size={16} />
        </Pressable>
      )}
    </InputCollapse>
  );
}

/**
 * 标题栏下的条（类型条、置顶、待办提示）在键盘或面板弹出时收起，让出消息区域：
 * 高度和透明度逐帧跟着弹出进度变，往上缩进标题栏。
 * 先按自然高度排一次量出内容高度，之后内容改为绝对定位（不受外层限高影响，内容变了照样能量到），外层按进度限高；
 * 量到之后不再回到不限高（动画样式去掉的属性不会被撤回，会卡在收起状态）
 */
function InputCollapse({ children }: { children: ReactNode }) {
  const progress = useChatInputProgress();
  const [contentHeight, setContentHeight] = useState(0);
  const measured = contentHeight > 0;
  const style = useAnimatedStyle(() => (measured
    ? { height: contentHeight * (1 - progress.get()), opacity: 1 - progress.get() }
    : {}));
  return (
    <Animated.View style={[styles.collapse, style]}>
      <View
        style={measured && styles.collapseContent}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          if (height > 0) setContentHeight(height);
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

/** 类型条的顺序：待办排在标注前面 */
const TYPE_ORDER: Exclude<MsgFilter, ''>[] = ['todo', 'tag', 'image', 'file', 'link'];

/**
 * 消息类型条（与网页会话标题下的一致）：图标用网页的配色，只有选中的一项带胶囊底色；消息 / 待办 / 标注 / 图片 / 文件 / 链接，关联群末尾是打开项目 / 任务 / OKR。
 * 「待办」带我未完成的条数；它筛出的是会话里所有设了待办的消息。会话里没有可筛选的消息、也不是关联群时不显示
 */
function TypeBar({ dialog, filter, colors, onFilter, onOpenLinked }: {
  dialog: WebDialog; filter: MsgFilter; colors: Colors; onFilter: (type: MsgFilter) => void; onOpenLinked: () => void;
}) {
  // 筛选中的类型在会话里已经没有了（如标注都取消了）仍保留，才能切回；有我的待办时必有待办消息
  const types: MsgFilter[] = ['', ...TYPE_ORDER.filter((type) => dialog.msgTypes.includes(type) || type === filter || (type === 'todo' && dialog.todos.length > 0))];
  const linked = LINKED_LABELS[dialog.groupType];
  const linkedIcon = LINKED_ICONS[dialog.groupType as keyof typeof LINKED_ICONS];
  // 高亮先单独提交（只重画类型条）；整页等网页推来同类消息时连同列表一起换，
  // 否则松手后要等整页画完才提交，期间旧标签高亮、新标签还留着按下底色，像两个同时选中
  const [selected, setSelected] = useState(filter);
  const [prevFilter, setPrevFilter] = useState(filter);
  if (filter !== prevFilter) {
    setPrevFilter(filter);
    setSelected(filter);
  }
  const { scrollProps, itemLayout } = useRevealSelected(selected, spacing.page);
  if (types.length < 2 && !linked) return null;
  return (
    <ScrollView {...scrollProps} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.types}>
      {types.map((type) => {
        const active = type === selected;
        const count = type === 'todo' ? dialog.todos.length : 0;
        return (
          <Pressable
            key={type}
            onLayout={itemLayout(type)}
            onPress={() => {
              setSelected(type);
              onFilter(type);
            }}
            style={({ pressed: down }) => [styles.type, (active || down) && { backgroundColor: colors.primarySoft }]}
          >
            <Icon icon={MSG_TYPE_ICONS[type]} color={MSG_TYPE_COLORS[type]} size={14} />
            <Text style={[typography.footnote, active ? { color: colors.primaryText, fontWeight: '600' } : { color: colors.text2, fontWeight: '500' }]}>
              {t(FILTER_LABELS[type])}
            </Text>
            {count > 0 && (
              <View style={[styles.count, { backgroundColor: colors.warning }]}>
                <Text style={styles.countText} allowFontScaling={false}>{count > 99 ? '99+' : count}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
      {!!linked && (
        <Pressable
          onPress={onOpenLinked}
          style={({ pressed: down }) => [styles.type, down && { backgroundColor: colors.primarySoft }]}
        >
          {!!linkedIcon && <Icon icon={linkedIcon} color={LINKED_COLORS[dialog.groupType as keyof typeof LINKED_COLORS]} size={14} />}
          <Text style={[typography.footnote, { color: colors.text2, fontWeight: '500' }]}>{t(linked)}</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

/**
 * 输入栏上方的快捷消息，键盘弹出时隐藏（让出消息区域）。
 * 按键盘动画开始时的目标状态切换：键盘一开始收起就显示，不等收完
 */
export function QuickBar({ quicks, colors, onPress }: { quicks: WebQuick[]; colors: Colors; onPress: (key: string) => void }) {
  // 键盘或面板弹出时收起：高度逐帧跟着进度变，列表跟着平滑伸缩，不在键盘起步那一下突然少一截；
  // 面板也算，否则键盘切到表情时快捷条在键盘落下途中又长出来，整块抖一下。抽屉里的输入框弹键盘时不动
  const progress = useChatInputProgress();
  const style = useAnimatedStyle(() => ({ height: QUICK_HEIGHT * (1 - progress.get()), opacity: 1 - progress.get() }));
  return (
    <Animated.View style={[styles.quickWrap, { backgroundColor: colors.surface }, style]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.quicks}
      >
        {quicks.map((item) => (
          <Pressable
            key={item.key}
            onPress={() => onPress(item.key)}
            style={({ pressed: down }) => [styles.quick, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
          >
            <Text style={[typography.footnote, { color: colors.text }]} numberOfLines={1}>{item.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * 待办弹窗：点一项跳到原文，右侧按钮完成；全部完成后自动关闭
 */
export function TodoSheet({ todos, colors, onDone, onJump, onClose }: {
  todos: WebTodo[]; colors: Colors;
  onDone: (id: number) => Promise<unknown>; onJump: (msgId: number) => void; onClose: () => void;
}) {
  const todoDone = useTodoDone(onDone);
  return (
    <BottomSheet title={t('待办')} onClose={onClose} list>
      {({ close }) => (
        <SheetScrollView style={styles.list}>
          <CloseWhen empty={todos.length === 0} close={close} />
          {todos.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => {
                close();
                onJump(item.msgId);
              }}
              style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
            >
              <Icon icon={ListTodo} color={colors.warning} size={18} />
              <View style={[styles.barText, styles.todoText]}>
                <Text style={[typography.body, { color: colors.text }]} numberOfLines={2}>{item.text}</Text>
                {item.remindAt > 0 && <RemindTime at={item.remindAt} colors={colors} />}
              </View>
              <TodoDoneButton state={todoDone.state(item.id)} colors={colors} onArm={() => todoDone.arm(item.id)} onConfirm={() => todoDone.confirm(item.id)} />
            </Pressable>
          ))}
        </SheetScrollView>
      )}
    </BottomSheet>
  );
}

/** 全部完成后滑出关闭（要用弹窗的 close 才有动画，放在内容里取得到） */
function CloseWhen({ empty, close }: { empty: boolean; close: () => void }) {
  useEffect(() => {
    if (empty) close();
  }, [empty, close]);
  return null;
}

type TodoDoneState = 'idle' | 'armed' | 'busy';

/** 打钩完成的状态：同一时间只有一项等确认，过一会儿没确认就复原；完成失败弹出原因 */
export function useTodoDone(onDone: (id: number) => Promise<unknown>) {
  const [doing, setDoing] = useState<number[]>([]);
  // 点了打钩、等再点「完成」确认的那一项
  const [armed, setArmed] = useState<number | null>(null);
  useEffect(() => {
    if (armed === null) return;
    const timer = setTimeout(() => setArmed(null), TODO_CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return {
    state: (id: number): TodoDoneState => (doing.includes(id) ? 'busy' : armed === id ? 'armed' : 'idle'),
    arm: (id: number) => setArmed(id),
    confirm: (id: number) => {
      setArmed(null);
      setDoing((list) => [...list, id]);
      onDone(id).catch((error: unknown) => {
        showDialog({ title: (error instanceof Error && error.message) || t('加载失败') });
      }).finally(() => setDoing((list) => list.filter((item) => item !== id)));
    },
  };
}

/** 打钩 → 变成「完成」再点一次才完成，防误触 */
export function TodoDoneButton({ state, colors, onArm, onConfirm }: {
  state: TodoDoneState; colors: Colors; onArm: () => void; onConfirm: () => void;
}) {
  const [prev, setPrev] = useState(state);
  // 只有从「完成」退回打钩时才放大出现，初次显示不带动画
  const [animateCheck, setAnimateCheck] = useState(false);
  if (state !== prev) {
    setPrev(state);
    setAnimateCheck(prev === 'armed');
  }
  return (
    <Animated.View layout={TODO_MORPH}>
      {state === 'busy' ? (
        <View style={styles.doneSlot}><ActivityIndicator size="small" color={colors.primary} /></View>
      ) : state === 'armed' ? (
        <Animated.View key="confirm" entering={FadeIn.duration(150)}>
          <Pressable
            hitSlop={8}
            onPress={onConfirm}
            style={({ pressed: down }) => [styles.doneConfirm, { backgroundColor: colors.primary }, down && styles.pressed]}
          >
            <Text style={[typography.footnote, styles.doneConfirmText]}>{t('完成')}</Text>
          </Pressable>
        </Animated.View>
      ) : (
        <Animated.View key="check" entering={animateCheck ? ZoomIn.duration(150) : undefined}>
          <Pressable hitSlop={8} onPress={onArm} style={({ pressed: down }) => [styles.doneSlot, down && styles.pressed]}>
            <Icon icon={CircleCheck} color={colors.primary} size={26} />
          </Pressable>
        </Animated.View>
      )}
    </Animated.View>
  );
}

/** 待办的提醒时间：还没到用警示色，已过（已提醒）变灰；以弹窗打开时为准 */
export function RemindTime({ at, colors }: { at: number; colors: Colors }) {
  const [now] = useState(Date.now);
  const color = at > now ? colors.warning : colors.text3;
  return (
    <View style={styles.remind}>
      <Icon icon={AlarmClock} color={color} size={13} />
      <Text style={[typography.footnote, { color }]}>{`${formatDay(at)} ${formatTime(at)}`}</Text>
    </View>
  );
}

/**
 * 人员名单弹窗。多组时顶部分段切换（已读 / 未读），标签带人数。
 * 打开时先按消息上已知的人数画骨架行，名单回来前弹窗已接近最终高度，不会在弹出途中长高
 */
export function UserListSheet<T extends WebUser>({ title, groups, load, lists: updated, colors, right, overlay, trailing, onPressUser, onClose }: {
  /** 各组的标签与已知人数；inert 的组点了没反应 */
  title: string; groups: { label: string; count: number; inert?: boolean }[];
  /** 各组的名单，与 groups 同序 */
  load: () => Promise<T[][]>;
  /** 调用方改过的名单（如自己完成了待办），有它时以它为准 */
  lists?: T[][] | null;
  colors: Colors;
  /** 右上角的操作（如编辑），有它时左上为「关闭」 */
  right?: ReactNode;
  /** 叠在名单上的下一层弹窗（如编辑成员） */
  overlay?: ReactNode;
  /** 行尾内容（如待办的提醒时间）；group 为所在分组 */
  trailing?: (user: T, group: number) => ReactNode;
  /** 点了某人；close 关闭弹窗（如去看资料），不调用则停在名单上 */
  onPressUser: (user: T, group: number, close: () => void) => void; onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<T[][] | null>(null);
  const lists = updated ?? loaded;
  const [failed, setFailed] = useState(false);
  // 停在第一个有人的分段（如还没人读时直接看未读）
  const firstWithUsers = (counts: number[]) => Math.max(0, counts.findIndex((count) => count > 0));
  const [active, setActive] = useState(() => firstWithUsers(groups.map((group) => group.count)));
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current().then((result) => {
      setLoaded(result);
      setActive(firstWithUsers(result.map((users) => users.length)));
    }).catch(() => setFailed(true));
  }, []);

  const counts = lists ? lists.map((users) => users.length) : groups.map((group) => group.count);
  const list = lists?.[active];
  const skeletons = !lists && !failed ? Math.min(counts[active] ?? 0, SKELETON_ROWS) : 0;
  return (
    <BottomSheet title={title} cancelText={t('关闭')} right={right} overlay={overlay} onClose={onClose} list>
      {({ close, bottom }) => (
        <View style={[styles.sheetBody, !list?.length && { paddingBottom: bottom }]}>
          {groups.length > 1 && (
            <View style={[styles.segments, { backgroundColor: colors.fill }]}>
              {groups.map((group, index) => (
                <Pressable
                  key={group.label}
                  onPress={() => setActive(index)}
                  style={[styles.segment, index === active && { backgroundColor: colors.surface }]}
                >
                  <Text style={[typography.footnote, { color: index === active ? colors.text : colors.text3 }]}>{group.label} ({counts[index]})</Text>
                </Pressable>
              ))}
            </View>
          )}
          {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
          {!failed && counts[active] === 0 && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
          {skeletons > 0 && (
            <View style={styles.list} pointerEvents="none">
              {Array.from({ length: skeletons }, (_, i) => (
                <View key={i} style={styles.row}>
                  <View style={[styles.skeletonAvatar, { backgroundColor: colors.fill }]} />
                  <View style={[styles.skeletonName, { backgroundColor: colors.fill }]} />
                </View>
              ))}
            </View>
          )}
          {!!list?.length && (
            <SheetScrollView style={styles.list}>
              {list.map((user) => (
                <Pressable
                  key={user.userid}
                  disabled={groups[active]?.inert}
                  onPress={() => onPressUser(user, active, close)}
                  style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
                >
                  <UserAvatar uri={user.userimg} name={user.nickname} size={AVATAR_SIZE} />
                  <Text style={[typography.body, styles.barText, { color: colors.text }]} numberOfLines={1}>{user.nickname}</Text>
                  {trailing?.(user, active)}
                </Pressable>
              ))}
            </SheetScrollView>
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 40, paddingHorizontal: spacing.page },
  /** 置顶、待办行左侧的色条 */
  accent: { width: 3, alignSelf: 'stretch', marginVertical: spacing.sm, borderRadius: 2 },
  barText: { flex: 1 },
  strong: { fontWeight: '600' },
  count: { minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  countText: { color: '#FFFFFF', fontSize: 10, lineHeight: 12, fontWeight: '600' },
  pressed: { opacity: pressed.iconOpacity },
  types: { flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
  type: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 28, paddingHorizontal: spacing.md, borderRadius: radius.pill },
  quickWrap: { overflow: 'hidden', justifyContent: 'flex-end' },
  collapse: { overflow: 'hidden' },
  collapseContent: { position: 'absolute', top: 0, left: 0, right: 0 },
  quicks: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: QUICK_GAP_BOTTOM },
  quick: { height: QUICK_CHIP, paddingHorizontal: spacing.md, borderRadius: radius.pill, justifyContent: 'center' },
  list: { maxHeight: LIST_MAX_HEIGHT, overflow: 'hidden' },
  sheetBody: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: ROW_HEIGHT, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  todoText: { gap: 2 },
  remind: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  doneSlot: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  doneConfirm: { height: 32, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  doneConfirmText: { color: '#FFFFFF', fontWeight: '600' },
  segments: { flexDirection: 'row', marginHorizontal: spacing.page, padding: 2, borderRadius: radius.block },
  segment: { flex: 1, height: 32, borderRadius: radius.block - 2, alignItems: 'center', justifyContent: 'center' },
  skeletonAvatar: { width: AVATAR_SIZE, height: AVATAR_SIZE, borderRadius: AVATAR_SIZE / 2 },
  skeletonName: { width: 96, height: 12, borderRadius: 6 },
  placeholder: { paddingVertical: spacing.xxl, textAlign: 'center', alignSelf: 'center' },
});
