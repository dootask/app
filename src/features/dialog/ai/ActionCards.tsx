import { Brain, ChevronRight, CircleCheck } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { confirmDialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { showInputSheet } from '../../../ui/InputSheet';
import { t } from '../../../ui/i18n';
import { type Colors, pressed, radius, spacing, typography } from '../../../ui/tokens';
import type { BubbleTone } from '../message/RichText';
import type { AiActionCard, AiCard } from '../message/types';
import type { AiActions } from './AiBody';

export const ACTION_CARD_TEXTS = [
  '已逾期，截止 (*)', '截止 (*)', '还没有负责人', '长期没有更新', '负责人', '最后动静 (*)', '已提醒', '查看', '已延期到 (*)', '不再跟进这个任务',
  '不用管', '延期一天', '提醒 TA', '问过了', '提醒了负责人', '延期到 (*)', '认领了这个任务', '提醒负责人', '指派给我', '问一句', '发送',
  '已记住', '已删除这条记忆', '删除', '完成(*)项，未完成(*)项', '汇报对象', '未选择', '已提交', '打开修改', '提交',
  '已创建，可在「应用 → AI → 主动消息」里修改', '已取消', '取消', '创建',
] as const;

/** 提醒文字最多这么长（同网页） */
const REMIND_MAX = 500;

interface CardProps<C> {
  card: AiCard & C;
  msgId: number;
  tone: BubbleTone;
  colors: Colors;
  actions?: AiActions;
}

export function isActionCard(card: AiCard): card is AiCard & AiActionCard {
  return card.card === 'report' || card.card === 'routine' || card.card === 'followup' || card.card === 'risk' || card.card === 'memory';
}

/**
 * 带操作的结果卡片：汇报草稿、定时事项提议、跟进、项目风险、已记住
 * 操作经网页做完再写回卡片，新状态随消息推送回来；成功提示、改时间前的确认在这里处理
 */
export function ActionCard(props: CardProps<AiActionCard>) {
  const { card } = props;
  switch (card.card) {
    case 'report':
      return <ReportCard {...props} card={card} />;
    case 'routine':
      return <RoutineCard {...props} card={card} />;
    case 'followup':
    case 'risk':
      return <TaskCard {...props} card={card} />;
    case 'memory':
      return <MemoryCard {...props} card={card} />;
  }
}

/** 卡片上的操作：同一时间只做一个；返回 confirm 时先确认再带 confirmed 重做 */
function useCardRun(msgId: number, cardId: string, actions?: AiActions) {
  const [busy, setBusy] = useState('');
  const perform = async (action: string, params: Record<string, unknown> = {}): Promise<void> => {
    const result = await actions!.cardRun(msgId, cardId, action, params);
    if (result.confirm) {
      await confirmDialog({ title: result.confirm.title, message: result.confirm.content });
      return perform(action, { ...params, confirmed: true });
    }
    if (result.msg) showToast({ message: result.msg, type: 'success' });
  };
  const run = (action: string) => {
    if (!actions || busy) return;
    setBusy(action);
    perform(action)
      // 取消确认时错误信息为空，不提示
      .catch((error: unknown) => {
        if (error instanceof Error && error.message) showToast({ message: error.message, type: 'error' });
      })
      .finally(() => setBusy(''));
  };
  /** 填写后发出的操作（提醒）：弹窗里转圈，失败留着继续改 */
  const input = (action: string, title: string, value: string) => {
    if (!actions || busy) return;
    showInputSheet({
      title,
      value,
      okText: t('发送'),
      multiline: true,
      maxLength: REMIND_MAX,
      onOk: (text) => {
        if (!text.trim()) return Promise.reject(new Error(''));
        return perform(action, { text });
      },
    });
  };
  return { busy, run, input };
}

function CardButton({ label, primary, loading, disabled, onPress, tone, colors }: {
  label: string; primary?: boolean; loading?: boolean; disabled?: boolean; onPress: () => void; tone: BubbleTone; colors: Colors;
}) {
  return (
    <Pressable
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.button,
        { backgroundColor: primary ? colors.primary : tone.overlay },
        disabled && styles.disabled,
        down && (primary ? { opacity: pressed.primaryOpacity } : styles.pressed),
      ]}
    >
      {loading
        ? <ActivityIndicator size="small" color={primary ? '#FFFFFF' : tone.text} />
        : <Text style={[typography.subhead, primary ? styles.primaryLabel : { color: tone.text }]} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>}
    </Pressable>
  );
}

/** 处理完的结果：勾 + 说明，可带「查看」 */
function Done({ text, tone, colors, children }: { text: string; tone: BubbleTone; colors: Colors; children?: ReactNode }) {
  return (
    <View style={styles.done}>
      <Icon icon={CircleCheck} color={colors.primaryText} size={16} />
      <Text style={[typography.caption, styles.flex, { color: tone.muted }]} numberOfLines={2}>{text}</Text>
      {children}
    </View>
  );
}

