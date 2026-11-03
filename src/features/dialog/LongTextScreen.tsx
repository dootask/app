import { router } from 'expo-router';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { inputTypography, radius, spacing, typography, useColors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { shellRequest } from '../shared-webview/shellRpc';
import { findInBlocks } from './message/findInBlocks';
import { galleryOf } from './message/gallery';
import { bubbleTones } from './message/MessageRow';
import { RICH_TEXTS, RichBlocks, type RichHandlers } from './message/RichText';
import type { Block, WebMsg } from './message/types';
import { useRunPress } from './message/useRunPress';

const TEXTS = [...RICH_TEXTS, '消息详情', '搜索', '未找到内容', '加载失败', '操作失败'] as const;

/**
 * 长文全屏阅读：气泡里只有开头，这里取全文显示，文字可选择，可在页内查找
 */
export function LongTextScreen({ id }: { id: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [doc, setDoc] = useState<{ blocks: Block[]; language: string } | null>(null);
  const [error, setError] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<number[]>([]);

  useEffect(() => {
    shellRequest<{ blocks: Block[]; language: string }>('msg.longDetail', { id }).then(({ blocks, language }) => {
      // 列表拆成一项一块，查找定位才能落到具体的项上
      setDoc({ language, blocks: blocks.flatMap((block): Block[] => (block.t === 'list' ? block.items.map((item) => ({ t: 'list', items: [item] })) : [block])) });
    }).catch(() => setError(true));
  }, [id]);

  const { blocks, matches } = useMemo(() => findInBlocks(doc?.blocks ?? [], finding ? query.trim() : '', current), [doc, finding, query, current]);
  const target = matches[current];

  useEffect(() => {
    if (target !== undefined) scroller.current?.scrollTo({ y: Math.max(0, (offsets.current[target] ?? 0) - spacing.xxl), animated: true });
  }, [target, current]);

  const step = (delta: number) => {
    if (matches.length > 0) setCurrent((current + delta + matches.length) % matches.length);
  };
  const onPressRun = useRunPress();
  const handlers = useMemo<RichHandlers>(() => ({
    selectable: true,
    onPressRun,
    onPressImage: (block) => {
      if (!block.url || !doc) return;
      const paths = galleryOf([{ body: { kind: 'rich', blocks: doc.blocks } }] as unknown as WebMsg[]);
      openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(block.url)), language: doc.language });
    },
  }), [doc, onPressRun]);
  const tone = useMemo(() => ({ ...bubbleTones(colors).peer, overlay: colors.fill }), [colors]);
  const searched = finding && query.trim().length > 0;

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader
        title={t('消息详情')}
        colors={colors}
        onBack={() => router.back()}
        right={doc && !finding ? (
          <Pressable hitSlop={8} accessibilityLabel={t('搜索')} onPress={() => setFinding(true)} style={styles.headerAction}>
            <Icon icon={Search} color={colors.text} size={22} />
          </Pressable>
        ) : undefined}
      />
      {finding && (
        <View style={[styles.findBar, { borderBottomColor: colors.separator }]}>
          <TextInput
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              setCurrent(0);
            }}
            autoFocus
            placeholder={t('搜索')}
            placeholderTextColor={colors.text3}
            returnKeyType="search"
            submitBehavior="submit"
            onSubmitEditing={() => step(1)}
            style={[inputTypography.body, styles.findInput, { backgroundColor: colors.fill, color: colors.text }]}
          />
          {searched && (
            <Text style={[typography.footnote, { color: colors.text3 }]}>
              {matches.length > 0 ? `${current + 1}/${matches.length}` : t('未找到内容')}
            </Text>
          )}
          <Pressable hitSlop={6} disabled={matches.length === 0} onPress={() => step(-1)}>
            <Icon icon={ChevronUp} color={matches.length > 0 ? colors.text : colors.text4} size={22} />
          </Pressable>
          <Pressable hitSlop={6} disabled={matches.length === 0} onPress={() => step(1)}>
            <Icon icon={ChevronDown} color={matches.length > 0 ? colors.text : colors.text4} size={22} />
          </Pressable>
          <Pressable
            hitSlop={6}
            onPress={() => {
              setFinding(false);
              setQuery('');
              setCurrent(0);
            }}
          >
            <Icon icon={X} color={colors.text} size={22} />
          </Pressable>
        </View>
      )}
      {!doc ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}>
          {blocks.map((block, index) => (
            <View
              key={index}
              onLayout={(event) => {
                offsets.current[index] = event.nativeEvent.layout.y;
              }}
            >
              <RichBlocks blocks={[block]} tone={tone} handlers={handlers} />
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  headerAction: { paddingHorizontal: spacing.md },
  findBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.page, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  findInput: { flex: 1, minHeight: 36, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  body: { padding: spacing.page, gap: spacing.sm },
});
