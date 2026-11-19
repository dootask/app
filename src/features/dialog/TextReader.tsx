import { ChevronDown, ChevronUp, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextLayoutEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { LineInput } from '../../ui/LineInput';
import { type Colors, inputTypography, spacing, typography } from '../../ui/tokens';

export const TEXT_READER_TEXTS = ['选择文本', '搜索', '关闭'] as const;

/** 定位匹配项时，让它离顶部留出的距离 */
const SCROLL_MARGIN = 96;

/** 全部匹配的起始下标（不分大小写） */
function findMatches(text: string, query: string): number[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const found: number[] = [];
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

/**
 * 全屏文本页：可自由选择片段，可查找并逐个定位
 */
export function TextReader({ text, colors, onClose }: { text: string; colors: Colors; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const lines = useRef<TextLayoutEvent['nativeEvent']['lines']>([]);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const matches = useMemo(() => (searching ? findMatches(text, query) : []), [searching, text, query]);
  const target = matches[current];

  useEffect(() => {
    if (target === undefined) return;
    let consumed = 0;
    const line = lines.current.find((item) => {
      consumed += item.text.length;
      return consumed > target;
    });
    if (line) scroller.current?.scrollTo({ y: Math.max(0, line.y - SCROLL_MARGIN), animated: true });
  }, [target]);

  const step = (delta: number) => {
    if (matches.length > 0) setCurrent((value) => (value + delta + matches.length) % matches.length);
  };
  const back = () => {
    if (searching) {
      setSearching(false);
      setQuery('');
      setCurrent(0);
    } else {
      onClose();
    }
  };

  const spans: ReactNode[] = [];
  let cursor = 0;
  matches.forEach((at, index) => {
    spans.push(text.slice(cursor, at));
    cursor = at + query.length;
    spans.push(
      <Text key={at} style={index === current ? { backgroundColor: colors.warning, color: '#000000' } : { backgroundColor: colors.rowHighlight }}>
        {text.slice(at, cursor)}
      </Text>,
    );
  });
  spans.push(text.slice(cursor));

  const bodyStyle = [typography.body, { color: colors.text }];
  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={back}>
      <View style={[styles.page, { backgroundColor: colors.surface, paddingTop: insets.top }]}>
        <View style={[styles.bar, { borderBottomColor: colors.separator }]}>
          <Pressable hitSlop={8} onPress={back} accessibilityLabel={t('关闭')} style={styles.barButton}>
            <Icon icon={X} color={colors.text} size={24} />
          </Pressable>
          {searching ? (
            <>
              <LineInput
                autoFocus
                value={query}
                placeholder={t('搜索')}
                placeholderTextColor={colors.text3}
                returnKeyType="search"
                onChangeText={(value) => {
                  setQuery(value);
                  setCurrent(0);
                }}
                onSubmitEditing={() => step(1)}
                submitBehavior="submit"
                style={[inputTypography.body, styles.searchInput, { color: colors.text }]}
              />
              {!!query && (
                <Text style={[typography.footnote, { color: colors.text3 }]}>
                  {matches.length > 0 ? current + 1 : 0}/{matches.length}
                </Text>
              )}
              <Pressable hitSlop={8} disabled={matches.length === 0} onPress={() => step(-1)} style={styles.barButton}>
                <Icon icon={ChevronUp} color={matches.length > 0 ? colors.text : colors.text4} size={24} />
              </Pressable>
              <Pressable hitSlop={8} disabled={matches.length === 0} onPress={() => step(1)} style={styles.barButton}>
                <Icon icon={ChevronDown} color={matches.length > 0 ? colors.text : colors.text4} size={24} />
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{t('选择文本')}</Text>
              <Pressable hitSlop={8} onPress={() => setSearching(true)} accessibilityLabel={t('搜索')} style={styles.barButton}>
                <Icon icon={Search} color={colors.text} size={22} />
              </Pressable>
            </>
          )}
        </View>
        <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          {/* 只用来量每行位置：iOS 的 TextInput 拿不到行信息 */}
          <View style={styles.measure} pointerEvents="none">
            <Text style={bodyStyle} onTextLayout={(event) => { lines.current = event.nativeEvent.lines; }}>{text}</Text>
          </View>
          {/* iOS 的 Text 不能选片段，只有不可编辑的 TextInput 能；Android 相反 */}
          {Platform.OS === 'ios'
            ? <TextInput multiline editable={false} scrollEnabled={false} style={[bodyStyle, styles.iosBody]}>{spans}</TextInput>
            : <Text selectable style={bodyStyle}>{spans}</Text>}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  barButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center' },
  searchInput: { flex: 1, paddingVertical: 0 },
  content: { paddingHorizontal: spacing.page, paddingTop: spacing.lg },
  measure: { position: 'absolute', top: spacing.lg, left: spacing.page, right: spacing.page, opacity: 0 },
  iosBody: { padding: 0, paddingTop: 0 },
});
