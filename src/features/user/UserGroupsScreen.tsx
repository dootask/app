import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Avatar } from '../../ui/Avatar';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { avatarColors, radius, spacing, typography, useColors } from '../../ui/tokens';
import { GROUP_TYPE_TEXTS } from '../dialog/info/api';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { userApi, type CommonGroup } from './api';

const TEXTS = [...Object.values(GROUP_TYPE_TEXTS), '我的群组', '共同群组', '暂无共同群组', '(*) 人', '操作失败', '加载失败'] as const;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败') });
}

/**
 * 共同群组（看自己则为我的群组），滚到底续载，点开进群聊
 */
export function UserGroupsScreen({ userid, self }: { userid: number; self: boolean }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [groups, setGroups] = useState<CommonGroup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const paging = useRef({ page: 0, hasMore: true, loading: false });

  const loadMore = useCallback(() => {
    const state = paging.current;
    if (!state.hasMore || state.loading) return;
    state.loading = true;
    userApi.groups(userid, state.page + 1).then(({ list, hasMore }) => {
      state.page += 1;
      state.hasMore = hasMore;
      setGroups((prev) => [...prev, ...list.filter((item) => !prev.some((old) => old.id === item.id))]);
      setLoaded(true);
    }).catch((reason: unknown) => {
      if (state.page === 0) setError(true);
      else failed(reason);
    }).finally(() => {
      state.loading = false;
    });
  }, [userid]);

  useEffect(loadMore, [loadMore]);

  const title = t(self ? '我的群组' : '共同群组');
  if (!loaded) {
    return (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <PageHeader title={title} colors={colors} onBack={() => router.back()} />
        {error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={title} colors={colors} onBack={() => router.back()} />
      <FlatList
        data={groups}
        keyExtractor={(item) => String(item.id)}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xxl }]}
        ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无共同群组')}</Text>}
        renderItem={({ item, index }) => {
          const type = GROUP_TYPE_TEXTS[item.groupType];
          return (
            <Pressable
              onPress={() => userApi.openDialog(item.id).catch(failed)}
              style={({ pressed: down }) => [
                styles.row,
                { backgroundColor: down ? colors.fillPressed : colors.surface },
                index === 0 && styles.rowFirst,
                index === groups.length - 1 && styles.rowLast,
              ]}
            >
              <Avatar
                key={item.avatar}
                uri={item.avatar}
                name={item.name}
                color={avatarColors.group[item.groupType as keyof typeof avatarColors.group] ?? avatarColors.group.default}
                size={40}
              />
              <View style={[styles.rowMain, index > 0 && { borderTopColor: colors.separator, borderTopWidth: StyleSheet.hairlineWidth }]}>
                <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
                <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>
                  {[type && t(type), t('(*) 人', item.people)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  list: { paddingTop: spacing.md, paddingHorizontal: spacing.page },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg },
  rowFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  rowLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  rowMain: { flex: 1, minHeight: 64, justifyContent: 'center', gap: 2, paddingRight: spacing.lg },
});
