import { Pencil } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../../ui/tokens';
import { formatDay, formatTime } from '../parts';
import type { AiSessionItem, DialogAi } from './api';

export const HISTORY_TEXTS = ['历史会话', '当前', '新会话', '暂无历史会话', '加载失败', '重试', '重命名'] as const;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 历史会话：分页列表，点一项切换过去（当前会话标「当前」）；铅笔按钮就地改名，回车保存、失焦放弃
 */
export function AiHistorySheet({ api, colors, onOpened, onClose }: {
  api: DialogAi; colors: Colors; onOpened: () => void; onClose: () => void;
}) {
  const [list, setList] = useState<AiSessionItem[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const loadingRef = useRef(false);

  const load = useCallback((next: number) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(false);
    api.sessionList(next).then((res) => {
      setList((current) => {
        const seen = new Set(current.map((item) => item.id));
        return next === 1 ? res.list : [...current, ...res.list.filter((item) => !seen.has(item.id))];
      });
      setPage(next);
      setHasMore(res.hasMore);
    }, () => setError(true)).finally(() => {
      loadingRef.current = false;
      setLoading(false);
    });
  }, [api]);

  useEffect(() => load(1), [load]);

  const rename = (id: number, title: string) => {
    setEditing(null);
    const value = title.trim();
    const item = list.find((entry) => entry.id === id);
    if (!value || !item || value === item.title) return;
    api.sessionRename(id, value).then((res) => {
      setList((current) => current.map((entry) => (entry.id === id ? { ...entry, title: res.title } : entry)));
    }, failed);
  };

  const empty = () => {
    if (loading) return <ActivityIndicator style={styles.state} color={colors.text3} />;
    if (error) {
      return (
        <Pressable onPress={() => load(page + 1)} style={styles.state}>
          <Text style={[typography.subhead, styles.center, { color: colors.text3 }]}>{t('加载失败')} · <Text style={{ color: colors.link }}>{t('重试')}</Text></Text>
        </Pressable>
      );
    }
    return <Text style={[typography.subhead, styles.center, styles.state, { color: colors.text3 }]}>{t('暂无历史会话')}</Text>;
  };

  return (
    <BottomSheet title={t('历史会话')} onClose={onClose} fill list>
      {({ close, bottom }) => (
        <FlatList
          data={list}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: spacing.lg + bottom }]}
          ListEmptyComponent={empty()}
          ListFooterComponent={list.length > 0 && loading ? <ActivityIndicator style={styles.footer} color={colors.text3} /> : undefined}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (hasMore && !error && page > 0) load(page + 1);
          }}
          renderItem={({ item }) => (
            <SessionRow
              item={item}
              colors={colors}
              editing={editing === item.id}
              opening={opening === item.id}
              onEdit={() => setEditing(item.id)}
              onRename={(title) => rename(item.id, title)}
              onPress={() => {
                if (item.current) {
                  close();
                  return;
                }
                if (opening !== null) return;
                setOpening(item.id);
                api.sessionOpen(item.id).then(() => {
                  onOpened();
                  close();
                }, failed).finally(() => setOpening(null));
              }}
            />
          )}
        />
      )}
    </BottomSheet>
  );
}

function SessionRow({ item, colors, editing, opening, onEdit, onRename, onPress }: {
  item: AiSessionItem; colors: Colors; editing: boolean; opening: boolean;
  onEdit: () => void; onRename: (title: string) => void; onPress: () => void;
}) {
  return (
    <Pressable
      disabled={editing}
      onPress={onPress}
      style={({ pressed: down }) => [styles.row, { backgroundColor: down ? colors.fillPressed : colors.surface2 }]}
    >
      <View style={styles.rowText}>
        {editing
          ? <TitleInput initial={item.title} colors={colors} onDone={onRename} />
          : <Text style={[typography.callout, { color: colors.text }]} numberOfLines={1}>{item.title || t('新会话')}</Text>}
        <Text style={[typography.caption, { color: colors.text3 }]}>
          {formatDay(item.createdAt)} {formatTime(item.createdAt)}
        </Text>
      </View>
      {item.unread > 0 && !item.current && <View style={[styles.unread, { backgroundColor: colors.danger }]} />}
      {opening && <ActivityIndicator size="small" color={colors.text3} />}
      {item.current && (
        <View style={[styles.current, { backgroundColor: colors.primarySoft }]}>
          <Text style={[typography.caption2, { color: colors.primaryText }]}>{t('当前')}</Text>
        </View>
      )}
      {!editing && (
        <Pressable onPress={onEdit} hitSlop={10} accessibilityLabel={t('重命名')} style={({ pressed: down }) => down && styles.pressed}>
          <Icon icon={Pencil} color={colors.text3} size={16} />
        </Pressable>
      )}
    </Pressable>
  );
}

/** 改名输入框：回车保存，失焦放弃（交回原名） */
function TitleInput({ initial, colors, onDone }: { initial: string; colors: Colors; onDone: (title: string) => void }) {
  const [title, setTitle] = useState(initial);
  const submitted = useRef(false);
  return (
    <TextInput
      value={title}
      onChangeText={setTitle}
      autoFocus
      selectTextOnFocus
      maxLength={100}
      returnKeyType="done"
      onSubmitEditing={() => {
        submitted.current = true;
        Keyboard.dismiss();
        onDone(title);
      }}
      onBlur={() => {
        if (!submitted.current) onDone(initial);
      }}
      style={[inputTypography.callout, styles.input, { color: colors.text, borderBottomColor: colors.primary }]}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.page, paddingBottom: spacing.lg, gap: spacing.sm },
  state: { paddingVertical: spacing.xxl * 2 },
  center: { textAlign: 'center' },
  footer: { paddingVertical: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.card, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  rowText: { flex: 1, gap: 2 },
  input: { minHeight: 20, paddingVertical: 0, paddingHorizontal: 0, borderBottomWidth: 1 },
  current: { borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  unread: { width: 8, height: 8, borderRadius: 4 },
  pressed: { opacity: pressed.iconOpacity },
});
