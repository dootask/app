import { SQLiteStorage } from 'expo-sqlite/kv-store';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { Chip } from '../../ui/Chip';
import { FilledInput } from '../../ui/FilledInput';
import { t } from '../../ui/i18n';
import { ListRow } from '../../ui/List';
import { SheetAction, SheetCard, SheetLabel, sheetForm } from '../../ui/SheetForm';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import { formatDay, formatTime } from '../dialog/parts';
import { atTime } from './times';

export const DELAY_TEXTS = [
  '任务延期', '确定', '延期时长', '请输入时长', '小时', '[day_unit].天', '今天下班前', '明天下班前', '(*)天', '备注', '请输入修改备注', '截止时间',
] as const;

type Unit = 'hour' | 'day';

const UNIT_MS: Record<Unit, number> = { hour: 3600 * 1000, day: 24 * 3600 * 1000 };
const DAY_MS = UNIT_MS.day;

/** 记住上次填的时长与单位（同网页 IDB 的 delayTaskForm） */
const storage = new SQLiteStorage('dootask-task');
const STORAGE_KEY = 'delay';

function lastDuration(): { amount: string; unit: Unit } {
  try {
    const saved = JSON.parse(storage.getItemSync(STORAGE_KEY) ?? 'null') as { amount: string; unit: Unit } | null;
    if (saved && UNIT_MS[saved.unit] && saved.amount) return saved;
  } catch {
    // 读不到就用默认
  }
  return { amount: '24', unit: 'hour' };
}

/** 两位小数，去掉多余的 0 */
const short = (value: number) => String(Math.round(value * 100) / 100);

interface Quick {
  key: string;
  label: string;
  /** 精确的延长毫秒数（下班前按时刻算，不受时长取整影响） */
  delta: number;
  amount: string;
  unit: Unit;
}

/** 今天 / 明天下班前（还在截止时间之后才有）与 1、2、3、5 天 */
function quickOptions(endAt: number, offDuty: string): Quick[] {
  const today = atTime(new Date(), offDuty).getTime();
  const list: Quick[] = [];
  const toToday = today - endAt;
  if (toToday > 0) {
    const unit: Unit = toToday >= DAY_MS ? 'day' : 'hour';
    list.push({ key: 'today', label: t('今天下班前'), delta: toToday, amount: short(toToday / UNIT_MS[unit]), unit });
  }
  const toTomorrow = today + DAY_MS - endAt;
  if (toTomorrow > 0) list.push({ key: 'tomorrow', label: t('明天下班前'), delta: toTomorrow, amount: short(toTomorrow / DAY_MS), unit: 'day' });
  [1, 2, 3, 5].forEach((days) => list.push({ key: `d${days}`, label: t('(*)天', days), delta: days * DAY_MS, amount: String(days), unit: 'day' }));
  return list;
}

/**
 * 任务延期：在截止时间上加一段时长（小时 / 天，可点快捷选择），备注必填；预览延期后的截止时间
 */
export function DelaySheet({ endAt, offDuty, colors, onSubmit, onClose }: {
  endAt: number;
  /** 系统设置的默认下班时刻，如 '18:00' */
  offDuty: string;
  colors: Colors;
  /** resolve 后关闭，reject 留着弹窗 */
  onSubmit: (end: number, desc: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [quicks] = useState(() => quickOptions(endAt, offDuty));
  const [duration, setDuration] = useState(lastDuration);
  const [quickKey, setQuickKey] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const quick = quicks.find((item) => item.key === quickKey);
  const amount = Number(duration.amount);
  const delta = quick ? quick.delta : /^\d+(\.\d+)?$/.test(duration.amount) && amount > 0 ? Math.round(amount * UNIT_MS[duration.unit] / 60000) * 60000 : 0;
  const end = endAt + delta;
  const valid = delta > 0 && !!remark.trim();

  const edit = (next: { amount: string; unit: Unit }) => {
    setDuration(next);
    setQuickKey(null);
  };

  const submit = (close: () => void) => {
    setSubmitting(true);
    onSubmit(end, remark.trim())
      .then(() => {
        storage.setItemSync(STORAGE_KEY, JSON.stringify(duration));
        close();
      }, () => {})
      .finally(() => setSubmitting(false));
  };

  return (
    <BottomSheet
      list
      title={t('任务延期')}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('确定')} disabled={!valid} busy={submitting} colors={colors} onPress={() => submit(close)} />}
    >
      <SheetScrollView contentContainerStyle={sheetForm.body} keyboardShouldPersistTaps="handled">
        <SheetLabel label={t('延期时长')} colors={colors} />
        <View style={[styles.durationRow, sheetForm.inset]}>
          <FilledInput
            value={duration.amount}
            onChangeText={(text) => edit({ ...duration, amount: text.replace(/[^\d.]/g, '') })}
            keyboardType="decimal-pad"
            placeholder={t('请输入时长')}
            style={styles.amount}
          />
          <View style={[styles.segments, { backgroundColor: colors.fill }]}>
            {(['hour', 'day'] as const).map((unit) => (
              <Pressable
                key={unit}
                onPress={() => edit({ ...duration, unit })}
                style={[styles.segment, duration.unit === unit && { backgroundColor: colors.segmentActive }]}
              >
                <Text style={[typography.callout, { color: duration.unit === unit ? colors.text : colors.text3 }]}>
                  {t(unit === 'hour' ? '小时' : '[day_unit].天')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
          {quicks.map((item) => (
            <Chip
              key={item.key}
              label={item.label}
              active={item.key === quickKey}
              colors={colors}
              onPress={() => {
                setDuration({ amount: item.amount, unit: item.unit });
                setQuickKey(item.key);
              }}
            />
          ))}
        </ScrollView>
        <SheetCard colors={colors}>
          <ListRow
            label={t('截止时间')}
            colors={colors}
            trailing={(
              <Text style={[typography.callout, { color: delta > 0 ? colors.primaryText : colors.text4 }]}>
                {delta > 0 ? `${formatDay(end)} ${formatTime(end)}` : '-'}
              </Text>
            )}
          />
        </SheetCard>
        <SheetLabel label={t('备注')} colors={colors} />
        <FilledInput value={remark} onChangeText={setRemark} multiline placeholder={t('请输入修改备注')} style={sheetForm.inset} />
      </SheetScrollView>
    </BottomSheet>
  );
}

/** 单位切换与输入框同高 */
const SEGMENT_HEIGHT = 44;

const styles = StyleSheet.create({
  durationRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  amount: { flex: 1 },
  segments: { flexDirection: 'row', height: SEGMENT_HEIGHT, padding: 2, borderRadius: radius.block },
  segment: { minWidth: 56, paddingHorizontal: spacing.md, borderRadius: radius.block - 2, alignItems: 'center', justifyContent: 'center' },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.page },
});
