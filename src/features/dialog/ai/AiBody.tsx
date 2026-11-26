import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import {
  Brain, Check, ChevronDown, ChevronRight, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleStop, CircleX, Folder,
  ShieldAlert, Square, SquareCheck, Wrench,
} from 'lucide-react-native';
import { memo, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { MatrixLoader } from '../../../ui/MatrixLoader';
import { t } from '../../../ui/i18n';
import { useKeepTop } from '../../../../packages/chat-ui/src';
import { type Colors, inputTypography, monoFont, pressed, radius, spacing, typography } from '../../../ui/tokens';
import { flowColor } from '../../task/api';
import { descriptionTone } from '../../task/TaskDescription';
import { RichBlocks, type BubbleTone, type RichHandlers } from '../message/RichText';
import type { AiBlock, AiBody, AiCard, AiConfirm, AiRow, AiTaskRow, WebUser } from '../message/types';
import { ACTION_CARD_TEXTS, ActionCard, isActionCard } from './ActionCards';

/** 进行中轮换的状态提示 */
const TIPS = ['执行中...', '正在分析...', '深入思考中...', '梳理思路中...', '正在整理...', '正在查阅资料...', '组织语言中...', '推敲细节中...', '反复斟酌中...', '正在核对信息...'];

export const AI_TEXTS = [
  ...TIPS, '正在执行中', '执行工具 (*) 次', '执行工具 (*) 次，其中 (*) 次失败', '已处理', '思考中', '已思考', '参数', '结果', '高风险',
  '已确认执行', '已取消', '确认已过期', '需要你确认', '取消', '确认执行', '等待发起人确认', '执行计划', '等待确认', '正在处理...', '已停止', '停止',
  '无法查看', '项目', '已创建(*)个任务', '全部创建 ((*))', ...ACTION_CARD_TEXTS,
  'AI 回答，仅供参考', '来自「(*)」', '已关闭「(*)」', '不再提醒这类', '撤销', '操作失败',
] as const;

/** 卡片操作的结果：msg 为成功提示，confirm 为改时间前要确认（确认后带 confirmed 再做一次） */
export interface CardRunResult {
  msg?: string;
  confirm?: { title: string; content: string };
}

/** AI 回复里的操作，由会话页实现（含确认与提示） */
export interface AiActions {
  stop: (msgId: number) => void;
  resume: (msgId: number, confirmId: string, approved: boolean) => Promise<unknown>;
  dismissCard: (msgId: number, cardId: string) => Promise<unknown>;
  /** resolve 各行失败原因 */
  batchCreate: (msgId: number, cardId: string, rows: { index: number; name: string }[]) => Promise<Record<number, string>>;
  /** 带操作的卡片（汇报草稿、定时事项、跟进、风险、已记住）上的操作；失败 reject 原因，由卡片提示 */
  cardRun: (msgId: number, cardId: string, action: string, params?: Record<string, unknown>) => Promise<CardRunResult>;
  /** 关掉 / 重新打开这类主动消息；失败 reject 原因（只有会话页有主动消息） */
  toggleProactive?: (key: string, enabled: boolean) => Promise<unknown>;
  openTask: (taskId: number) => void;
  /** 点任务的状态圈：在它旁边弹出状态菜单 */
  taskStatus: (taskId: number) => void;
}

interface Ctx {
  msgId: number;
  mine: boolean;
  tone: BubbleTone;
  colors: Colors;
  users: Record<number, WebUser>;
  handlers?: RichHandlers;
  actions?: AiActions;
  /** 展开 / 收起前调用 expectResize，展开状态变化的那次提交里调用 settleResize：高度变化保持顶部不动 */
  expectResize: () => void;
  settleResize: () => void;
}

/** 卡片里可点的块（任务行、勾选）至少这么宽，避免气泡被短文字挤窄 */
const CARD_MIN_WIDTH = 240;
/** 状态行点阵的边长（同 footnote 字号） */
const STATUS_LOADER_SIZE = 13;

/**
 * AI 回复：执行过程、确认、计划、卡片、正文按发生顺序排列，进行中时末尾是状态行
 */
/** 带执行过程、确认、计划或卡片（不只是正文）：气泡占满可用宽度，同网页 */
export function isWideAi(body: AiBody) {
  return body.blocks.some((block) => block.t !== 'text');
}

export const AiBodyView = memo(function AiBodyView({ msgId, body, tone, colors, users, handlers, actions }: {
  msgId: number; body: AiBody; tone: BubbleTone; colors: Colors; users: Record<number, WebUser>; handlers?: RichHandlers; actions?: AiActions;
}) {
  const { ref: bodyRef, expect, settle } = useKeepTop();
  const ctx: Ctx = { msgId, mine: body.mine, tone, colors, users, handlers, actions, expectResize: expect, settleResize: settle };
  const active = body.status === 'running' || body.status === 'waiting_confirm';
  return (
    <View ref={bodyRef} style={styles.body}>
      {body.blocks.map((block) => <BlockView key={block.key} block={block} ctx={ctx} />)}
      {active && <StatusLine status={body.status} showTips={body.blocks.length > 0} ctx={ctx} />}
      {body.status === 'error' && !!body.error && <Text style={[typography.footnote, { color: colors.danger }]}>{body.error}</Text>}
      {body.status === 'cancelled' && <Text style={[typography.footnote, { color: tone.muted }]}>{t('已停止')}</Text>}
      {!!body.proactive && <ProactiveFooter proactive={body.proactive} tone={tone} colors={colors} actions={actions} />}
      {!!body.quota && <Text style={[typography.caption, { color: tone.muted }]}>{body.quota}</Text>}
    </View>
  );
});

/**
 * 主动消息底部：来自哪一项；个人的可「不再提醒这类」，关掉后可撤销（只记在这条消息上，之后在 AI 应用「主动消息」里改）
 * 项目群里项目职责发的只显示来源（在项目设置里改），有问必答前面加「AI 回答，仅供参考」
 */
function ProactiveFooter({ proactive, tone, colors, actions }: {
  proactive: NonNullable<AiBody['proactive']>; tone: BubbleTone; colors: Colors; actions?: AiActions;
}) {
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = actions?.toggleProactive;
  const press = () => {
    if (!toggle || busy) return;
    setBusy(true);
    toggle(proactive.key, off)
      .then(() => setOff(!off))
      .catch((error: unknown) => showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' }))
      .finally(() => setBusy(false));
  };
  const source = off ? t('已关闭「(*)」', proactive.source) : t('来自「(*)」', proactive.source);
  return (
    <View style={styles.proactive}>
      <Text style={[typography.caption, styles.flex, { color: tone.muted }]}>
        {proactive.project && proactive.answer ? `${t('AI 回答，仅供参考')} · ` : ''}
        {source}
      </Text>
      {!proactive.project && !!toggle && (
        <Pressable hitSlop={8} disabled={busy} onPress={press} style={({ pressed: down }) => [down && styles.pressed, busy && styles.disabled]}>
          <Text style={[typography.caption, { color: colors.link }]}>{off ? t('撤销') : t('不再提醒这类')}</Text>
        </Pressable>
      )}
    </View>
  );
}

export type AiProcessBlock = Extract<AiBlock, { t: 'process' }>;

const noop = () => {};

/** 只显示执行过程组（原生 AI 生成弹窗里，正文由调用方显示；不在气泡里，用页面配色） */
export function AiProcessView({ blocks, colors }: { blocks: AiProcessBlock[]; colors: Colors }) {
  const ctx: Ctx = { msgId: 0, mine: true, tone: descriptionTone(colors), colors, users: {}, expectResize: noop, settleResize: noop };
  return blocks.map((block) => <ProcessGroup key={block.key} block={block} ctx={ctx} />);
}

function BlockView({ block, ctx }: { block: AiBlock; ctx: Ctx }) {
  switch (block.t) {
    case 'process':
      return <ProcessGroup block={block} ctx={ctx} />;
    case 'confirm':
      return <ConfirmBlock row={block.row} risk={block.risk} confirm={block.confirm} ctx={ctx} />;
    case 'plan':
      return <PlanBlock block={block} ctx={ctx} />;
    case 'text':
      return <RichBlocks blocks={block.blocks} tone={ctx.tone} handlers={ctx.handlers} />;
    case 'card':
      return <CardView card={block} ctx={ctx} />;
  }
}

/** 进行中的状态行：等待确认 / 轮换提示；发起人可停止 */
function StatusLine({ status, showTips, ctx }: { status: AiBody['status']; showTips: boolean; ctx: Ctx }) {
  const { tone, mine, actions, msgId } = ctx;
  const [tip, setTip] = useState(0);
  useEffect(() => {
    if (status === 'waiting_confirm') return undefined;
    const timer = setInterval(() => setTip((value) => (value + 1) % TIPS.length), 5000);
    return () => clearInterval(timer);
  }, [status]);
  let text = t(TIPS[tip]);
  if (status === 'waiting_confirm') text = t('等待确认');
  else if (!showTips) text = t('正在处理...');
  return (
    <View style={styles.status}>
      {/* 同网页：点阵加文字，不用转圈（与工具行的转圈区分） */}
      <View style={[styles.flex, styles.statusText]}>
        <MatrixLoader size={STATUS_LOADER_SIZE} color={tone.muted} />
        <Animated.Text key={text} entering={FadeIn.duration(200)} style={[typography.footnote, { color: tone.muted }]} numberOfLines={1}>{text}</Animated.Text>
      </View>
      {mine && actions && (
        <Pressable
          onPress={() => actions.stop(msgId)}
          hitSlop={8}
          style={({ pressed: down }) => [styles.stop, { backgroundColor: tone.overlay }, down && styles.pressed]}
        >
          <Icon icon={CircleStop} color={tone.text} size={14} />
          <Text style={[typography.caption, { color: tone.text }]}>{t('停止')}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** 进行中每秒走一次的耗时；没有开始时间时从第一次看到算起 */
function useElapsed(live: boolean, startedAt: number): number {
  const [seen] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return now - (startedAt || seen);
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** 执行过程组：进行中展开，结束后收起；可手动展开 / 收起 */
function ProcessGroup({ block, ctx }: { block: AiProcessBlock; ctx: Ctx }) {
  const { tone, colors } = ctx;
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? block.live;
  const { settleResize } = ctx;
  useLayoutEffect(() => settleResize(), [settleResize, open]);
  const elapsed = useElapsed(block.live, block.startedAt);
  let title: string;
  if (block.live) title = elapsed < 1000 ? t('正在执行中') : `${t('正在执行中')} · ${formatElapsed(elapsed)}`;
  else if (block.toolCount > 0 && (block.items.length > 1 || block.failedCount > 0)) {
    title = block.failedCount > 0 ? t('执行工具 (*) 次，其中 (*) 次失败', block.toolCount, block.failedCount) : t('执行工具 (*) 次', block.toolCount);
  } else if (block.items.length === 1) title = rowTitle(block.items[0]);
  else title = t('已处理');
  const failed = !block.live && block.failedCount > 0;
  return (
    <View style={[styles.group, { backgroundColor: tone.overlay }]}>
      <Pressable
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          ctx.expectResize();
          setManual(!open);
        }}
        style={({ pressed: down }) => [styles.groupHead, down && styles.pressed]}
      >
        {block.live
          ? <ActivityIndicator size="small" color={tone.muted} style={styles.statusSpinner} />
          : <Icon icon={failed ? CircleAlert : CircleCheck} color={failed ? colors.warning : tone.muted} size={16} />}
        <Text style={[typography.footnote, styles.flex, { color: tone.muted }]} numberOfLines={1}>{title}</Text>
        <Icon icon={open ? ChevronDown : ChevronRight} color={tone.muted} size={16} />
      </Pressable>
      {open && <ProcessRows items={block.items} live={block.live} ctx={ctx} />}
    </View>
  );
}

/** 停在底部的判定余量 */
const AT_END_SLOP = 8;

/**
 * 执行过程的各行：超过最大高度时框内滚动（与网页一致）。
 * 打开时停在最新一行；进行中新增行时，停在底部就跟着到底，往上翻着看时不打扰
 */
function ProcessRows({ items, live, ctx }: { items: AiRow[]; live: boolean; ctx: Ctx }) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const atEnd = useRef(true);
  const shown = useRef(false);
  return (
    <ScrollView
      ref={scrollRef}
      style={styles.groupScroll}
      contentContainerStyle={styles.groupRows}
      nestedScrollEnabled
      scrollEventThrottle={32}
      onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
        atEnd.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - AT_END_SLOP;
      }}
      onContentSizeChange={() => {
        if (!shown.current || (live && atEnd.current)) scrollRef.current?.scrollToEnd({ animated: false });
        shown.current = true;
      }}
    >
      {items.map((row) => <ProcessRow key={row.key} row={row} ctx={ctx} />)}
    </ScrollView>
  );
}

function rowTitle(row: AiRow): string {
  if (row.kind === 'reasoning') return t(row.state === 'running' ? '思考中' : '已思考');
  return row.name;
}

const ROW_ICONS: Record<AiRow['state'], LucideIcon> = {
  running: CircleDashed, done: CircleCheck, error: CircleX, confirming: CircleDot, skipped: Circle,
};

/** 一行思考或工具：标题 · 摘要，点开看全文 / 参数与结果 */
function ProcessRow({ row, ctx }: { row: AiRow; ctx: Ctx }) {
  const { tone, colors } = ctx;
  const [open, setOpen] = useState(false);
  const { settleResize } = ctx;
  useLayoutEffect(() => settleResize(), [settleResize, open]);
  const expandable = !!(row.detail || row.result);
  let icon = row.kind === 'reasoning' ? Brain : ROW_ICONS[row.state];
  let color = tone.muted;
  if (row.state === 'error') color = colors.danger;
  if (row.kind === 'tool' && row.state === 'done') icon = Wrench;
  return (
    <View>
      <Pressable
        disabled={!expandable}
        onPress={() => {
          ctx.expectResize();
          setOpen(!open);
        }}
        style={({ pressed: down }) => [styles.row, down && styles.pressed]}
      >
        {row.state === 'running' && row.kind === 'tool'
          ? <ActivityIndicator size="small" color={tone.muted} style={styles.statusSpinner} />
          : <Icon icon={icon} color={color} size={14} />}
        <Text style={[typography.footnote, styles.flex, { color: tone.text }]} numberOfLines={open ? undefined : 1}>
          {rowTitle(row)}
          {!!row.summary && !open && <Text style={{ color: tone.muted }}> · {row.summary}</Text>}
        </Text>
      </Pressable>
      {open && (
        <View style={styles.rowDetail}>
          {row.kind === 'reasoning'
            ? <Text style={[typography.footnote, { color: tone.muted }]}>{row.detail}</Text>
            : (
              <>
                {!!row.detail && <CodeBox label={t('参数')} text={row.detail} ctx={ctx} />}
                {!!row.result && <CodeBox label={t('结果')} text={row.result} ctx={ctx} />}
              </>
            )}
        </View>
      )}
    </View>
  );
}

function CodeBox({ label, text, ctx }: { label: string; text: string; ctx: Ctx }) {
  const { tone } = ctx;
  return (
    <View style={styles.codeWrap}>
      <Text style={[typography.caption2, { color: tone.muted }]}>{label}</Text>
      <ScrollView horizontal style={[styles.code, { backgroundColor: tone.overlay }]} contentContainerStyle={styles.codeContent}>
        <Text style={[styles.codeText, { color: tone.text }]} selectable>{text}</Text>
      </ScrollView>
    </View>
  );
}

/** 需要确认的操作：工具行 + 确认面板；发起人确认或取消，其他人只能看到等待 */
function ConfirmBlock({ row, risk, confirm, ctx }: { row?: AiRow; risk: boolean; confirm: AiConfirm; ctx: Ctx }) {
  const { tone, colors, mine, actions, msgId } = ctx;
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const pending = confirm.status === 'pending';
  const tag = {
    pending: t('需要你确认'), approved: t('已确认执行'), rejected: t('已取消'), expired: t('确认已过期'),
  }[confirm.status] ?? t('需要你确认');
  const submit = (approved: boolean) => {
    if (!actions || submitting) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSubmitting(approved ? 'approve' : 'reject');
    actions.resume(msgId, confirm.id, approved).finally(() => setSubmitting(null));
  };
  const border = pending ? (risk ? colors.danger : colors.warning) : tone.separator;
  return (
    <View style={[styles.confirm, { borderColor: border }]}>
      <View style={styles.confirmHead}>
        <Icon icon={risk ? ShieldAlert : CircleDot} color={pending ? border : tone.muted} size={16} />
        <Text style={[typography.footnote, styles.flex, styles.bold, { color: tone.text }]} numberOfLines={2}>{row ? row.name : tag}</Text>
        {risk && (
          <View style={[styles.badge, { backgroundColor: colors.danger }]}>
            <Text style={[typography.caption2, styles.badgeText]}>{t('高风险')}</Text>
          </View>
        )}
      </View>
      {!!row?.summary && <Text style={[styles.codeText, { color: tone.muted }]} numberOfLines={3}>{row.summary}</Text>}
      {!!confirm.summary && <Text style={[typography.subhead, { color: tone.text }]}>{confirm.summary}</Text>}
      {confirm.targets.length > 0 && (
        <View style={styles.targets}>
          {confirm.targets.map((target, index) => (
            <Text key={index} style={[typography.footnote, { color: tone.muted }]} numberOfLines={1}>• {target}</Text>
          ))}
        </View>
      )}
      {pending && mine && actions ? (
        <View style={styles.buttons}>
          <Pressable
            disabled={!!submitting}
            onPress={() => submit(false)}
            style={({ pressed: down }) => [styles.button, { backgroundColor: tone.overlay }, down && styles.pressed]}
          >
            {submitting === 'reject' ? <ActivityIndicator size="small" color={tone.text} /> : <Text style={[typography.subhead, { color: tone.text }]}>{t('取消')}</Text>}
          </Pressable>
          <Pressable
            disabled={!!submitting}
            onPress={() => submit(true)}
            style={({ pressed: down }) => [styles.button, { backgroundColor: risk ? colors.danger : colors.primary }, down && { opacity: pressed.primaryOpacity }]}
          >
            {submitting === 'approve'
              ? <ActivityIndicator size="small" color="#FFFFFF" />
              : <Text style={[typography.subhead, styles.bold, styles.badgeText]}>{t('确认执行')}</Text>}
          </Pressable>
        </View>
      ) : (
        <Text style={[typography.caption, { color: tone.muted }]}>{pending ? t('等待发起人确认') : tag}</Text>
      )}
    </View>
  );
}

const PLAN_ICONS: Record<string, LucideIcon> = { completed: CircleCheck, in_progress: CircleDot };

/** 执行计划：完成前展开，完成后收起 */
function PlanBlock({ block, ctx }: { block: Extract<AiBlock, { t: 'plan' }>; ctx: Ctx }) {
  const { tone, colors } = ctx;
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? !block.finished;
  const { settleResize } = ctx;
  useLayoutEffect(() => settleResize(), [settleResize, open]);
  return (
    <View style={[styles.group, { backgroundColor: tone.overlay }]}>
      <Pressable
        onPress={() => {
          ctx.expectResize();
          setManual(!open);
        }}
        style={({ pressed: down }) => [styles.groupHead, down && styles.pressed]}
      >
        <Text style={[typography.footnote, styles.flex, styles.bold, { color: tone.text }]}>
          {t('执行计划')} <Text style={[styles.tabular, { color: tone.muted }]}>{block.completed}/{block.items.length}</Text>
        </Text>
        <Icon icon={open ? ChevronDown : ChevronRight} color={tone.muted} size={16} />
      </Pressable>
      {open && (
        <View style={styles.groupRows}>
          {block.items.map((item, index) => {
            const done = item.status === 'completed';
            const doing = item.status === 'in_progress';
            return (
              <View key={index} style={styles.row}>
                <Icon icon={PLAN_ICONS[item.status] ?? Circle} color={done ? colors.primaryText : doing ? tone.accent : tone.muted} size={14} />
                <Text
                  style={[typography.footnote, styles.flex, { color: done ? tone.muted : tone.text }, done && styles.strike, doing && styles.bold]}
                >
                  {item.text}
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function CardView({ card, ctx }: { card: AiCard; ctx: Ctx }) {
  const { tone } = ctx;
  if (card.card === 'fallback') return <RichBlocks blocks={card.blocks} tone={tone} handlers={ctx.handlers} />;
  return (
    <View style={[styles.card, { borderColor: tone.separator }]}>
      {!!card.title && <Text style={[typography.subhead, styles.bold, styles.cardTitle, { color: tone.text }]}>{card.title}</Text>}
      {card.card === 'tasks'
        ? <TaskRows rows={card.rows} ctx={ctx} />
        : isActionCard(card)
          ? <ActionCard card={card} msgId={ctx.msgId} tone={tone} colors={ctx.colors} actions={ctx.actions} />
          : <BatchCard card={card} ctx={ctx} />}
    </View>
  );
}


/** 任务列表卡片：状态圈（点开切换状态）、工作流状态、名称、负责人、备注与截止时间；点行打开任务 */
function TaskRows({ rows, ctx }: { rows: AiTaskRow[]; ctx: Ctx }) {
  return (
    <View>
      {rows.map((row, index) => <TaskRowView key={row.id || `p${index}`} row={row} first={index === 0} last={index === rows.length - 1} ctx={ctx} />)}
    </View>
  );
}

function TaskRowView({ row, first, last, ctx }: { row: AiTaskRow; first: boolean; last: boolean; ctx: Ctx }) {
  const { tone, colors, users, actions } = ctx;
  const { task } = row;
  // 首尾行贴着卡片内边距，上下留白与左右一致；行间靠上下内边距加分隔线隔开
  const edge = [first ? styles.taskRowFirst : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tone.separator }, last && styles.taskRowLast];
  if (!task) {
    return (
      <View style={[styles.taskRow, edge]}>
        <Icon icon={Circle} color={tone.muted} size={18} />
        <View style={styles.flex}>
          <Text style={[typography.subhead, { color: tone.muted }]} numberOfLines={2}>{row.name}</Text>
          {row.missing && <Text style={[typography.caption, { color: tone.muted }]}>{t('无法查看')}</Text>}
          {!row.missing && !!row.note && <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={1}>{row.note}</Text>}
        </View>
      </View>
    );
  }
  const owners = task.owners.slice(0, 3);
  const statusColor = flowColor(task.flowColor, task.flowStatus, colors);
  return (
    <Pressable
      onPress={() => actions?.openTask(row.id)}
      style={({ pressed: down }) => [styles.taskRow, edge, down && styles.pressed]}
    >
      <Pressable
        hitSlop={12}
        disabled={!actions}
        onPress={() => actions?.taskStatus(row.id)}
      >
        <Icon icon={task.complete ? CircleCheck : Circle} color={task.complete ? colors.primaryText : tone.muted} size={18} />
      </Pressable>
      <View style={styles.flex}>
        <View style={styles.taskLine}>
          <Text style={[typography.subhead, styles.flex, { color: task.complete ? tone.muted : tone.text }, task.complete && styles.strike]} numberOfLines={2}>
            {!!task.flowName && <Text style={[typography.caption, { color: statusColor }]}>[{task.flowName}] </Text>}
            {task.name || row.name}
          </Text>
          {owners.length > 0 && (
            <View style={styles.owners}>
              {owners.map((userid) => (
                <UserAvatar key={userid} uri={users[userid]?.userimg} name={users[userid]?.nickname ?? ''} size={20} />
              ))}
            </View>
          )}
        </View>
        {(!!row.note || !!task.end) && (
          <View style={styles.taskLine}>
            <Text style={[typography.caption, styles.flex, { color: tone.muted }]} numberOfLines={1}>{row.note}</Text>
            {!!task.end && (
              <Text style={[typography.caption, styles.tabular, { color: task.overdue ? colors.danger : task.today ? colors.warning : tone.muted }]}>
                {task.end}
              </Text>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
}

/** 批量建任务预览：勾选、改名后全部创建；发起人以外只能看 */
function BatchCard({ card, ctx }: { card: Extract<AiCard, { card: 'batch' }>; ctx: Ctx }) {
  const { tone, colors, actions, msgId } = ctx;
  const [rows, setRows] = useState(() => card.items.map((item) => ({ checked: true, name: item.name, error: '' })));
  const [submitting, setSubmitting] = useState<'create' | 'dismiss' | null>(null);
  const update = (index: number, patch: Partial<(typeof rows)[number]>) => {
    setRows((list) => list.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const meta = [card.project, card.column].filter(Boolean).join(' / ');
  const header = !!meta && (
    <View style={styles.batchMeta}>
      <Icon icon={Folder} color={tone.muted} size={14} />
      <Text style={[typography.caption, styles.flex, { color: tone.muted }]} numberOfLines={1}>{t('项目')}：{meta}</Text>
    </View>
  );

  if (card.status === 'created') {
    return (
      <View>
        {header}
        {card.created.map((item) => (
          <Pressable key={item.taskId} onPress={() => actions?.openTask(item.taskId)} style={({ pressed: down }) => [styles.batchRow, down && styles.pressed]}>
            <Icon icon={Check} color={colors.primaryText} size={16} />
            <Text style={[typography.subhead, styles.flex, { color: tone.text }]} numberOfLines={2}>{item.name}</Text>
            <Icon icon={ChevronRight} color={tone.muted} size={16} />
          </Pressable>
        ))}
        <Text style={[typography.caption, styles.batchFoot, { color: tone.muted }]}>{t('已创建(*)个任务', card.created.length)}</Text>
      </View>
    );
  }

  const canAct = card.canAct && !card.status && !!actions;
  const checked = rows.filter((row) => row.checked && row.name.trim()).length;
  const create = () => {
    if (!actions || submitting) return;
    setSubmitting('create');
    const picked = rows.flatMap((row, index) => (row.checked && row.name.trim() ? [{ index, name: row.name.trim() }] : []));
    setRows((list) => list.map((row) => ({ ...row, error: '' })));
    actions.batchCreate(msgId, card.id, picked)
      .then((errors) => setRows((list) => list.map((row, index) => ({ ...row, checked: row.checked && !!errors[index], error: errors[index] ?? '' }))))
      .catch(() => {})
      .finally(() => setSubmitting(null));
  };
  const dismiss = () => {
    if (!actions || submitting) return;
    setSubmitting('dismiss');
    actions.dismissCard(msgId, card.id).finally(() => setSubmitting(null));
  };
  return (
    <View>
      {header}
      {card.items.map((item, index) => {
        const row = rows[index];
        return (
          <View key={index} style={styles.batchRow}>
            <Pressable
              disabled={!canAct}
              hitSlop={10}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                update(index, { checked: !row.checked });
              }}
            >
              <Icon icon={row.checked && canAct ? SquareCheck : Square} color={row.checked && canAct ? colors.primaryText : tone.muted} size={18} />
            </Pressable>
            <View style={styles.flex}>
              {canAct ? (
                <TextInput
                  value={row.name}
                  onChangeText={(name) => update(index, { name })}
                  maxLength={255}
                  editable={!submitting}
                  style={[inputTypography.subhead, styles.batchInput, { color: row.checked ? tone.text : tone.muted, borderBottomColor: tone.separator }]}
                />
              ) : (
                <Text style={[typography.subhead, { color: card.status === 'dismissed' ? tone.muted : tone.text }]} numberOfLines={2}>{row.name}</Text>
              )}
              {!!row.error && <Text style={[typography.caption, { color: colors.danger }]}>{row.error}</Text>}
            </View>
            {!!item.end && <Text style={[typography.caption, styles.tabular, { color: tone.muted }]}>{item.end}</Text>}
          </View>
        );
      })}
      {card.status === 'dismissed' && <Text style={[typography.caption, styles.batchFoot, { color: tone.muted }]}>{t('已取消')}</Text>}
      {!card.status && !canAct && <Text style={[typography.caption, styles.batchFoot, { color: tone.muted }]}>{t('等待发起人确认')}</Text>}
      {canAct && (
        <View style={styles.buttons}>
          <Pressable
            disabled={!!submitting}
            onPress={dismiss}
            style={({ pressed: down }) => [styles.button, { backgroundColor: tone.overlay }, down && styles.pressed]}
          >
            {submitting === 'dismiss' ? <ActivityIndicator size="small" color={tone.text} /> : <Text style={[typography.subhead, { color: tone.text }]}>{t('取消')}</Text>}
          </Pressable>
          <Pressable
            disabled={!!submitting || checked === 0}
            onPress={create}
            style={({ pressed: down }) => [
              styles.button, { backgroundColor: colors.primary }, checked === 0 && styles.disabled, down && { opacity: pressed.primaryOpacity },
            ]}
          >
            {submitting === 'create'
              ? <ActivityIndicator size="small" color="#FFFFFF" />
              : <Text style={[typography.subhead, styles.bold, styles.badgeText]}>{t('全部创建 ((*))', checked)}</Text>}
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  flex: { flex: 1, flexShrink: 1 },
  bold: { fontWeight: '600' },
  strike: { textDecorationLine: 'line-through' },
  tabular: { fontVariant: ['tabular-nums'] },
  pressed: { opacity: pressed.iconOpacity },
  disabled: { opacity: 0.4 },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 24, minWidth: CARD_MIN_WIDTH },
  /** small 在 Android 上是 20，缩成与图标一样大 */
  statusText: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusSpinner: { width: 16, height: 16, transform: [{ scale: 0.8 }] },
  stop: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 24, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
  group: { borderRadius: radius.block, overflow: 'hidden', minWidth: CARD_MIN_WIDTH },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 36, paddingHorizontal: spacing.md },
  groupScroll: { maxHeight: 240 },
  groupRows: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: 4 },
  rowDetail: { paddingLeft: 22, paddingBottom: spacing.xs, gap: spacing.xs },
  codeWrap: { gap: 2 },
  code: { borderRadius: radius.bubbleTight, maxHeight: 240 },
  codeContent: { padding: spacing.sm },
  codeText: { fontFamily: monoFont, fontSize: 12, lineHeight: 17 },
  confirm: { borderWidth: 1, borderRadius: radius.block, padding: spacing.md, gap: spacing.sm, minWidth: CARD_MIN_WIDTH },
  confirmHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { color: '#FFFFFF' },
  targets: { gap: 2 },
  buttons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  button: { flex: 1, height: 36, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  // 上下多留一点外边距，和前后的正文分开
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.block, padding: spacing.md, marginVertical: spacing.xs, minWidth: CARD_MIN_WIDTH },
  cardTitle: { marginBottom: spacing.sm },
  taskRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.sm },
  taskRowFirst: { paddingTop: 0 },
  taskRowLast: { paddingBottom: 0 },
  taskLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  owners: { flexDirection: 'row', gap: -6 },
  batchMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs },
  batchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
  batchInput: { minHeight: 27, paddingVertical: 4, paddingHorizontal: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  batchFoot: { marginTop: spacing.sm },
  proactive: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
