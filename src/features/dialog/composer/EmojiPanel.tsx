import { Image } from 'expo-image';
import {
  Car, Delete, Flag, Lightbulb, PawPrint, Search, Shapes, Smile, Trophy, UtensilsCrossed, type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { LineInput } from '../../../ui/LineInput';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../../ui/tokens';
import { loadEmojis, loadEmoticons, matchEmoticons, quickKeyword, searchStickers, type Emoticon, type EmojiCategory, type EmoticonPack } from './emojiData';

export const EMOJI_TEXTS = ['搜索表情', '没有搜索到任何表情', '加载失败', '删除'] as const;

const EMOJI_COLUMNS = 8;
const EMOJI_ROW = 44;
const STICKER_COLUMNS = 4;
const SEARCH_DELAY = 400;
const QUICK_SIZE = 72;
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  p: Smile, n: PawPrint, d: UtensilsCrossed, s: Shapes, a: Trophy, t: Car, o: Lightbulb, f: Flag,
};

/** 加号面板同高的表情面板：底部切换 emoji 与各表情包，emoji 插入输入框，表情包点按直接发送 */
export function EmojiPanel({ colors, onInsert, onDelete, onSend, onSearch }: {
  colors: Colors;
  onInsert: (emoji: string) => void;
  onDelete: () => void;
  onSend: (item: Emoticon) => void;
  onSearch: () => void;
}) {
  const [categories, setCategories] = useState<EmojiCategory[] | null>(null);
  const [packs, setPacks] = useState<EmoticonPack[]>([]);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState('p');
  /** 选中的表情包；null 为 emoji */
  const [pack, setPack] = useState<EmoticonPack | null>(null);

  useEffect(() => {
    loadEmojis().then(setCategories).catch(() => setFailed(true));
    loadEmoticons().then(setPacks).catch(() => {});
  }, []);

  const emojis = categories?.find((item) => item.type === category)?.emojis ?? [];
  return (
    <View style={[styles.panel, { backgroundColor: colors.surface }]}>
      {pack ? (
        <StickerGrid key={pack.name} items={pack.items} colors={colors} onPick={onSend} />
      ) : !categories ? (
        failed
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <>
          <View style={styles.categories}>
            {categories.map(({ type }) => (
              <Pressable key={type} hitSlop={4} onPress={() => setCategory(type)} style={[styles.category, type === category && { backgroundColor: colors.fill }]}>
                <Icon icon={CATEGORY_ICONS[type]} color={type === category ? colors.text : colors.text3} size={18} />
              </Pressable>
            ))}
          </View>
          <FlatList
            key={category}
            data={emojis}
            numColumns={EMOJI_COLUMNS}
            keyExtractor={(emoji, index) => `${index}${emoji}`}
            initialNumToRender={EMOJI_COLUMNS * 6}
            getItemLayout={(_, index) => ({ length: EMOJI_ROW, offset: EMOJI_ROW * Math.floor(index / EMOJI_COLUMNS), index })}
            contentContainerStyle={styles.emojiList}
            renderItem={({ item }) => (
              <Pressable style={styles.emojiCell} onPress={() => onInsert(item)}>
                {({ pressed: down }) => <Text allowFontScaling={false} style={[styles.emoji, { opacity: down ? pressed.iconOpacity : 1 }]}>{item}</Text>}
              </Pressable>
            )}
          />
          <Pressable
            accessibilityLabel={t('删除')}
            onPress={onDelete}
            style={({ pressed: down }) => [styles.delete, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
          >
            <Icon icon={Delete} color={colors.text2} size={22} />
          </Pressable>
        </>
      )}

      <View style={[styles.tabs, { borderTopColor: colors.separator }]}>
        <Pressable accessibilityLabel={t('搜索表情')} onPress={onSearch} style={styles.tab}>
          <Icon icon={Search} color={colors.text2} size={22} />
        </Pressable>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => setPack(null)} style={[styles.tab, !pack && { backgroundColor: colors.fill }]}>
            <Icon icon={Smile} color={colors.text2} size={22} />
          </Pressable>
          {packs.map((item) => (
            <Pressable
              key={item.name}
              accessibilityLabel={item.name}
              onPress={() => setPack(item)}
              style={[styles.tab, pack?.name === item.name && { backgroundColor: colors.fill }]}
            >
              <Image source={item.icon} style={styles.tabIcon} contentFit="contain" />
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

/** bottom：放在列表弹窗里时底部要留出的空白（见 BottomSheet list） */
function StickerGrid({ items, colors, bottom = 0, onPick }: { items: Emoticon[]; colors: Colors; bottom?: number; onPick: (item: Emoticon) => void }) {
  const { width } = useWindowDimensions();
  const size = (width - spacing.sm * 2) / STICKER_COLUMNS;
  return (
    <FlatList
      data={items}
      numColumns={STICKER_COLUMNS}
      keyExtractor={(item, index) => `${index}${item.src}`}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.stickers, { paddingBottom: spacing.sm + bottom }]}
      renderItem={({ item }) => (
        <Pressable
          accessibilityLabel={item.name}
          onPress={() => onPick(item)}
          style={({ pressed: down }) => [{ width: size, height: size, padding: spacing.xs }, down && { backgroundColor: colors.fillPressed, borderRadius: radius.block }]}
        >
          <Image source={item.src} recyclingKey={item.src} style={styles.fill} contentFit="contain" />
        </Pressable>
      )}
    />
  );
}

/** 搜索在线贴纸：要打字，键盘会收起表情面板，所以弹窗不放在面板里 */
export function StickerSearchSheet({ colors, onPick, onClose }: { colors: Colors; onPick: (item: Emoticon) => void; onClose: () => void }) {
  const [key, setKey] = useState('');
  const [result, setResult] = useState<{ key: string; items: Emoticon[] } | null>(null);
  const keyword = key.trim();

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      searchStickers(keyword)
        .then((items) => !stale && setResult({ key: keyword, items }))
        .catch(() => !stale && setResult({ key: keyword, items: [] }));
    }, SEARCH_DELAY);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [keyword]);

  return (
    <BottomSheet title={t('搜索表情')} onClose={onClose} fill list>
      {({ close, bottom }) => (
        <View style={styles.fill}>
          <LineInput
            value={key}
            onChangeText={setKey}
            autoFocus
            returnKeyType="search"
            placeholder={t('搜索表情')}
            placeholderTextColor={colors.text3}
            style={[inputTypography.body, styles.searchInput, { backgroundColor: colors.fill, color: colors.text }]}
          />
          {result?.key !== keyword
            ? <ActivityIndicator style={styles.placeholder} color={colors.text3} />
            : result.items.length === 0
              ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('没有搜索到任何表情')}</Text>
              : <StickerGrid items={result.items} colors={colors} bottom={bottom} onPick={(item) => { onPick(item); close(); }} />}
        </View>
      )}
    </BottomSheet>
  );
}

