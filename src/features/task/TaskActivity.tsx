import { UserStar } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';

import { UserAvatar } from '../../ui/Avatar';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { formatDay, formatTime } from '../dialog/parts';
import { BODY_TEXTS, isMediaBody, isStickerBody, MediaBody, MessageBody, StickerBody } from '../dialog/message/MessageBody';
import { bubbleTones } from '../dialog/message/MessageRow';
import type { WebUser } from '../dialog/message/types';
import { useReadonlyMsgPress } from '../dialog/message/useReadonlyMsgPress';
import { taskApi, type LogChange, type Page, type TaskHandoff, type TaskLog, type TaskMessage } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { useOpenDiscussion } from './TaskDiscussBar';
import { SectionTitle, sectionFrame } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';

export const ACTIVITY_TEXTS = [
  ...BODY_TEXTS, '讨论', '暂无讨论', '查看全部讨论', '在聊天中继续讨论', '动态', '流转', '指派', '没有任何动态', '暂无流转记录', '加载更多', '加载失败', '重试', '系统', '查看历史', '关联子任务', '重置',
  '温馨提示', '确定重置为【(*)】吗？', '负责人', '状态', '无', '未知成员',
] as const;

export type ActivityTab = 'discussion' | 'log' | 'handoff';

function activityTabs(discussion: boolean, handoff: boolean): ActivityTab[] {
  return [...(discussion ? ['discussion' as const] : []), 'log', ...(handoff ? ['handoff' as const] : [])];
}

/** 实际显示的页签：选中的页签没了（如流转被关闭）时退回第一个 */
export function currentActivityTab(tab: ActivityTab, discussion: boolean, handoff: boolean): ActivityTab {
  const tabs = activityTabs(discussion, handoff);
  return tabs.includes(tab) ? tab : tabs[0];
}

const TAB_LABELS = { discussion: '讨论', log: '动态', handoff: '流转' } as const;

/** 页签按 body（16）排版，未选中的缩到 subhead（14）大小 */
const TAB_SCALE = 14 / 16;
const TAB_DURATION = 240;

const AVATAR = 24;
/** 讨论里的图片、视频比会话页小一号 */
const MEDIA_BOX = { width: 160, height: 160 };
/** 任务有变化后重新取第一页的延迟（连续推送只取一次） */
const REFRESH_DELAY = 600;

/**
 * 属性等内容下方的讨论 / 动态 / 流转：讨论是任务对话最新的几条消息（能讨论时才有），点了进会话页继续；
 * 动态、流转（流转在系统设置开启时才有）按日期分组，新的在前，底部加载更多。任务有变化时重新取第一页
 */
