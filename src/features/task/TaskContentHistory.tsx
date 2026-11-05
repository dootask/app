import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { radius, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { formatDay, formatTime, PARTS_TEXTS } from '../dialog/parts';
import { imageUrls } from '../dialog/message/gallery';
import { RICH_TEXTS, RichBlocks, type RichHandlers } from '../dialog/message/RichText';
import type { Block, WebUser } from '../dialog/message/types';
import { useRunPress } from '../dialog/message/useRunPress';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { taskApi, type ContentVersion } from './api';
import { descriptionTone } from './TaskDescription';
import { toastError } from './useTaskStatusMenu';

const TEXTS = [...PARTS_TEXTS, ...RICH_TEXTS, '历史记录', '当前版本', '没有相关的数据', '加载失败', '未知成员', '无内容'] as const;

/** 版本时间：日期 + 时分 */
function versionTime(ms: number): string {
  return ms > 0 ? `${formatDay(ms)} ${formatTime(ms)}` : '-';
}

/**
 * 描述的历史版本：新的在前，第一条为当前版本；点其余版本看当时的描述
 */
export function TaskContentHistory({ id, language }: { id: number; language: string }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<ContentVersion[]>([]);
  const [users, setUsers] = useState<Record<number, WebUser>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const paging = useRef({ page: 0, hasMore: true, loading: false });

  const loadMore = useCallback(() => {
    const state = paging.current;
    if (!state.hasMore || state.loading) return;
    state.loading = true;
    taskApi.contentHistory(id, state.page + 1).then(({ list, users: more, hasMore }) => {
      state.page += 1;
      state.hasMore = hasMore;
      setItems((prev) => [...prev, ...list.filter((item) => !prev.some((old) => old.id === item.id))]);
      setUsers((prev) => ({ ...prev, ...Object.fromEntries(more.map((user) => [user.userid, user])) }));
      setLoaded(true);
    }).catch((reason: unknown) => {
      if (state.page === 0) setError(true);
      else toastError(reason);
    }).finally(() => {
      state.loading = false;
    });
  }, [id]);

  useEffect(loadMore, [loadMore]);

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t('历史记录')} colors={colors} onBack={() => router.back()} />
      {!loaded ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.id)}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xxl }]}
          ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('没有相关的数据')}</Text>}
          renderItem={({ item, index }) => (
            <VersionRow
              version={item}
              user={users[item.userid]}
              current={index === 0}
              last={index === items.length - 1}
              colors={colors}
              onPress={() => router.push({ pathname: '/task-content-version', params: { id, historyId: item.id, time: item.createdAt, language } })}
            />
          )}
        />
      )}
    </View>
  );
}

function VersionRow({ version, user, current, last, colors, onPress }: {
  version: ContentVersion;
  user: WebUser | undefined;
  /** 第一条：当前版本，不可点 */
  current: boolean;
  last: boolean;
  colors: Colors;
  onPress: () => void;
}) {
  const name = user?.nickname || (version.userid > 0 ? t('未知成员') : '-');
  return (
    <View style={[{ backgroundColor: colors.surface }, current && styles.rowFirst, last && styles.rowLast]}>
      {!current && <View style={[styles.divider, { backgroundColor: colors.separator }]} />}
      <Pressable
        disabled={current}
        onPress={onPress}
        style={({ pressed: down }) => [styles.row, current && styles.rowFirst, last && styles.rowLast, down && { backgroundColor: colors.fillPressed }]}
      >
        <View style={styles.rowMain}>
          <View style={styles.rowTop}>
            <Text style={[typography.body, { color: colors.text }]}>{versionTime(version.createdAt)}</Text>
            {current && (
              <View style={[styles.badge, { backgroundColor: colors.primarySoft }]}>
                <Text style={[typography.caption, { color: colors.primaryText }]}>{t('当前版本')}</Text>
              </View>
            )}
          </View>
          {!!version.desc && <Text style={[typography.subhead, { color: colors.text2 }]} numberOfLines={2}>{version.desc}</Text>}
          {version.userid > 0 && (
            <View style={styles.author}>
              <UserAvatar userid={version.userid} uri={user?.userimg} name={name} bot={user?.bot} size={20} />
              <Text style={[typography.caption, { color: colors.text3 }]} numberOfLines={1}>{name}</Text>
            </View>
          )}
        </View>
        {!current && <Icon icon={ChevronRight} color={colors.text4} size={18} />}
      </Pressable>
    </View>
  );
}

/**
 * 某个历史版本的描述（只读），标题为版本时间
 */
export function TaskContentVersion({ id, historyId, time, language }: { id: number; historyId: number; time: number; language: string }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [error, setError] = useState(false);
  const onPressRun = useRunPress();
  const tone = useMemo(() => descriptionTone(colors), [colors]);

  useEffect(() => {
    taskApi.contentVersion(id, historyId).then(setBlocks).catch(() => setError(true));
  }, [id, historyId]);

  const handlers = useMemo<RichHandlers>(() => ({
    selectable: true,
    onPressRun,
    onPressImage: (block) => {
      if (!block.url || !blocks) return;
      const paths = imageUrls(blocks);
      openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(block.url)), language });
    },
  }), [onPressRun, blocks, language]);

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader title={versionTime(time)} colors={colors} onBack={() => router.back()} />
      {blocks === null ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : blocks.length === 0 ? (
        <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('无内容')}</Text>
      ) : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}>
          <RichBlocks blocks={blocks} tone={tone} handlers={handlers} />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  list: { paddingHorizontal: spacing.page, paddingTop: spacing.lg },
  rowFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  rowLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  rowMain: { flex: 1, gap: spacing.xs },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: 1, borderRadius: radius.pill },
  author: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  content: { padding: spacing.lg },
});
