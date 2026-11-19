import { router } from 'expo-router';
import { Search, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { LineInput } from '../../../ui/LineInput';
import { type Colors, inputTypography, pressed, radius, spacing, typography, useColors } from '../../../ui/tokens';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { formatDay, formatTime } from '../parts';
import { dialogInfoApi as api, type SearchedMsg } from './api';
import { locateMsg } from './locateMsg';

const TEXTS = ['搜索消息', '没有找到相关消息', '加载失败'] as const;

/** 停止输入多久后才搜（与网页一致） */
const DEBOUNCE = 600;
/** 关键词前保留的字数，长消息里也能看到命中处 */
const LEAD = 12;

/**
 * 会话内搜索：边输边搜，高亮关键词，点结果回会话页定位
 * 不要标题栏：顶部只有搜索框和右侧圆形 ×（与全局搜索一致）
 */
export function DialogSearchScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [input, setInput] = useState('');
  const [result, setResult] = useState<{ key: string; list: SearchedMsg[] } | null>(null);
  const [error, setError] = useState(false);
  const key = input.trim();

  useEffect(() => {
    if (!key) return;
    let stale = false;
    const timer = setTimeout(() => {
      api.searchMsgs(dialogId, key).then((list) => {
        if (stale) return;
        setResult({ key, list });
        setError(false);
      }).catch(() => !stale && setError(true));
    }, DEBOUNCE);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [dialogId, key]);

  const current = key && result?.key === key ? result : null;

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.xs, backgroundColor: colors.surface }]}>
        <View style={[styles.searchBox, { backgroundColor: colors.fill }]}>
          <Icon icon={Search} color={colors.text3} size={18} />
          <LineInput
            value={input}
            onChangeText={setInput}
            autoFocus
            returnKeyType="search"
            clearButtonMode="while-editing"
            placeholder={t('搜索消息')}
            placeholderTextColor={colors.text3}
            style={[inputTypography.body, styles.input, { color: colors.text }]}
          />
        </View>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          style={({ pressed: down }) => [styles.close, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}
        >
          <Icon icon={X} color={colors.text2} size={18} />
        </Pressable>
      </View>
      {!key ? null : error ? (
        <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
      ) : !current ? (
        <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <FlatList
          data={current.list}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
          ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('没有找到相关消息')}</Text>}
          renderItem={({ item }) => <ResultRow item={item} search={current.key} colors={colors} onPress={() => locateMsg(dialogId, item.id)} />}
        />
      )}
    </View>
  );
}

function ResultRow({ item, search, colors, onPress }: { item: SearchedMsg; search: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      <UserAvatar uri={item.userimg} name={item.nickname} size={40} />
      <View style={[styles.rowMain, { borderBottomColor: colors.separator }]}>
        <View style={styles.rowHead}>
          <Text style={[typography.footnote, styles.name, { color: colors.text3 }]} numberOfLines={1}>{item.nickname}</Text>
          <Text style={[typography.caption, { color: colors.text3 }]}>{`${formatDay(item.time)} ${formatTime(item.time)}`}</Text>
        </View>
        <Highlighted text={item.text} search={search} colors={colors} />
      </View>
    </Pressable>
  );
}

/** 命中处高亮；服务端可能按分词命中，整串找不到时原样显示 */
function Highlighted({ text, search, colors }: { text: string; search: string; colors: Colors }) {
  const at = text.toLowerCase().indexOf(search.toLowerCase());
  if (at < 0) return <Text style={[typography.body, { color: colors.text }]} numberOfLines={2}>{text}</Text>;
  const start = Math.max(0, at - LEAD);
  return (
    <Text style={[typography.body, { color: colors.text }]} numberOfLines={2}>
      {start > 0 ? '…' : ''}{text.slice(start, at)}
      <Text style={{ color: colors.primaryText, fontWeight: '600' }}>{text.slice(at, at + search.length)}</Text>
      {text.slice(at + search.length)}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, height: 40, borderRadius: radius.pill },
  input: { flex: 1, paddingVertical: 0 },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: spacing.md, paddingLeft: spacing.page, paddingTop: spacing.md },
  rowMain: { flex: 1, gap: 2, paddingRight: spacing.page, paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { flex: 1 },
});
