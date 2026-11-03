import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { radius, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { flowColor } from '../dialog/ai/AiBody';
import { taskApi } from '../dialog/ai/api';
import { useBackToWeb } from '../shared-webview/useBackToWeb';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { userApi, type WorkCounts, type WorkOwner, type WorkProject, type WorkTask } from './api';

const TEXTS = [
  '项目与任务', '项目', '待办', '已完成', '全部', '负责', '协作', '负责人', '管理员', '成员', '任务',
  '暂无项目', '暂无任务', '操作失败', '加载失败',
] as const;

type Tab = 'project' | 'todo' | 'done';

const TABS: { key: Tab; label: string }[] = [
  { key: 'project', label: '项目' },
  { key: 'todo', label: '待办' },
  { key: 'done', label: '已完成' },
];

const OWNERS: { value: WorkOwner; label: string }[] = [
  { value: null, label: '全部' },
  { value: 1, label: '负责' },
  { value: 0, label: '协作' },
];

const ROLE_TEXTS: Record<WorkProject['role'], string> = { owner: '负责人', deputy: '管理员', member: '成员' };

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 项目与任务（用户资料页进入，有权限才有入口）：其参与的项目、待办与已完成任务；
 * 任务可按负责 / 协作筛选，点项目回网页打开，点任务开任务页
 */
export function UserWorksScreen({ userid }: { userid: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const [tab, setTab] = useState<Tab>('project');
  const [owner, setOwner] = useState<WorkOwner>(null);
  const [counts, setCounts] = useState<WorkCounts | null>(null);

  // 待办、已完成的数量随筛选变
  useEffect(() => {
    let stale = false;
    userApi.workCounts(userid, owner).then((data) => !stale && setCounts(data)).catch(() => {});
    return () => {
      stale = true;
    };
  }, [userid, owner]);

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t('项目与任务')} colors={colors} onBack={() => router.back()} />
      <View style={[styles.bar, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <View style={styles.tabs}>
          {TABS.map((item) => {
            const active = item.key === tab;
            return (
              <Pressable key={item.key} onPress={() => setTab(item.key)} style={[styles.tab, active && { backgroundColor: colors.primarySoft }]}>
                <Text style={[typography.subhead, { color: active ? colors.primaryText : colors.text2 }]}>{t(item.label)}</Text>
                {counts && (
                  <Text style={[typography.caption, { color: active ? colors.primaryText : colors.text3 }]}>{counts[item.key]}</Text>
                )}
              </Pressable>
            );
          })}
        </View>
        {tab !== 'project' && (
          <View style={[styles.segment, { backgroundColor: colors.fill }]}>
            {OWNERS.map((item) => {
              const active = item.value === owner;
              return (
                <Pressable
                  key={item.label}
                  onPress={() => setOwner(item.value)}
                  style={[styles.segmentItem, active && { backgroundColor: colors.segmentActive }]}
                >
                  <Text style={[typography.footnote, { color: active ? colors.text : colors.text3, fontWeight: active ? '600' : '400' }]}>{t(item.label)}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
      {tab === 'project'
        ? <WorkList key="project" load={(page) => userApi.workProjects(userid, page)} empty={t('暂无项目')} render={(item) => <ProjectRow project={item} colors={colors} />} colors={colors} />
        : (
          <WorkList
            key={`${tab}-${owner}`}
            load={(page) => userApi.workTasks(userid, tab === 'done', owner, page)}
            empty={t('暂无任务')}
            render={(item) => <TaskRow task={item} showOwner={owner === null} colors={colors} />}
            colors={colors}
          />
        )}
    </View>
  );
}

/** 分页列表：滚到底续载，行放在一张卡片里 */
function WorkList<T extends { id: number }>({ load, empty, render, colors }: {
  load: (page: number) => Promise<{ list: T[]; hasMore: boolean }>;
  empty: string;
  render: (item: T) => ReactNode;
  colors: Colors;
}) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const paging = useRef({ page: 0, hasMore: true, loading: false });
  // 列表按分类与筛选换 key 重建，取数方式在其生命周期内不变
  const [loadPage] = useState(() => load);

  const loadMore = useCallback(() => {
    const state = paging.current;
    if (!state.hasMore || state.loading) return;
    state.loading = true;
    loadPage(state.page + 1).then(({ list, hasMore }) => {
      state.page += 1;
      state.hasMore = hasMore;
      setItems((prev) => [...prev, ...list.filter((item) => !prev.some((old) => old.id === item.id))]);
      setLoaded(true);
    }).catch((reason: unknown) => {
      if (state.page === 0) setError(true);
      else failed(reason);
    }).finally(() => {
      state.loading = false;
    });
  }, [loadPage]);

  useEffect(loadMore, [loadMore]);

  if (!loaded) {
    return error
      ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
      : <ActivityIndicator style={styles.placeholder} color={colors.text3} />;
  }
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => String(item.id)}
      onEndReached={loadMore}
      onEndReachedThreshold={0.5}
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xxl }]}
      ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{empty}</Text>}
      renderItem={({ item, index }) => (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface },
            index === 0 && styles.rowFirst,
            index === items.length - 1 && styles.rowLast,
          ]}
        >
          <View style={index > 0 && { borderTopColor: colors.separator, borderTopWidth: StyleSheet.hairlineWidth, marginLeft: spacing.lg }} />
          {render(item)}
        </View>
      )}
    />
  );
}