function ViewLink({ loading, onPress, colors }: { loading?: boolean; onPress: () => void; colors: Colors }) {
  return (
    <Pressable hitSlop={8} disabled={loading} onPress={onPress} style={({ pressed: down }) => down && styles.pressed}>
      {loading ? <ActivityIndicator size="small" color={colors.link} /> : <Text style={[typography.caption, { color: colors.link }]}>{t('查看')}</Text>}
    </Pressable>
  );
}

/** 跟进卡（我派出的事）与风险卡（项目群里的风险任务）：点名称打开任务，提醒 / 延期 / 认领 / 不用管 */
function TaskCard({ card, msgId, tone, colors, actions }: CardProps<Extract<AiActionCard, { card: 'followup' | 'risk' }>>) {
  const { busy, run, input } = useCardRun(msgId, card.id, actions);
  const risk = card.card === 'risk';
  const due = (risk ? card.kind === 'overdue' : card.overdue)
    ? { text: t('已逾期，截止 (*)', card.end), color: colors.danger }
    : risk && card.kind === 'unowned'
      ? { text: t('还没有负责人'), color: colors.warning }
      : { text: risk ? t('长期没有更新') : t('截止 (*)', card.end), color: tone.muted };
  const meta = [card.owners && `${t('负责人')}：${card.owners}`, card.lastActive && t('最后动静 (*)', card.lastActive)].filter(Boolean).join(' · ');
  const remindTitle = !risk ? t('提醒 TA') : card.kind === 'idle' ? t('问一句') : t('提醒负责人');
  const remind = () => input('remind', remindTitle, card.remind);

  const result = (() => {
    const by = risk && card.by ? `${card.by} ` : '';
    switch (card.status) {
      case 'reminded':
        return {
          text: risk ? by + (card.kind === 'idle' ? t('问过了') : t('提醒了负责人')) : t('已提醒'),
          view: <ViewLink loading={busy === 'locate'} onPress={() => run('locate')} colors={colors} />,
        };
      case 'delayed':
        return { text: risk ? by + t('延期到 (*)', card.delayedTo) : t('已延期到 (*)', card.delayedTo) };
      case 'claimed':
        return { text: by + t('认领了这个任务') };
      case 'ignored':
        return { text: t('不再跟进这个任务'), plain: true };
      default:
        return null;
    }
  })();

  const buttons = (() => {
    const props = { tone, colors };
    if (!risk) {
      return [
        <CardButton key="ignore" {...props} label={t('不用管')} loading={busy === 'ignore'} disabled={!!busy} onPress={() => run('ignore')} />,
        <CardButton key="delay" {...props} label={t('延期一天')} loading={busy === 'delay'} disabled={!!busy} onPress={() => run('delay')} />,
        <CardButton key="remind" {...props} primary label={remindTitle} disabled={!!busy} onPress={remind} />,
      ];
    }
    if (card.kind === 'overdue') {
      return [
        <CardButton key="delay" {...props} label={t('延期一天')} loading={busy === 'delay'} disabled={!!busy} onPress={() => run('delay')} />,
        <CardButton key="remind" {...props} primary label={remindTitle} disabled={!!busy} onPress={remind} />,
      ];
    }
    if (card.kind === 'unowned') {
      return [<CardButton key="claim" {...props} primary label={t('指派给我')} loading={busy === 'claim'} disabled={!!busy} onPress={() => run('claim')} />];
    }
    return [<CardButton key="remind" {...props} primary label={remindTitle} disabled={!!busy} onPress={remind} />];
  })();

  return (
    <View>
      <Pressable
        onPress={() => actions?.openTask(card.taskId)}
        style={({ pressed: down }) => [styles.taskHead, down && styles.pressed]}
      >
        <Text style={[typography.subhead, styles.bold, styles.flex, { color: tone.text }]} numberOfLines={2}>{card.name}</Text>
        <Icon icon={ChevronRight} color={tone.muted} size={16} />
      </Pressable>
      <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={1}>
        {!risk && !!card.project && `${card.project} · `}
        <Text style={{ color: due.color }}>{due.text}</Text>
      </Text>
      {!!meta && <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={2}>{meta}</Text>}
      {result
        ? (result.plain
          ? <Text style={[typography.caption, styles.foot, { color: tone.muted }]}>{result.text}</Text>
          : <Done text={result.text} tone={tone} colors={colors}>{result.view}</Done>)
        : card.canAct && !!actions && <View style={styles.buttons}>{buttons}</View>}
    </View>
  );
}

