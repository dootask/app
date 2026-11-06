import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Link2, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, SectionList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { measureInWindow } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { PageHeader } from '../../../ui/PageHeader';
import { radius, spacing, typography, useColors, type Colors } from '../../../ui/tokens';
import { useRevealSelected } from '../../../ui/useRevealSelected';
import { openMediaPreview } from '../../media';
import { useBackToWeb } from '../../shared-webview/useBackToWeb';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { ActionMenu, type MenuRequest } from '../ActionMenu';
import { useDownloadProgress } from '../fileActions';
import { fileKind, formatBytes } from '../message/MessageBody';
import { formatDay, formatTime } from '../parts';
import { dialogInfoApi as api, type MediaItem, type MediaType } from './api';
import { locateMsg } from './locateMsg';
import { MSG_FILE_TEXTS, msgFileMenu, openMsgFile } from './msgFile';
import { OPEN_HREF_TEXTS, openHref } from '../openHref';
import { MSG_TYPE_COLORS, MSG_TYPE_ICONS } from '../msgTypeIcons';

const TAB_LABELS: Record<MediaType, string> = { image: '图片', file: '文件', link: '链接', tag: '标注', todo: '事项' };
const TEXTS = [...MSG_FILE_TEXTS, ...OPEN_HREF_TEXTS, '聊天内容', ...Object.values(TAB_LABELS), '(*)年(*)月', '暂无数据', '加载失败'] as const;

const GRID_COLUMNS = 4;
const GRID_GAP = 2;

type Row = MediaItem | { src: string; url: string; at: number }[];

/** 按月分组；图片再按列数切成行 */
function monthSections<T>(items: MediaItem[], toRows: (month: MediaItem[]) => T[]) {
  const months = new Map<string, MediaItem[]>();
  for (const item of items) {
    const d = new Date(item.time);
    const title = t('(*)年(*)月', d.getFullYear(), d.getMonth() + 1);
    months.set(title, [...(months.get(title) ?? []), item]);
  }
  return Array.from(months, ([title, month]) => ({ title, data: toRows(month) }));
}

/**
 * 聊天内容：图片按月成网格，文件、链接、标注、事项按月成列表
 */