export function TaskActivity({ task, refreshKey, tab, discussion, handoff, language, colors, scrollY, bottomSpace, fillHeight, onTab, onSubtask, onAssign }: {
  task: WebTask;
  /** 下拉刷新时加一，各列表重取第一页 */
  refreshKey: number;
  /** 选中的页签（页面据此决定底部讨论栏是否显示） */
  tab: ActivityTab;
  discussion: boolean;
  handoff: boolean;
  language: string;
  colors: Colors;
  /** 页面的滚动位置 */
  scrollY: SharedValue<number>;
  /** 本区下方（页面底部）的留白，随页签变（讨论栏只在讨论页签显示） */
  bottomSpace: (tab: ActivityTab) => number;
  /** 切到 tab 后本区里 view 至少要多高，页面才不用往回滚 */
  fillHeight: (view: ComponentRef<typeof View>, tab: ActivityTab) => Promise<number>;
  onTab: (tab: ActivityTab) => void;
  /** 点了动态里的子任务 */
  onSubtask: (id: number) => void;
  /** 打开指派负责人（有权限时才有入口） */
  onAssign: () => void;
}) {
  const tabs = activityTabs(discussion, handoff);
  const [canAssign, setCanAssign] = useState(false);
  const current = currentActivityTab(tab, discussion, handoff);
  // 看过的页签留着不卸载（只隐藏），再切回来先显示上次的内容，同时静默重取
  const [visited, setVisited] = useState<ActivityTab[]>([current]);
  if (!visited.includes(current)) setVisited([...visited, current]);
  const shown = (item: ActivityTab) => tabs.includes(item) && visited.includes(item);
  const pane = (item: ActivityTab) => item !== current && styles.hidden;
  // 换页签时新列表加载中或本身更短、底部讨论栏收起，页面滚在下面时会被往回顶。列表区先撑住，
  // 让页面总高度不变，再收到刚好铺满可视区域；之后往上滚多少就再收多少，撑出的空白不会被看到
  const listRef = useRef<ComponentRef<typeof View>>(null);
  const listHeight = useRef(0);
  const hold = useSharedValue(0);
  const holdStyle = useAnimatedStyle(() => ({ minHeight: hold.get() }));
  useAnimatedReaction(() => scrollY.get(), (now, prev) => {
    if (prev !== null && now < prev && hold.get() > 0) hold.set(Math.max(0, hold.get() - (prev - now)));
  });
  const switchTab = (item: ActivityTab) => {
    if (item === current) return;
    const height = Math.max(0, listHeight.current + bottomSpace(current) - bottomSpace(item));
    hold.set(height);
    if (listRef.current) fillHeight(listRef.current, item).then((fill) => hold.set(Math.max(0, Math.min(height, fill)))).catch(() => {});
    onTab(item);
  };

  return (
    <View style={[sectionFrame.section, { borderTopColor: colors.bg }]}>
      <View style={[sectionFrame.header, styles.header]}>
        {tabs.length > 1 ? (
          <ActivityTabs key={tabs.join()} tabs={tabs} current={current} colors={colors} onPress={switchTab} />
        ) : (
          <SectionTitle title={t('动态')} colors={colors} />
        )}
        {current === 'handoff' && canAssign && (
          <Pressable hitSlop={10} onPress={onAssign} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
            <Text style={[typography.subhead, styles.assign, { color: colors.primaryText }]}>{t('指派')}</Text>
          </Pressable>
        )}
      </View>
      <Animated.View ref={listRef} style={holdStyle} onLayout={(event) => { listHeight.current = event.nativeEvent.layout.height; }}>
        {shown('discussion') && (
          <View style={pane('discussion')}>
            <DiscussionList task={task} refreshKey={refreshKey} active={current === 'discussion'} language={language} colors={colors} />
          </View>
        )}
        {shown('log') && (
          <View style={pane('log')}>
            <LogList task={task} refreshKey={refreshKey} active={current === 'log'} language={language} colors={colors} onSubtask={onSubtask} />
          </View>
        )}
        {shown('handoff') && (
          <View style={pane('handoff')}>
            <HandoffList task={task} refreshKey={refreshKey} active={current === 'handoff'} colors={colors} onCanAssign={setCanAssign} />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

/**
 * 页签：选中的大一号、加粗、主题色，其余小一号、灰色；切换时字号与颜色渐变，底部横线滑到选中的页签下
 */
function ActivityTabs({ tabs, current, colors, onPress }: {
  tabs: ActivityTab[];
  current: ActivityTab;
  colors: Colors;
  onPress: (tab: ActivityTab) => void;
}) {
  const index = tabs.indexOf(current);
  // 从 from 切到 to，progress 0→1；只在这两个页签之间过渡，跨过的页签不跟着亮
  const from = useSharedValue(index);
  const to = useSharedValue(index);
  const progress = useSharedValue(1);
  useEffect(() => {
    if (to.get() === index) return;
    from.set(to.get());
    to.set(index);
    progress.set(0);
    progress.set(withTiming(1, { duration: TAB_DURATION }));
  }, [index, from, to, progress]);
  // 各页签按选中时的大小布局，横线的位置、宽度取自它们
  const measured = useRef<{ x: number; width: number }[]>([]);
  const layouts = useSharedValue<{ x: number; width: number }[]>([]);
  const lineStyle = useAnimatedStyle(() => {
    const start = layouts.get()[from.get()];
    const end = layouts.get()[to.get()];
    if (!start || !end) return { opacity: 0 };
    const p = progress.get();
    return { opacity: 1, left: start.x + (end.x - start.x) * p, width: start.width + (end.width - start.width) * p };
  });

  return (
    <View style={styles.tabs}>
      {tabs.map((item, i) => (
        <Pressable
          key={item}
          accessibilityRole="tab"
          accessibilityState={{ selected: item === current }}
          hitSlop={{ top: 8, bottom: 8, left: spacing.md, right: spacing.md }}
          onPress={() => onPress(item)}
          onLayout={(event) => {
            const { x, width } = event.nativeEvent.layout;
            measured.current[i] = { x, width };
            layouts.set([...measured.current]);
          }}
        >
          <TabLabel label={t(TAB_LABELS[item])} index={i} from={from} to={to} progress={progress} colors={colors} />
        </Pressable>
      ))}
      <Animated.View pointerEvents="none" style={[styles.tabLine, { backgroundColor: colors.primaryText }, lineStyle]} />
    </View>
  );
}

/** 选中与未选中两层文字叠在一起交叉淡入淡出，同时整体按比例缩放（以左下角为原点，与下方内容左对齐） */
function TabLabel({ label, index, from, to, progress, colors }: {
  label: string;
  index: number;
  from: SharedValue<number>;
  to: SharedValue<number>;
  progress: SharedValue<number>;
  colors: Colors;
}) {
  const active = useDerivedValue(() => (to.get() === index ? progress.get() : 0) + (from.get() === index ? 1 - progress.get() : 0));
  const scaleStyle = useAnimatedStyle(() => ({ transform: [{ scale: TAB_SCALE + (1 - TAB_SCALE) * active.get() }] }));
  const activeStyle = useAnimatedStyle(() => ({ opacity: active.get() }));
  const idleStyle = useAnimatedStyle(() => ({ opacity: 1 - active.get() }));

  return (
    <Animated.View style={[styles.tabLabel, scaleStyle]}>
      <Animated.Text style={[typography.body, styles.tabText, styles.tabActive, { color: colors.primaryText }, activeStyle]}>{label}</Animated.Text>
      <Animated.Text style={[typography.body, styles.tabText, styles.tabIdle, { color: colors.text3 }, idleStyle]}>{label}</Animated.Text>
    </Animated.View>
  );
}

interface Paged<T> {
  list: T[];
  users: Record<number, WebUser>;
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
  more: () => void;
  reload: () => void;
}

/**
 * 分页加载：load(已有的, 页码) 取下一页；task 变化或下拉刷新（refreshKey 变）后延迟重取第一页，
 * 隐藏（active 为 false）时不取，再显示时立即重取。已有内容时重取第一页是静默的：不转圈，取回前保留旧内容
 */
function usePaged<T extends { id: number }, P extends Page<T>>(
  task: WebTask,
  refreshKey: number,
  active: boolean,
  load: (loaded: T[], page: number) => Promise<P>,
  onPage?: (page: P) => void,
): Paged<T> {
  const [list, setList] = useState<T[]>([]);
  const [users, setUsers] = useState<Record<number, WebUser>>({});
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const state = useRef({ list, page: 0, seq: 0 });
  const loadRef = useRef(load);
  const onPageRef = useRef(onPage);
  useEffect(() => {
    loadRef.current = load;
    onPageRef.current = onPage;
  });

  const fetchPage = useCallback((reset: boolean) => {
    const seq = ++state.current.seq;
    const loaded = reset ? [] : state.current.list;
    const page = reset ? 1 : state.current.page + 1;
    if (!reset || state.current.list.length === 0) setLoading(true);
    setFailed(false);
    loadRef.current(loaded, page).then((res) => {
      if (seq !== state.current.seq) return;
      const next = [...loaded, ...res.list];
      state.current.list = next;
      state.current.page = page;
      setList(next);
      setUsers((prev) => ({ ...prev, ...Object.fromEntries(res.users.map((user) => [user.userid, user])) }));
      setHasMore(res.hasMore);
      onPageRef.current?.(res);
    }, () => {
      // 重取第一页失败时还留着旧内容，就不打扰（下次推送或回到本页再取）
      if (seq === state.current.seq) setFailed(!reset || state.current.list.length === 0);
    }).finally(() => {
      if (seq === state.current.seq) setLoading(false);
    });
  }, []);

  // 显示时（首次或从隐藏切回）立即取，之后任务每有变化（推送）或下拉刷新时延迟重取，两者同时来只取一次
  const wasActive = useRef(false);
  useEffect(() => {
    if (!active) {
      wasActive.current = false;
      return;
    }
    if (!wasActive.current) {
      wasActive.current = true;
      fetchPage(true);
      return;
    }
    const timer = setTimeout(() => fetchPage(true), REFRESH_DELAY);
    return () => clearTimeout(timer);
  }, [task, refreshKey, active, fetchPage]);

  const more = useCallback(() => fetchPage(false), [fetchPage]);
  const reload = useCallback(() => fetchPage(true), [fetchPage]);
  return { list, users, hasMore, loading, failed, more, reload };
}

/** 按日期分组成卡片，组上方为日期 */
function DayGroups<T extends { id: number; at: number; userid: number }>({ paged, empty, colors, render }: {
  paged: Paged<T>;
  empty: string;
  colors: Colors;
  /** first：同一日期里连续同一人的第一条（显示头像与名字） */
  render: (item: T, first: boolean) => ReactNode;
}) {
  const { list, hasMore, loading, failed } = paged;
  const groups: { day: string; items: T[] }[] = [];
  list.forEach((item) => {
    const day = formatDay(item.at);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  });

  if (list.length === 0) {
    return (
      <View style={styles.placeholder}>
        {loading
          ? <ActivityIndicator color={colors.text3} />
          : failed
            ? <FooterButton label={t('重试')} hint={t('加载失败')} colors={colors} onPress={paged.reload} />
            : <Text style={[typography.subhead, { color: colors.text3 }]}>{empty}</Text>}
      </View>
    );
  }
  return (
    <View style={styles.groups}>
      {groups.map((group, index) => (
        <View key={group.day} style={styles.group}>
          <Text style={[typography.caption, styles.day, { color: colors.text3 }]}>{group.day}</Text>
          <View>
            {group.items.map((item, i) => {
              const first = i === 0 || group.items[i - 1].userid !== item.userid;
              return (
                <View key={item.id}>{render(item, first)}</View>
              );
            })}
            {index === groups.length - 1 && (hasMore || failed) && (
              loading
                ? <View style={styles.footer}><ActivityIndicator color={colors.text3} /></View>
                : <FooterButton label={t(failed ? '重试' : '加载更多')} hint={failed ? t('加载失败') : ''} colors={colors} onPress={paged.more} />
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

function FooterButton({ label, hint, colors, onPress }: { label: string; hint: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} style={({ pressed: down }) => [styles.footer, down && { opacity: pressed.iconOpacity }]}>
      {hint ? <Text style={[typography.subhead, { color: colors.text3 }]}>{hint}</Text> : null}
      <Text style={[typography.subhead, { color: colors.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

/** 一条记录的外框：左侧头像（连续同一人只在第一条显示），右侧名字与时间，下面为内容 */
function Entry({ userid, at, first, users, colors, children }: {
  userid: number; at: number; first: boolean; users: Record<number, WebUser>; colors: Colors; children: ReactNode;
}) {
  const user = users[userid];
  const name = userid > 0 ? user?.nickname || t('未知成员') : t('系统');
  return (
    <View style={[styles.entry, !first && styles.entryNext]}>
      <View style={styles.avatar}>
        {first && <UserAvatar uri={user?.userimg} name={name} icon={userid > 0 ? undefined : UserStar} size={AVATAR} />}
      </View>
      <View style={styles.entryMain}>
        {first && (
          <View style={styles.entryHead}>
            <Text style={[typography.subhead, styles.grow, { color: colors.text2 }]} numberOfLines={1}>{name}</Text>
            <Text style={[typography.caption, { color: colors.text4 }]}>{formatTime(at)}</Text>
          </View>
        )}
        {first ? children : (
          // 同一人的后续记录：时间放在内容右侧，不另占一行
          <View style={styles.entryHead}>
            <View style={[styles.grow, styles.entryBody]}>{children}</View>
            <Text style={[typography.caption, styles.entryTime, { color: colors.text4 }]}>{formatTime(at)}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

function userNames(ids: number[], users: Record<number, WebUser>): string {
  return ids.map((id) => users[id]?.nickname || t('未知成员')).join('、');
}

/** 动态的变化：两项为「前 → 后」，更多项用逗号隔开 */
function Changes({ changes, users, colors }: { changes: LogChange[]; users: Record<number, WebUser>; colors: Colors }) {
  const connector = changes.length > 2 ? ', ' : ' → ';
  return changes.map((change, index) => (
    <Fragment key={index}>
      {index > 0 && <Text style={{ color: colors.text3 }}>{connector}</Text>}
      {change.type === 'value' && <Text style={styles.value}>{change.text || '-'}</Text>}
      {change.type === 'users' && <Text style={styles.value}>{[userNames(change.ids, users), ...change.names].filter(Boolean).join('、') || '-'}</Text>}
      {change.type === 'tags' && change.tags.map((tag, i) => (
        <Text key={i} style={[styles.value, { color: tag.color || colors.text }]}>{i > 0 ? ' ' : ''}#{tag.name}</Text>
      ))}
    </Fragment>
  ));
}

/**
 * 讨论：任务对话最新的几条消息，消息内容同会话页，可点开（同合并转发详情，没有长按消息菜单）；
 * 底部「查看全部讨论」/「在聊天中继续讨论」进会话页
 */
function DiscussionList({ task, refreshKey, active, language, colors }: {
  task: WebTask; refreshKey: number; active: boolean; language: string; colors: Colors;
}) {
  const paged = usePaged<TaskMessage, Page<TaskMessage>>(task, refreshKey, active, () => taskApi.discussion(task.id).then((res) => ({ ...res, hasMore: false })));
  const { open } = useOpenDiscussion(task.id);
  const tone = useMemo(() => bubbleTones(colors).peer, [colors]);
  const { list, reload } = paged;
  const { handlers, open: openMsg, longPress } = useReadonlyMsgPress(list, language);
  // 从会话页（或别的页）回来时静默重取，带上刚在那边发的消息；刚显示时已经取过，跳过；隐藏时不取
  const shown = useRef(false);
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  });
  useFocusEffect(useCallback(() => {
    if (shown.current && activeRef.current) reload();
    shown.current = true;
  }, [reload]));

  return (
    <>
      <DayGroups
        paged={paged}
        empty={t('暂无讨论')}
        colors={colors}
        render={(msg, first) => (
          <Entry userid={msg.userid} at={msg.at} first={first} users={paged.users} colors={colors}>
            <Pressable style={styles.bubble} onPress={() => openMsg(msg)} onLongPress={longPress(msg)}>
              {isStickerBody(msg.body) ? <StickerBody body={msg.body} />
                : isMediaBody(msg.body) ? <MediaBody body={msg.body} tone={tone} maxBox={MEDIA_BOX} />
                  : (
                    <View style={[styles.bubblePadded, { backgroundColor: colors.fill }]}>
                      <MessageBody body={msg.body} msgId={msg.id} tone={tone} users={paged.users} handlers={handlers} />
                    </View>
                  )}
            </Pressable>
          </Entry>
        )}
      />
      {list.length > 0 && (
        <FooterButton label={t(task.msgNum > list.length ? '查看全部讨论' : '在聊天中继续讨论')} hint="" colors={colors} onPress={open} />
      )}
    </>
  );
}

function LogList({ task, refreshKey, active, language, colors, onSubtask }: {
  task: WebTask; refreshKey: number; active: boolean; language: string; colors: Colors; onSubtask: (id: number) => void;
}) {
  const paged = usePaged<TaskLog, Page<TaskLog>>(task, refreshKey, active, (_loaded, page) => taskApi.logs(task.id, page));

  const reset = (log: TaskLog) => {
    confirmDialog({ title: t('温馨提示'), message: t('确定重置为【(*)】吗？', log.resetTo), okText: t('重置'), okStyle: 'warning' })
      .then(() => taskApi.resetFromLog(log.id))
      .then(toastMsg)
      .catch((error: unknown) => error instanceof Error && error.message && toastError(error));
  };

  return (
    <DayGroups
      paged={paged}
      empty={t('没有任何动态')}
      colors={colors}
      render={(log, first) => (
        <Entry userid={log.userid} at={log.at} first={first} users={paged.users} colors={colors}>
          <Text style={[typography.callout, { color: colors.text }]}>
            {log.detail}
            {log.changes.length > 0 && <Text style={{ color: colors.text3 }}>{': '}</Text>}
            <Changes changes={log.changes} users={paged.users} colors={colors} />
          </Text>
          {(log.historyId > 0 || !!log.subtask || !!log.resetTo) && (
            <View style={styles.links}>
              {log.historyId > 0 && (
                <Link
                  label={t('查看历史')}
                  colors={colors}
                  onPress={() => router.push({ pathname: '/task-content-version', params: { id: task.id, historyId: log.historyId, time: log.at, language } })}
                />
              )}
              {log.subtask && (
                <Link label={`${t('关联子任务')}: ${log.subtask.name}`} colors={colors} onPress={() => log.subtask && onSubtask(log.subtask.id)} />
              )}
              {!!log.resetTo && !task.readonly && <Link label={t('重置')} colors={colors} onPress={() => reset(log)} />}
            </View>
          )}
        </Entry>
      )}
    />
  );
}

function Link({ label, colors, onPress }: { label: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable hitSlop={6} onPress={onPress} style={({ pressed: down }) => [styles.link, down && { opacity: pressed.iconOpacity }]}>
      <Text style={[typography.subhead, { color: colors.link }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function HandoffList({ task, refreshKey, active, colors, onCanAssign }: {
  task: WebTask; refreshKey: number; active: boolean; colors: Colors; onCanAssign: (can: boolean) => void;
}) {
  const paged = usePaged<TaskHandoff, Page<TaskHandoff> & { canAssign: boolean }>(
    task,
    refreshKey,
    active,
    (loaded) => taskApi.handoffs(task.id, loaded[loaded.length - 1]?.id ?? 0),
    (page) => onCanAssign(page.canAssign),
  );
  const people = (ids: number[]) => (ids.length > 0 ? userNames(ids, paged.users) : t('无'));

  return (
    <DayGroups
      paged={paged}
      empty={t('暂无流转记录')}
      colors={colors}
      render={(item, first) => (
        <Entry userid={item.userid} at={item.at} first={first} users={paged.users} colors={colors}>
          <Text style={[typography.callout, { color: colors.text }]}>{item.label}</Text>
          {item.owners && (
            <Text style={[typography.subhead, { color: colors.text2 }]}>
              {`${t('负责人')}: `}
              {item.owners.before && <Text>{`${people(item.owners.before)} → `}</Text>}
              <Text style={{ color: colors.text }}>{people(item.owners.after)}</Text>
            </Text>
          )}
          {item.flow && (
            <Text style={[typography.subhead, { color: colors.text2 }]}>
              {`${t('状态')}: ${item.flow[0]} → `}
              <Text style={{ color: colors.text }}>{item.flow[1]}</Text>
            </Text>
          )}
          {item.states.map((text) => <Text key={text} style={[typography.subhead, { color: colors.text2 }]}>{text}</Text>)}
          {!!item.note && (
            <Text style={[typography.subhead, styles.note, { color: colors.text, borderLeftColor: colors.separator }]}>{item.note}</Text>
          )}
        </Entry>
      )}
    />
  );
}

const styles = StyleSheet.create({
  header: { justifyContent: 'space-between' },
  tabs: { flexDirection: 'row', gap: spacing.xxl, paddingTop: spacing.xs, paddingBottom: spacing.xs + 4 },
  tabLabel: { transformOrigin: 'left bottom' },
  tabText: { letterSpacing: 1 },
  tabActive: { fontWeight: '600' },
  tabIdle: { position: 'absolute', left: 0, bottom: 0 },
  tabLine: { position: 'absolute', bottom: 0, height: 2, borderRadius: 1 },
  hidden: { display: 'none' },
  assign: { fontWeight: '600', paddingHorizontal: spacing.sm },
  groups: { gap: spacing.md, paddingTop: spacing.sm },
  group: { gap: spacing.xs + 2 },
  day: { paddingHorizontal: spacing.page },
  placeholder: { minHeight: 96, alignItems: 'center', justifyContent: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, minHeight: 48 },
  entry: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  entryNext: { paddingTop: 0 },
  avatar: { width: AVATAR },
  entryMain: { flex: 1, gap: 2, paddingBottom: spacing.xs },
  entryHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  grow: { flex: 1 },
  entryBody: { gap: 2 },
  entryTime: { alignSelf: 'flex-start', marginTop: 3 },
  value: { fontWeight: '500' },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.xs, marginTop: 2 },
  link: { maxWidth: '100%' },
  bubble: { alignSelf: 'flex-start', maxWidth: '100%', marginTop: 2 },
  bubblePadded: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.block },
  note: { marginTop: spacing.xs, paddingLeft: spacing.sm, borderLeftWidth: 2 },
});