/** 日报 / 周报草稿：有汇报对象时可直接提交，否则只能打开修改 */
function ReportCard({ card, msgId, tone, colors, actions }: CardProps<Extract<AiActionCard, { card: 'report' }>>) {
  const { busy, run } = useCardRun(msgId, card.id, actions);
  return (
    <View>
      <Text style={[typography.subhead, styles.bold, { color: tone.text }]} numberOfLines={2}>{card.name}</Text>
      <Text style={[typography.caption, styles.line, { color: tone.muted }]}>{t('完成(*)项，未完成(*)项', card.done, card.unfinished)}</Text>
      <Text style={[typography.caption, { color: tone.muted }]} numberOfLines={2}>{t('汇报对象')}：{card.receivers || t('未选择')}</Text>
      {card.status === 'submitted' ? (
        <Done text={t('已提交')} tone={tone} colors={colors}>
          <ViewLink loading={busy === 'view'} onPress={() => run('view')} colors={colors} />
        </Done>
      ) : card.canAct && !!actions && (
        <View style={styles.buttons}>
          <CardButton tone={tone} colors={colors} label={t('打开修改')} loading={busy === 'edit'} disabled={!!busy} onPress={() => run('edit')} />
          {!!card.receivers && (
            <CardButton tone={tone} colors={colors} primary label={t('提交')} loading={busy === 'submit'} disabled={!!busy} onPress={() => run('submit')} />
          )}
        </View>
      )}
    </View>
  );
}

/** 定时事项提议：名称、周期、要做的事；创建后在 AI 应用的「主动消息」里管理 */
function RoutineCard({ card, msgId, tone, colors, actions }: CardProps<Extract<AiActionCard, { card: 'routine' }>>) {
  const { busy, run } = useCardRun(msgId, card.id, actions);
  const [dismissing, setDismissing] = useState(false);
  const dismiss = () => {
    if (!actions || busy || dismissing) return;
    setDismissing(true);
    actions.dismissCard(msgId, card.id).finally(() => setDismissing(false));
  };
  return (
    <View>
      <View style={styles.routineHead}>
        <Text style={[typography.subhead, styles.bold, styles.flex, { color: tone.text }]} numberOfLines={1}>{card.name}</Text>
        {!!card.when && <Text style={[typography.caption, styles.tabular, { color: tone.muted }]}>{card.when}</Text>}
      </View>
      {!!card.prompt && <Text style={[typography.footnote, styles.line, { color: tone.text }]} numberOfLines={4}>{card.prompt}</Text>}
      {card.status === 'created' && <Done text={t('已创建，可在「应用 → AI → 主动消息」里修改')} tone={tone} colors={colors} />}
      {card.status === 'dismissed' && <Text style={[typography.caption, styles.foot, { color: tone.muted }]}>{t('已取消')}</Text>}
      {!card.status && card.canAct && !!actions && (
        <View style={styles.buttons}>
          <CardButton tone={tone} colors={colors} label={t('取消')} loading={dismissing} disabled={!!busy} onPress={dismiss} />
          <CardButton tone={tone} colors={colors} primary label={t('创建')} loading={busy === 'create'} disabled={!card.ready || dismissing} onPress={() => run('create')} />
        </View>
      )}
    </View>
  );
}

/** 已记住：AI 记下的一条偏好，可删除 */
function MemoryCard({ card, msgId, tone, colors, actions }: CardProps<Extract<AiActionCard, { card: 'memory' }>>) {
  const { busy, run } = useCardRun(msgId, card.id, actions);
  return (
    <View style={styles.memory}>
      <Icon icon={Brain} color={tone.muted} size={16} />
      <Text style={[typography.footnote, styles.flex, { color: card.forgotten ? tone.muted : tone.text }, card.forgotten && styles.strike]}>
        <Text style={{ color: tone.muted }}>{card.forgotten ? t('已删除这条记忆') : t('已记住')}：</Text>
        {card.content}
      </Text>
      {card.canAct && !card.forgotten && !!actions && (
        <Pressable hitSlop={8} disabled={!!busy} onPress={() => run('forget')} style={({ pressed: down }) => down && styles.pressed}>
          {busy ? <ActivityIndicator size="small" color={colors.danger} /> : <Text style={[typography.footnote, { color: colors.danger }]}>{t('删除')}</Text>}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, flexShrink: 1 },
  bold: { fontWeight: '600' },
  strike: { textDecorationLine: 'line-through' },
  tabular: { fontVariant: ['tabular-nums'] },
  pressed: { opacity: pressed.iconOpacity },
  disabled: { opacity: 0.4 },
  line: { marginTop: 2 },
  foot: { marginTop: spacing.sm },
  taskHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: 2 },
  routineHead: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  memory: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  done: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.sm },
  buttons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  button: { flex: 1, height: 36, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  primaryLabel: { color: '#FFFFFF', fontWeight: '600' },
});