/** 输入的文字恰好是表情名时的候选 */
export function useQuickEmoticons(text: string): Emoticon[] {
  const [packs, setPacks] = useState<EmoticonPack[] | null>(null);
  const keyword = quickKeyword(text);
  const wanted = !!keyword;
  useEffect(() => {
    if (wanted) loadEmoticons().then(setPacks).catch(() => {});
  }, [wanted]);
  return useMemo(() => (packs && keyword ? matchEmoticons(packs, keyword) : []), [packs, keyword]);
}

/** 快捷表情：贴在输入栏上方的横向一行，点按直接发送；onDrag 在拖动开始、结束时调用，fadeOut 为撤掉时淡出的时长（毫秒） */
export function QuickEmoticons({ items, colors, onPick, onDrag, fadeOut = 120 }: {
  items: Emoticon[]; colors: Colors; onPick: (item: Emoticon) => void; onDrag: () => void; fadeOut?: number;
}) {
  return (
    <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(fadeOut)} style={[styles.quick, { backgroundColor: colors.surface }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.quickRow}
        onScrollBeginDrag={onDrag}
        onMomentumScrollEnd={onDrag}
        onScrollEndDrag={onDrag}
      >
        {items.map((item, index) => (
          <Pressable key={`${index}${item.src}`} accessibilityLabel={item.name} onPress={() => onPick(item)} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
            <Image source={item.src} style={styles.quickImage} contentFit="contain" />
          </Pressable>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1 },
  fill: { flex: 1 },
  placeholder: { flex: 1, marginTop: spacing.xxl, textAlign: 'center' },
  categories: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  category: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  emojiList: { paddingHorizontal: spacing.sm, paddingBottom: EMOJI_ROW + spacing.md },
  emojiCell: { flex: 1 / EMOJI_COLUMNS, height: EMOJI_ROW, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 28, lineHeight: 36 },
  delete: { position: 'absolute', right: spacing.md, bottom: 44 + spacing.sm, width: 48, height: 40, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', height: 44, borderTopWidth: StyleSheet.hairlineWidth },
  tab: { width: 48, height: 44, alignItems: 'center', justifyContent: 'center' },
  tabIcon: { width: 26, height: 26 },
  stickers: { padding: spacing.sm },
  searchInput: { marginHorizontal: spacing.page, marginBottom: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 40 },
  quick: {
    borderRadius: radius.card, marginHorizontal: spacing.sm, marginBottom: spacing.xs,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  quickRow: { padding: spacing.xs, gap: spacing.xs },
  quickImage: { width: QUICK_SIZE, height: QUICK_SIZE },
});