export function DialogMediaScreen({ dialogId, types }: { dialogId: number; types: MediaType[] }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const [type, setType] = useState<MediaType>(types[0] ?? 'image');
  const { scrollProps, itemLayout } = useRevealSelected(type, spacing.page);
  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t('聊天内容')} colors={colors} onBack={() => router.back()}>
        {types.length > 1 && (
          <ScrollView {...scrollProps} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsContent}>
            {types.map((item) => {
              const active = item === type;
              return (
                <Pressable
                  key={item}
                  onLayout={itemLayout(item)}
                  onPress={() => setType(item)}
                  style={({ pressed: down }) => [styles.tab, (active || down) && { backgroundColor: colors.primarySoft }]}
                >
                  <Icon icon={MSG_TYPE_ICONS[item]} color={MSG_TYPE_COLORS[item]} size={15} />
                  <Text style={[typography.subhead, active ? { color: colors.primaryText, fontWeight: '600' } : { color: colors.text2 }]}>{t(TAB_LABELS[item])}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </PageHeader>
      <MediaList key={type} dialogId={dialogId} type={type} colors={colors} />
    </View>
  );
}

function MediaList({ dialogId, type, colors }: { dialogId: number; type: MediaType; colors: Colors }) {
  const insets = useSafeAreaInsets();
  const backToWeb = useBackToWeb();
  const { width } = useWindowDimensions();
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [error, setError] = useState(false);
  const [language, setLanguage] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** 更早一页的锚点，0 表示到头 */
  const prev = useRef(0);

  useEffect(() => {
    let stale = false;
    api.media(dialogId, type, 0).then((page) => {
      if (stale) return;
      prev.current = page.prevId;
      setLanguage(page.language);
      setItems(page.list);
    }).catch(() => !stale && setError(true));
    return () => {
      stale = true;
    };
  }, [dialogId, type]);

  const loadMore = useCallback(() => {
    if (!prev.current || loadingMore) return;
    setLoadingMore(true);
    api.media(dialogId, type, prev.current).then((page) => {
      prev.current = page.prevId;
      setItems((old) => [...(old ?? []), ...page.list]);
    }).catch(() => {}).finally(() => setLoadingMore(false));
  }, [dialogId, type, loadingMore]);

  const tile = (width - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  const gallery = useMemo(() => (items ?? []).flatMap((item) => item.images.map((image) => image.url)).reverse(), [items]);
  const sections = useMemo(() => {
    if (!items) return [];
    if (type !== 'image') return monthSections<Row>(items, (month) => month);
    // 同一张图可能被转发多次，地址会重复，按从新到旧的序号区分
    let at = 0;
    return monthSections<Row>(items, (month) => {
      const images = month.flatMap((item) => item.images.map((image) => ({ ...image, at: at++ })));
      return Array.from({ length: Math.ceil(images.length / GRID_COLUMNS) }, (_, row) => images.slice(row * GRID_COLUMNS, (row + 1) * GRID_COLUMNS));
    });
  }, [items, type]);

  if (!items) {
    return error
      ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
      : <ActivityIndicator style={styles.placeholder} color={colors.text3} />;
  }

  const openItem = (item: MediaItem) => {
    if (item.file) {
      openMsgFile({ id: item.id, ...item.file });
    } else if (type === 'link' && item.href) {
      openHref(item.href).then(({ leave }) => leave && backToWeb()).catch(() => showToast({ message: t('打开失败'), type: 'error' }));
    } else {
      locateMsg(dialogId, item.id);
    }
  };

  /** 长按文件：在线预览、分享 */
  const fileMenu = (item: MediaItem, row: ComponentRef<typeof View>) => {
    if (!item.file) return;
    const file = { id: item.id, ...item.file };
    measureInWindow(row).then((anchor) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setMenu({ anchor, align: 'right', inset: spacing.page, groups: [msgFileMenu(file)] });
    }).catch(() => {});
  };

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(row) => (Array.isArray(row) ? `row-${row[0]?.at}` : String(row.id))}
        stickySectionHeadersEnabled={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
        ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无数据')}</Text>}
        ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={colors.text3} /> : undefined}
        renderSectionHeader={({ section }) => <Text style={[typography.footnote, styles.month, { color: colors.text3 }]}>{section.title}</Text>}
        renderItem={({ item: row }) => (Array.isArray(row) ? (
          <View style={styles.gridRow}>
            {row.map((image) => (
              <Pressable
                key={image.at}
                onPress={() => openMediaPreview({ kind: 'pictures', paths: gallery, position: gallery.length - 1 - image.at, language })}
              >
                <Image source={image.src} recyclingKey={image.src} contentFit="cover" style={{ width: tile, height: tile, backgroundColor: colors.fill }} />
              </Pressable>
            ))}
          </View>
        ) : (
          <MediaRow item={row} type={type} colors={colors} onPress={() => openItem(row)} onLongPress={(view) => fileMenu(row, view)} />
        ))}
      />
      {menu && <ActionMenu request={menu} colors={colors} onClose={() => setMenu(null)} />}
    </>
  );
}

function MediaRow({ item, type, colors, onPress, onLongPress }: {
  item: MediaItem; type: MediaType; colors: Colors; onPress: () => void;
  /** 参数为整行的视图（菜单贴着它显示） */
  onLongPress: (row: ComponentRef<typeof View>) => void;
}) {
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const time = `${formatDay(item.time)} ${formatTime(item.time)}`;
  if (item.file) {
    return (
      <Pressable
        ref={rowRef}
        onPress={onPress}
        onLongPress={() => rowRef.current && onLongPress(rowRef.current)}
        style={({ pressed: down }) => [styles.row, { backgroundColor: down ? colors.fillPressed : colors.surface }]}
      >
        <FileMain id={item.id} file={item.file} time={time} colors={colors} />
      </Pressable>
    );
  }
  const detail = type === 'link' && item.href ? item.href : time;
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, { backgroundColor: down ? colors.fillPressed : colors.surface }]}>
      {type === 'link' && (
        <View style={[styles.rowIcon, { backgroundColor: colors.fill }]}>
          <Icon icon={Link2} color={colors.text2} size={20} />
        </View>
      )}
      <View style={[styles.rowMain, { borderBottomColor: colors.separator }]}>
        <Text style={[typography.body, { color: colors.text }]} numberOfLines={2}>{item.text}</Text>
        <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{detail}</Text>
      </View>
    </Pressable>
  );
}

/** 文件：按类型着色的图标；下载中图标变成取消、底色自下而上填充表示进度，副标题换成已下载 / 总大小 */
function FileMain({ id, file, time, colors }: { id: number; file: NonNullable<MediaItem['file']>; time: string; colors: Colors }) {
  const progress = useDownloadProgress(id);
  const [color, icon] = fileKind(file.ext);
  return (
    <>
      <View style={[styles.rowIcon, { backgroundColor: color }]}>
        {progress !== null && <View style={[styles.fill, { height: `${progress * 100}%` }]} />}
        <Icon icon={progress !== null ? X : icon} color="#FFFFFF" size={20} />
      </View>
      <View style={[styles.rowMain, { borderBottomColor: colors.separator }]}>
        <Text style={[typography.body, { color: colors.text }]} numberOfLines={2}>{file.name}</Text>
        <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>
          {progress !== null ? `${formatBytes(file.size * progress)} / ${formatBytes(file.size)}` : `${formatBytes(file.size)} · ${time}`}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  more: { marginVertical: spacing.lg },
  tabsContent: { gap: spacing.xs, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  tab: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill },
  month: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, paddingBottom: spacing.sm },
  gridRow: { flexDirection: 'row', gap: GRID_GAP, marginBottom: GRID_GAP },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.page },
  rowIcon: { width: 40, height: 40, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.35)' },
  rowMain: { flex: 1, gap: 2, paddingRight: spacing.page, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
});
