import { router } from 'expo-router';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { formatDay, formatTime } from '../dialog/parts';
import type { WebUser } from '../dialog/message/types';
import { taskApi, type LogChange, type Page, type TaskHandoff, type TaskLog } from './api';
import { confirmAlert } from './confirm';
import { RowSeparator } from './TaskSection';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { WebTask } from './useTaskSession';

export const ACTIVITY_TEXTS = [
  '动态', '流转', '指派', '没有任何动态', '暂无流转记录', '加载更多', '加载失败', '重试', '系统', '查看历史', '关联子任务', '重置',
  '温馨提示', '确定重置为【(*)】吗？', '负责人', '状态', '无', '未知成员',
] as const;

type Tab = 'log' | 'handoff';

const AVATAR = 24;
const ROW_INDENT = spacing.lg + AVATAR + spacing.md;
/** 任务有变化后重新取第一页的延迟（连续推送只取一次） */
const REFRESH_DELAY = 600;

/**
 * 属性等内容下方的动态 / 流转（流转在系统设置开启时才有）：按日期分组，新的在前，底部加载更多；
 * 任务有变化时重新取第一页
 */
export function TaskActivity({ task, handoff, language, colors, onSubtask, onAssign }: {
  task: WebTask;
  handoff: boolean;
  language: string;
  colors: Colors;
  /** 点了动态里的子任务 */
  onSubtask: (id: number) => void;
  /** 打开指派负责人（有权限时才有入口） */
  onAssign: () => void;
}) {
  const [tab, setTab] = useState<Tab>('log');
  const [canAssign, setCanAssign] = useState(false);
  const current = handoff ? tab : 'log';

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        {handoff ? (
          <View style={[styles.segment, { backgroundColor: colors.fill }]}>
            {(['log', 'handoff'] as const).map((item) => {
              const active = item === current;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setTab(item)}
                  style={[styles.segmentItem, active && { backgroundColor: colors.segmentActive }]}
                >
                  <Text style={[typography.footnote, { color: active ? colors.text : colors.text3, fontWeight: active ? '600' : '400' }]}>
                    {t(item === 'log' ? '动态' : '流转')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Text style={[typography.footnote, styles.title, { color: colors.text3 }]}>{t('动态')}</Text>
        )}
        {current === 'handoff' && canAssign && (
          <Pressable hitSlop={10} onPress={onAssign} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
            <Text style={[typography.subhead, styles.assign, { color: colors.primaryText }]}>{t('指派')}</Text>
          </Pressable>
        )}
      </View>
      {current === 'log'
        ? <LogList task={task} language={language} colors={colors} onSubtask={onSubtask} />
        : <HandoffList task={task} colors={colors} onCanAssign={setCanAssign} />}
    </View>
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
 * 分页加载：load(已有的, 页码) 取下一页；task 变化后延迟重取第一页（取回前保留旧内容）
 */
function usePaged<T extends { id: number }, P extends Page<T>>(
  task: WebTask,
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
    setLoading(true);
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
      if (seq === state.current.seq) setFailed(true);
    }).finally(() => {
      if (seq === state.current.seq) setLoading(false);
    });
  }, []);

  // 打开时立即取，之后任务每有变化（推送）延迟重取
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      fetchPage(true);
      return;
    }
    const timer = setTimeout(() => fetchPage(true), REFRESH_DELAY);
    return () => clearTimeout(timer);
  }, [task, fetchPage]);

  return { list, users, hasMore, loading, failed, more: () => fetchPage(false), reload: () => fetchPage(true) };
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
      <View style={[styles.card, styles.placeholder, { backgroundColor: colors.surface }]}>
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
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            {group.items.map((item, i) => {
              const first = i === 0 || group.items[i - 1].userid !== item.userid;
              return (
                <View key={item.id}>
                  {i > 0 && first && <RowSeparator left={ROW_INDENT} colors={colors} />}
                  {render(item, first)}
                </View>
              );
            })}
            {index === groups.length - 1 && (hasMore || failed) && (
              <>
                <RowSeparator left={0} colors={colors} />
                {loading
                  ? <View style={styles.footer}><ActivityIndicator color={colors.text3} /></View>
                  : <FooterButton label={t(failed ? '重试' : '加载更多')} hint={failed ? t('加载失败') : ''} colors={colors} onPress={paged.more} />}
              </>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

function FooterButton({ label, hint, colors, onPress }: { label: string; hint: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.footer, down && { backgroundColor: colors.fillPressed }]}>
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
        {first && <UserAvatar userid={userid} uri={user?.userimg} name={name} bot={user?.bot} size={AVATAR} />}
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

function LogList({ task, language, colors, onSubtask }: { task: WebTask; language: string; colors: Colors; onSubtask: (id: number) => void }) {
  const paged = usePaged<TaskLog, Page<TaskLog>>(task, (_loaded, page) => taskApi.logs(task.id, page));

  const reset = (log: TaskLog) => {
    confirmAlert({ title: t('温馨提示'), message: t('确定重置为【(*)】吗？', log.resetTo), okText: t('重置') })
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

function HandoffList({ task, colors, onCanAssign }: { task: WebTask; colors: Colors; onCanAssign: (can: boolean) => void }) {
  const paged = usePaged<TaskHandoff, Page<TaskHandoff> & { canAssign: boolean }>(
    task,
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
  section: { marginHorizontal: spacing.page, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
  title: { paddingHorizontal: spacing.lg },
  segment: { flexDirection: 'row', padding: 2, borderRadius: radius.block / 1.25 },
  segmentItem: { minWidth: 72, alignItems: 'center', paddingVertical: spacing.xs + 2, borderRadius: radius.block / 1.5 },
  assign: { fontWeight: '600', paddingHorizontal: spacing.sm },
  groups: { gap: spacing.md },
  group: { gap: spacing.xs + 2 },
  day: { paddingHorizontal: spacing.lg },
  card: { borderRadius: radius.card, overflow: 'hidden' },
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
  note: { marginTop: spacing.xs, paddingLeft: spacing.sm, borderLeftWidth: 2 },
});
