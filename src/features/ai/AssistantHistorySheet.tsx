import { Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../ui/ActionSheet';
import { BottomSheet } from '../../ui/BottomSheet';
import { confirmDialog } from '../../ui/Dialog';
import { t } from '../../ui/i18n';
import { type Colors, radius, spacing, typography } from '../../ui/tokens';
import type { AssistantApi, AssistantHistoryItem } from './assistantApi';

export const ASSISTANT_HISTORY_TEXTS = [
  '历史会话', '当前', '暂无历史会话', '加载失败', '重试', '删除', '确认删除', '清空历史记录', '确定要清空所有历史会话吗？和 AI 助手私聊里的这些消息也会一起删除。', '操作失败',
] as const;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * AI 助手的历史会话（和 AI 助手私聊里最近 50 个分段，同网页）：有未读的标红点；点一项切换过去，长按删除（连私聊里的消息）；列表底部「清空历史记录」（二次确认）
 */
export function AssistantHistorySheet({ api, colors, onClose }: { api: AssistantApi; colors: Colors; onClose: () => void }) {
  const [list, setList] = useState<AssistantHistoryItem[] | null>(null);
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);

  const fetchList = useCallback(() => api.history().then(setList, () => setError(true)), [api]);

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  const retry = () => {
    setError(false);
    void fetchList();
  };

  const remove = (item: AssistantHistoryItem) => {
    showActionSheet({
      title: item.title,
      groups: [[{
        key: 'delete',
        label: t('删除'),
        icon: Trash2,
        danger: true,
        onPress: () => {
          api.remove(item.id).then(() => {
            setList((current) => current?.filter((entry) => entry.id !== item.id) ?? null);
          }, failed);
        },
      }]],
    });
  };

  const clear = (close: () => void) => {
    confirmDialog({ title: t('清空历史记录'), message: t('确定要清空所有历史会话吗？和 AI 助手私聊里的这些消息也会一起删除。'), okText: t('确认删除'), okStyle: 'destructive' }).then(() => {
      api.clear().then(close, failed);
    }, () => {});
  };

  const empty = () => {
    if (error) {
      return (
        <Pressable onPress={retry} style={styles.state}>
          <Text style={[typography.subhead, styles.center, { color: colors.text3 }]}>{t('加载失败')} · <Text style={{ color: colors.link }}>{t('重试')}</Text></Text>
        </Pressable>
      );
    }
    if (!list) return <ActivityIndicator style={styles.state} color={colors.text3} />;
    return <Text style={[typography.subhead, styles.center, styles.state, { color: colors.text3 }]}>{t('暂无历史会话')}</Text>;
  };

  return (
    <BottomSheet title={t('历史会话')} onClose={onClose} fill list>
      {({ close, bottom }) => (
        <FlatList
          data={list ?? []}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={[styles.content, { paddingBottom: spacing.lg + bottom }]}
          ListEmptyComponent={empty()}
          ListFooterComponent={list && list.length > 0 ? (
            <Pressable onPress={() => clear(close)} style={({ pressed: down }) => [styles.clear, down && { backgroundColor: colors.fillPressed }]}>
              <Text style={[typography.callout, { color: colors.danger }]}>{t('清空历史记录')}</Text>
            </Pressable>
          ) : undefined}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                if (item.current) {
                  close();
                  return;
                }
                if (opening !== null) return;
                setOpening(item.id);
                api.load(item.id).then(close, failed).finally(() => setOpening(null));
              }}
              onLongPress={() => remove(item)}
              style={({ pressed: down }) => [styles.row, { backgroundColor: down ? colors.fillPressed : colors.surface2 }]}
            >
              <View style={styles.rowText}>
                <Text style={[typography.callout, { color: colors.text }]} numberOfLines={1}>{item.title}</Text>
                <Text style={[typography.caption, { color: colors.text3 }]}>{item.time}</Text>
              </View>
              {item.unread > 0 && !item.current && <View style={[styles.unread, { backgroundColor: colors.danger }]} />}
              {opening === item.id && <ActivityIndicator size="small" color={colors.text3} />}
              {item.current && (
                <View style={[styles.current, { backgroundColor: colors.primarySoft }]}>
                  <Text style={[typography.caption2, { color: colors.primaryText }]}>{t('当前')}</Text>
                </View>
              )}
            </Pressable>
          )}
        />
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.page, gap: spacing.sm },
  state: { paddingVertical: spacing.xxl * 2 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.card, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  rowText: { flex: 1, gap: 2 },
  unread: { width: 8, height: 8, borderRadius: 4 },
  current: { borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  clear: { alignItems: 'center', borderRadius: radius.card, paddingVertical: spacing.md, marginTop: spacing.sm },
});
