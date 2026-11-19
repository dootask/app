import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ChevronRight, Copy, Sigma, Square, SquareCheck } from 'lucide-react-native';
import { useContext, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { InlinePress } from '../../../ui/InlinePress';
import { TapPressable } from '../../../ui/TapPressable';
import { t } from '../../../ui/i18n';
import { monoFont, radius, spacing, typography } from '../../../ui/tokens';
import { BubbleLongPress } from './bubbleLongPress';
import { fitSize, INLINE_IMAGE_BOX } from './media';
import type { Block, ImageBlock, ListItem, Run } from './types';

/** 富文本 */
export const RICH_TEXTS = ['思考过程', '复制成功', '复制', '数学公式'] as const;

/** 气泡里文字的配色：自己与对方的气泡底色不同 */
export interface BubbleTone {
  text: string;
  /** 次要文字（引用正文、思考过程、列表符号） */
  muted: string;
  /** 引用竖线、复选框 */
  accent: string;
  link: string;
  /** 叠在气泡底色上的二级块 */
  overlay: string;
  separator: string;
  /** 图片上的浮层 */
  scrim: string;
  /** 提醒红点 */
  danger: string;
}

export interface RichHandlers {
  onPressRun?: (run: Run) => void;
  /** 点正文里的图片（有原图的才响应） */
  onPressImage?: (block: ImageBlock) => void;
  /** 勾选待办（只有发送人的消息才给） */
  onToggleCheck?: (index: number, checked: boolean) => void;
  /** 文字可长按选择（阅读页用；气泡里长按是消息菜单） */
  selectable?: boolean;
}

/**
 * 块结构渲染（结构见 docs/chat-rewrite/bridge.md「块结构」）
 * 所有尺寸都由内容与图片比例决定，渲染后不会因图片加载而变化
 */
export function RichBlocks({ blocks, tone, handlers, compact }: {
  blocks: Block[]; tone: BubbleTone; handlers?: RichHandlers;
  /** 块间距收紧（列表项、引用里） */
  compact?: boolean;
}) {
  return (
    <View style={{ gap: compact ? spacing.xs : spacing.sm }}>
      {blocks.map((block, index) => <BlockView key={index} block={block} tone={tone} handlers={handlers} />)}
    </View>
  );
}

function BlockView({ block, tone, handlers }: { block: Block; tone: BubbleTone; handlers?: RichHandlers }) {
  switch (block.t) {
    case 'p':
      return <Runs runs={block.runs} tone={tone} handlers={handlers} style={[typography.body, { color: tone.text }]} />;
    case 'h':
      return (
        <Runs
          runs={block.runs}
          tone={tone}
          handlers={handlers}
          style={[block.level <= 2 ? typography.title2 : { ...typography.body, fontWeight: '600' }, { color: tone.text }]}
        />
      );
    case 'quote':
      return (
        <View style={[styles.quote, { borderLeftColor: tone.accent }]}>
          <RichBlocks blocks={block.blocks} tone={{ ...tone, text: tone.muted }} handlers={handlers} compact />
        </View>
      );
    case 'reasoning':
      return (
        <View style={[styles.quote, { borderLeftColor: tone.separator }]}>
          <Text style={[typography.caption, { color: tone.muted, marginBottom: spacing.xs }]}>{t('思考过程')}</Text>
          <RichBlocks blocks={block.blocks} tone={{ ...tone, text: tone.muted }} handlers={handlers} compact />
        </View>
      );
    case 'list':
      return (
        <View style={{ gap: spacing.xs }}>
          {block.items.map((item, index) => <ListItemView key={index} item={item} tone={tone} handlers={handlers} />)}
        </View>
      );
    case 'code':
      return (
        <View style={[styles.code, { backgroundColor: tone.overlay }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Runs runs={block.runs ?? [{ text: block.text }]} tone={tone} handlers={handlers} style={[styles.codeText, { color: tone.text }]} />
          </ScrollView>
          <TapPressable
            hitSlop={8}
            accessibilityLabel={t('复制')}
            onPress={() => {
              Clipboard.setStringAsync(block.text).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
            }}
            style={[styles.codeCopy, { backgroundColor: tone.overlay }]}
          >
            <Icon icon={Copy} color={tone.muted} size={16} />
          </TapPressable>
        </View>
      );
    case 'math':
      return (
        <TapPressable
          onPress={() => router.push({ pathname: '/dialog-math', params: { mathml: block.mathml, source: block.text } })}
          style={[styles.math, { backgroundColor: tone.overlay }]}
        >
          <Icon icon={Sigma} color={tone.accent} size={20} />
          <View style={styles.mathBody}>
            <Text style={[typography.subhead, { color: tone.text }]}>{t('数学公式')}</Text>
            <Text style={[styles.mathSource, { color: tone.muted }]} numberOfLines={1}>{block.text}</Text>
          </View>
          <Icon icon={ChevronRight} color={tone.muted} size={18} />
        </TapPressable>
      );
    case 'table':
      return <Table rows={block.rows} head={block.head} tone={tone} handlers={handlers} />;
    case 'img': {
      const box = fitSize(block.width, block.height, INLINE_IMAGE_BOX);
      const onPress = block.url ? handlers?.onPressImage : undefined;
      return (
        <TapPressable disabled={!onPress} onPress={onPress && (() => onPress(block))} style={box}>
          <Image
            source={block.src}
            style={[box, styles.image, { backgroundColor: tone.overlay }]}
            contentFit="cover"
            recyclingKey={block.src}
            transition={150}
          />
        </TapPressable>
      );
    }
    case 'hr':
      return <View style={[styles.hr, { backgroundColor: tone.separator }]} />;
  }
}

function ListItemView({ item, tone, handlers }: { item: ListItem; tone: BubbleTone; handlers?: RichHandlers }) {
  let marker: ReactNode;
  switch (item.mark) {
    case 'checked':
    case 'unchecked':
      marker = (
        <TapPressable
          hitSlop={8}
          disabled={!handlers?.onToggleCheck || item.index === undefined}
          onPress={() => handlers?.onToggleCheck?.(item.index!, item.mark !== 'checked')}
        >
          <Icon icon={item.mark === 'checked' ? SquareCheck : Square} color={tone.accent} size={18} />
        </TapPressable>
      );
      break;
    case 'ordered':
      marker = <Text style={[typography.body, { color: tone.muted }]}>{item.num}.</Text>;
      break;
    default:
      marker = <Text style={[typography.body, { color: tone.muted }]}>•</Text>;
  }
  const done = item.mark === 'checked';
  return (
    <View style={[styles.listItem, { paddingLeft: (item.indent ?? 0) * spacing.lg }]}>
      <View style={styles.listMarker}>{marker}</View>
      <View style={styles.listBody}>
        <RichBlocks blocks={item.blocks} tone={done ? { ...tone, text: tone.muted } : tone} handlers={handlers} compact />
      </View>
    </View>
  );
}

/**
 * 表格：按列排（每列一个竖向容器），列宽自然对齐；单元格不换行，表格超宽时横向滚动
 */
function Table({ rows, head, tone, handlers }: { rows: Run[][][]; head: boolean; tone: BubbleTone; handlers?: RichHandlers }) {
  const columns = Math.max(...rows.map((row) => row.length));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={[styles.table, { borderColor: tone.separator }]}>
        {Array.from({ length: columns }, (_, col) => (
          <View key={col} style={col > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: tone.separator }}>
            {rows.map((row, rowIndex) => {
              const isHead = head && rowIndex === 0;
              return (
                <View
                  key={rowIndex}
                  style={[
                    styles.cell,
                    rowIndex > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tone.separator },
                    isHead && { backgroundColor: tone.overlay },
                  ]}
                >
                  <Runs
                    runs={row[col] ?? []}
                    tone={tone}
                    handlers={handlers}
                    numberOfLines={1}
                    style={[typography.subhead, { color: tone.text }, isHead && { fontWeight: '600' }]}
                  />
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Runs({ runs, tone, handlers, style, numberOfLines }: {
  runs: Run[]; tone: BubbleTone; handlers?: RichHandlers; style: (TextStyle | false | undefined)[]; numberOfLines?: number;
}) {
  return (
    <Text style={style} numberOfLines={numberOfLines} selectable={handlers?.selectable}>
      {runs.length === 0 ? ' ' : runs.map((run, index) => <RunText key={index} run={run} tone={tone} handlers={handlers} />)}
    </Text>
  );
}

function RunText({ run, tone, handlers }: { run: Run; tone: BubbleTone; handlers?: RichHandlers }) {
  const linked = !!run.href || !!run.mention || !!run.app || !!run.fill;
  let decoration: TextStyle['textDecorationLine'];
  if (run.u || run.s) decoration = run.u && run.s ? 'underline line-through' : run.u ? 'underline' : 'line-through';
  const style: TextStyle = {
    fontWeight: run.b || run.mention === 'me' ? '600' : undefined,
    fontStyle: run.i ? 'italic' : undefined,
    textDecorationLine: decoration,
    fontFamily: run.code ? monoFont : undefined,
    backgroundColor: run.hl ? findColors[run.hl] : run.code ? tone.overlay : undefined,
    color: run.hl ? '#000000' : linked ? tone.link : undefined,
  };
  const pressable = !!run.href || !!run.app || !!run.fill || (!!run.mention && !!run.id);
  // 可点的文字自己接住了长按，转给气泡弹菜单；按在链接上时菜单多一项复制链接
  const bubbleLongPress = useContext(BubbleLongPress);
  const link = run.href && !run.mention ? run.href : undefined;
  return (
    <InlinePress
      tint={tone.link}
      style={style}
      onPress={pressable && handlers?.onPressRun ? () => handlers.onPressRun?.(run) : undefined}
      onLongPress={pressable && bubbleLongPress ? () => bubbleLongPress({ link }) : undefined}
    >
      {run.text}
    </InlinePress>
  );
}

/** 查找高亮：两种配色下都用黄底黑字 */
const findColors = { match: '#FFE082', current: '#FFB300' };

const styles = StyleSheet.create({
  quote: { borderLeftWidth: 3, paddingLeft: spacing.sm },
  listItem: { flexDirection: 'row' },
  // 高度与正文行高一致，符号与首行对齐
  listMarker: { minWidth: 20, height: typography.body.lineHeight, marginRight: spacing.xs, justifyContent: 'center' },
  listBody: { flexShrink: 1 },
  code: { borderRadius: radius.block / 2, overflow: 'hidden' },
  codeCopy: { position: 'absolute', top: spacing.xs, right: spacing.xs, padding: spacing.xs, borderRadius: radius.block / 2 },
  codeText: { fontFamily: monoFont, fontSize: 14, lineHeight: 20, padding: spacing.sm, paddingRight: spacing.xxl + spacing.sm },
  math: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.block / 2 },
  mathBody: { flexShrink: 1 },
  mathSource: { fontFamily: monoFont, fontSize: 12, lineHeight: 16 },
  image: { borderRadius: radius.block },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: spacing.xs },
  table: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.block / 2, overflow: 'hidden' },
  cell: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, maxWidth: 240 },
});
