import { CheckCircle2, Circle, Square, SquareCheck, Vote } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../../ui/Dialog';
import { UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { TapPressable } from '../../../ui/TapPressable';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography } from '../../../ui/tokens';
import { RichBlocks, type BubbleTone, type RichHandlers } from './RichText';
import type { MsgBody, WebUser } from './types';

export const VOTE_TEXTS = [
  '投票', '单选', '多选', '匿名', '实名', '立即投票', '请选择后投票', '[vote_unit].票', '再次发送', '结束投票',
  '确定结束投票？', '再次发送投票？', '已发送', '取消', '确定', '操作失败',
] as const;

export type VoteAction = 'vote' | 'again' | 'finish';
export type VoteHandler = (type: VoteAction, vote?: (string | number)[]) => Promise<void>;

/** 投票卡片：没投过且进行中时可选可投；投过或已结束看结果；发起人可再次发送、结束 */
export function VoteBody({ body, tone, users, handlers, onVote }: {
  body: Extract<MsgBody, { kind: 'vote' }>; tone: BubbleTone; users: Record<number, WebUser>; handlers?: RichHandlers;
  /** 不传时只显示（如长按菜单里的预览） */
  onVote?: VoteHandler;
}) {
  const [picked, setPicked] = useState<(string | number)[]>([]);
  const [busy, setBusy] = useState(false);
  const voting = !body.voted && body.active;

  const run = (type: VoteAction, vote?: (string | number)[]) => {
    if (!onVote || busy) return;
    setBusy(true);
    onVote(type, vote).then(() => {
      if (type === 'again') showToast({ message: t('已发送'), type: 'success' });
    }).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
    }).finally(() => setBusy(false));
  };
  const confirm = (type: VoteAction, title: string) => {
    showDialog({ title: t(title), buttons: [
      { text: t('取消'), style: 'cancel' },
      { text: t('确定'), style: type === 'finish' ? 'warning' : 'default', onPress: () => run(type) },
    ] });
  };
  const toggle = (id: string | number) => {
    setPicked((list) => {
      if (!body.multiple) return [id];
      return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
    });
  };

  return (
    <View style={styles.card}>
      <View style={styles.label}>
        <Icon icon={Vote} color={tone.accent} size={14} />
        <Text style={[typography.caption, { color: tone.accent }]}>
          {[t('投票'), t(body.multiple ? '多选' : '单选'), t(body.anonymous ? '匿名' : '实名')].join(' · ')}
        </Text>
      </View>
      <RichBlocks blocks={body.blocks} tone={tone} handlers={handlers} />
      {voting ? (
        <View style={styles.options}>
          {body.options.map((option) => {
            const on = picked.includes(option.id);
            const icon = body.multiple ? (on ? SquareCheck : Square) : (on ? CheckCircle2 : Circle);
            return (
              <TapPressable
                key={option.id}
                disabled={!onVote}
                onPress={() => toggle(option.id)}
                style={[styles.option, { backgroundColor: tone.overlay }]}
              >
                <Icon icon={icon} color={on ? tone.accent : tone.muted} size={18} />
                <Text style={[typography.subhead, styles.optionText, { color: tone.text }]}>{option.text}</Text>
              </TapPressable>
            );
          })}
          {!!onVote && (
            <ActionButton
              label={t(picked.length ? '立即投票' : '请选择后投票')}
              tone={tone}
              filled={picked.length > 0}
              busy={busy}
              disabled={!picked.length}
              onPress={() => run('vote', picked)}
            />
          )}
        </View>
      ) : (
        <View style={styles.results}>
          {body.options.map((option) => (
            <View key={option.id} style={styles.result}>
              <View style={styles.resultHead}>
                <Text style={[typography.subhead, styles.resultText, { color: tone.text }]}>{option.text}</Text>
                <Text style={[typography.caption, { color: tone.muted }]}>{option.count}{t('[vote_unit].票')} · {option.percent}%</Text>
              </View>
              <View style={[styles.track, { backgroundColor: tone.overlay }]}>
                <View style={[styles.fill, { width: `${option.percent}%`, backgroundColor: tone.accent }]} />
              </View>
              {option.voters.length > 0 && (
                <View style={styles.voters}>
                  {option.voters.map((userid) => (
                    <UserAvatar key={userid} userid={userid} uri={users[userid]?.userimg} name={users[userid]?.nickname ?? ''} bot={users[userid]?.bot} size={20} />
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
      )}
      {!!onVote && body.own && body.active && (
        <View style={styles.actions}>
          <ActionButton label={t('再次发送')} tone={tone} busy={busy} onPress={() => confirm('again', '再次发送投票？')} />
          <ActionButton label={t('结束投票')} tone={tone} busy={busy} onPress={() => confirm('finish', '确定结束投票？')} />
        </View>
      )}
    </View>
  );
}

function ActionButton({ label, tone, filled, busy, disabled, onPress }: {
  label: string; tone: BubbleTone; filled?: boolean; busy: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <TapPressable
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: filled ? tone.accent : tone.overlay }, pressed && { opacity: 0.7 }]}
    >
      {busy
        ? <ActivityIndicator size="small" color={filled ? '#FFFFFF' : tone.muted} />
        : <Text style={[typography.subhead, { color: filled ? '#FFFFFF' : disabled ? tone.muted : tone.text }]}>{label}</Text>}
    </TapPressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, minWidth: 240 },
  label: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  options: { gap: spacing.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  optionText: { flexShrink: 1 },
  results: { gap: spacing.md },
  result: { gap: spacing.xs },
  resultHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md },
  resultText: { flexShrink: 1 },
  track: { height: 5, borderRadius: 2.5, overflow: 'hidden' },
  fill: { height: 5 },
  voters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm },
  button: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radius.block },
});
