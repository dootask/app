import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { LineInput } from '../../ui/LineInput';
import { inputTypography, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { taskAddApi, type TaskTemplate } from './api';

export const TEMPLATE_SHEET_TEXTS = ['任务模板', '搜索模板', '暂无可用模板', '来自(*)', '加载失败'] as const;

/** 输入停下来多久再搜 */
const SEARCH_DELAY = 300;

/**
 * 全部可用的任务模板（同网页 TaskTemplateBrowser）：按名称搜索，滚到底接着加载
 */
export function TemplateSheet({ projectId, selected, colors, onPick, onClose }: {
  projectId: number;
  selected: number;
  colors: Colors;
  onPick: (template: TaskTemplate) => void;
  onClose: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const [list, setList] = useState<TaskTemplate[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const page = useRef(1);
  // 只认最后一次搜索的结果
  const seq = useRef(0);

  useEffect(() => {
    const current = ++seq.current;
    const timer = setTimeout(() => {
      taskAddApi.searchTemplates(projectId, keyword.trim(), 1).then((res) => {
        if (current !== seq.current) return;
        page.current = 1;
        setList(res.list);
        setHasMore(res.hasMore);
        setFailed(false);
      }, () => current === seq.current && setFailed(true));
    }, keyword ? SEARCH_DELAY : 0);
    return () => clearTimeout(timer);
  }, [projectId, keyword]);

  const loadMore = () => {
    if (!hasMore || loadingMore || !list) return;
    const current = seq.current;
    setLoadingMore(true);
    taskAddApi.searchTemplates(projectId, keyword.trim(), page.current + 1).then((res) => {
      if (current !== seq.current) return;
      page.current += 1;
      setList((prev) => [...(prev ?? []), ...res.list.filter((item) => !prev?.some((old) => old.id === item.id))]);
      setHasMore(res.hasMore);
    }, () => {}).finally(() => setLoadingMore(false));
  };

  return (
    <BottomSheet title={t('任务模板')} fill list onClose={onClose}>
      {({ close, bottom }) => (
        <>
          <LineInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder={t('搜索模板')}
            placeholderTextColor={colors.text3}
            selectionColor={colors.primary}
            returnKeyType="search"
            style={[inputTypography.body, styles.search, { backgroundColor: colors.fill, color: colors.text }]}
          />
          {!list && (
            <View style={styles.loading}>
              {failed
                ? <Text style={[typography.subhead, { color: colors.text3 }]}>{t('加载失败')}</Text>
                : <ActivityIndicator color={colors.text3} />}
            </View>
          )}
          {!!list && (
            <FlatList
              data={list}
              keyExtractor={(item) => `${item.id}`}
              keyboardShouldPersistTaps="handled"
              onEndReached={loadMore}
              contentContainerStyle={{ paddingBottom: bottom }}
              ListEmptyComponent={<Text style={[typography.subhead, styles.empty, { color: colors.text3 }]}>{t('暂无可用模板')}</Text>}
              ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={colors.text3} /> : undefined}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    onPick(item);
                    close();
                  }}
                  style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
                >
                  <View style={styles.text}>
                    <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
                    <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{t('来自(*)', item.projectName)}</Text>
                  </View>
                  {item.id === selected && <Icon icon={Check} color={colors.primaryText} size={20} />}
                </Pressable>
              )}
            />
          )}
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  search: { marginHorizontal: spacing.page, marginBottom: spacing.sm, minHeight: 40, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingVertical: spacing.xxl, textAlign: 'center' },
  more: { paddingVertical: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  text: { flex: 1, gap: 2 },
});