function ProjectRow({ project, colors }: { project: WorkProject; colors: Colors }) {
  const backToWeb = useBackToWeb();
  const progress = project.taskTotal > 0 ? project.taskDone / project.taskTotal : 0;
  return (
    <Pressable
      onPress={() => userApi.openProject(project.id).then(({ leave }) => leave && backToWeb()).catch(failed)}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      <View style={styles.rowTop}>
        <Text style={[typography.body, styles.grow, { color: colors.text }]} numberOfLines={1}>{project.name}</Text>
        <Text style={[typography.caption, { color: project.role === 'member' ? colors.text3 : colors.primaryText }]}>{t(ROLE_TEXTS[project.role])}</Text>
      </View>
      <View style={styles.rowTop}>
        <View style={[styles.track, { backgroundColor: colors.fill }]}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: colors.primary }]} />
        </View>
        <Text style={[typography.caption, styles.progressText, { color: colors.text3 }]}>{`${t('任务')} ${project.taskDone}/${project.taskTotal}`}</Text>
      </View>
    </Pressable>
  );
}

/** showOwner：没按身份筛选时标出负责还是协作 */
function TaskRow({ task, showOwner, colors }: { task: WorkTask; showOwner: boolean; colors: Colors }) {
  // 没有工作流的任务只区分是否完成
  const flowName = task.flowName || (task.complete ? t('已完成') : '');
  const color = flowColor(task.flowColor, task.flowName ? task.flowStatus : 'end', colors);
  return (
    <Pressable
      onPress={() => taskApi.open(task.id).catch(failed)}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      <View style={styles.rowTop}>
        {!!flowName && (
          <View style={[styles.flow, { borderColor: color }]}>
            <Text style={[typography.caption2, { color }]} numberOfLines={1}>{flowName}</Text>
          </View>
        )}
        <Text style={[typography.body, styles.grow, { color: task.complete ? colors.text3 : colors.text }]} numberOfLines={2}>{task.name}</Text>
      </View>
      <View style={styles.rowTop}>
        <Text style={[typography.footnote, styles.grow, { color: colors.text3 }]} numberOfLines={1}>
          {[task.project, showOwner && t(task.owner ? '负责' : '协作')].filter(Boolean).join(' · ')}
        </Text>
        {!!task.end && (
          <Text style={[typography.footnote, { color: task.overdue && !task.complete ? colors.danger : colors.text3 }]}>{task.end}</Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  bar: { borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.page, paddingVertical: spacing.sm, gap: spacing.sm },
  tabs: { flexDirection: 'row', gap: spacing.xs },
  tab: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill },
  segment: { flexDirection: 'row', padding: 2, borderRadius: radius.block / 1.25 },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: spacing.xs + 2, borderRadius: radius.block / 1.5 },
  list: { paddingTop: spacing.md, paddingHorizontal: spacing.page },
  card: { overflow: 'hidden' },
  rowFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  rowLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  row: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xs + 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  // 定宽右对齐，各行进度条等长
  progressText: { minWidth: 88, textAlign: 'right' },
  flow: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: spacing.sm - 2, paddingVertical: 1, maxWidth: 96 },
});
