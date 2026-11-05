import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { Chip } from '../../ui/Chip';
import { DateTimePicker } from '../../ui/DateTimePicker';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { formatDay, formatTime } from '../dialog/parts';
import { atTime } from './times';

export const TIME_SHEET_TEXTS = [
  '确定', '开始', '结束', '清除时间', '结束时间要晚于开始时间', '今天', '明天', '本周', '本月', '(*)天', '(*)月(*)日', '(*)年(*)月(*)日',
] as const;

type Range = { start: Date; end: Date };

function addDays(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

/** 快捷时间：都从今天的默认开始时刻起，到某天的默认结束时刻（同网页的时间快捷选项） */
function quickRanges(defaultTime: [string, string], language: string): { key: string; label: string; range: Range }[] {
  const today = new Date();
  // 本周最后一天：英文习惯周日开头（周六结束），其余周一开头（周日结束）
  const weekEnd = language === 'en' ? 6 - today.getDay() : (7 - today.getDay()) % 7;
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const ends: [string, string, Date][] = [
    ['today', t('今天'), today],
    ['tomorrow', t('明天'), addDays(today, 1)],
    ['week', t('本周'), addDays(today, weekEnd)],
    ['month', t('本月'), monthEnd],
    ['3', t('(*)天', 3), addDays(today, 2)],
    ['5', t('(*)天', 5), addDays(today, 4)],
    ['7', t('(*)天', 7), addDays(today, 6)],
  ];
  return ends.map(([key, label, day]) => ({ key, label, range: { start: atTime(today, defaultTime[0]), end: atTime(day, defaultTime[1]) } }));
}

const sameRange = (a: Range, b: Range) => a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();

/**
 * 计划时间弹窗：一排快捷时间，开始 / 结束两行，点按在行下展开日历与时间滚轮。
 * 没有时间时默认今天（系统设置的默认时刻）；clearable 时底部可清除时间。
 * onSubmit 的 Promise resolve 后关闭，reject 留着弹窗（由调用方提示原因）；start / end 为毫秒时间戳，清除时都为 0
 */
export function TaskTimeSheet({ title, hint, start, end, defaultTime, language, clearable, colors, onSubmit, onClose }: {
  title: string;
  /** 标题下的说明 */
  hint?: string;
  start: number;
  end: number;
  defaultTime: [string, string];
  language: string;
  clearable?: boolean;
  colors: Colors;
  onSubmit: (range: { start: number; end: number }) => Promise<unknown>;
  onClose: () => void;
}) {
  const [quick] = useState(() => quickRanges(defaultTime, language));
  const [range, setRange] = useState<Range>(() => (start > 0 && end > 0 ? { start: new Date(start), end: new Date(end) } : quick[0].range));
  const [editing, setEditing] = useState<'start' | 'end' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const valid = range.end.getTime() > range.start.getTime();

  // 改开始时间时结束时间跟着平移，保持时长
  const pickStart = (date: Date) => setRange((current) => ({
    start: date,
    end: new Date(current.end.getTime() + date.getTime() - current.start.getTime()),
  }));
  const pickEnd = (date: Date) => setRange((current) => ({ ...current, end: date }));

  const submit = (value: { start: number; end: number }, close: () => void) => {
    setSubmitting(true);
    onSubmit(value).then(close, () => {}).finally(() => setSubmitting(false));
  };

  const row = (key: 'start' | 'end', label: string, date: Date) => (
    <View key={key}>
      <Pressable
        onPress={() => setEditing((current) => (current === key ? null : key))}
        style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
      >
        <Text style={[typography.body, styles.rowLabel, { color: colors.text }]}>{label}</Text>
        <Text
          style={[
            typography.callout,
            { color: key === 'end' && !valid ? colors.danger : editing === key ? colors.primaryText : colors.text2 },
          ]}
        >
          {`${formatDay(date.getTime())} ${formatTime(date.getTime())}`}
        </Text>
      </Pressable>
      {editing === key && (
        <View style={styles.picker}>
          <DateTimePicker date={date} language={language} colors={colors} onChange={key === 'start' ? pickStart : pickEnd} />
        </View>
      )}
    </View>
  );

  return (
    <BottomSheet
      title={title}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={!valid || submitting} onPress={() => submit({ start: range.start.getTime(), end: range.end.getTime() }, close)} hitSlop={8}>
          {submitting
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: valid ? colors.primaryText : colors.text4 }]}>{t('确定')}</Text>}
        </Pressable>
      )}
    >
      {({ close }) => (
        <ScrollView contentContainerStyle={styles.body}>
          {!!hint && <Text style={[typography.footnote, styles.hint, { color: colors.text3 }]}>{hint}</Text>}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {quick.map((item) => (
              <Chip
                key={item.key}
                label={item.label}
                active={sameRange(item.range, range)}
                colors={colors}
                onPress={() => {
                  setRange(item.range);
                  setEditing(null);
                }}
              />
            ))}
          </ScrollView>
          <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
            {row('start', t('开始'), range.start)}
            <View style={[styles.separator, { backgroundColor: colors.separator }]} />
            {row('end', t('结束'), range.end)}
          </View>
          {!valid && <Text style={[typography.footnote, styles.hint, { color: colors.danger }]}>{t('结束时间要晚于开始时间')}</Text>}
          {clearable && (
            <Pressable
              disabled={submitting}
              onPress={() => submit({ start: 0, end: 0 }, close)}
              style={({ pressed: down }) => [styles.group, styles.clear, { backgroundColor: colors.surface2 }, down && { opacity: pressed.iconOpacity }]}
            >
              <Text style={[typography.body, { color: colors.danger }]}>{t('清除时间')}</Text>
            </Pressable>
          )}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md, gap: spacing.md },
  action: { fontWeight: '600' },
  hint: { marginHorizontal: spacing.page + spacing.xs },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.page },
  group: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.lg },
  rowLabel: { flex: 1 },
  picker: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  clear: { minHeight: 52, alignItems: 'center', justifyContent: 'center' },
});
