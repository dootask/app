import { memo, useCallback, useMemo } from 'react';
import Picker, { type DateType } from 'react-native-ui-datepicker';

import { radius, type Colors } from './tokens';

/** 网页语言（eeuiAppConvertLanguage）→ dayjs 语言 */
const LOCALES: Record<string, string> = { 'zh-Hans': 'zh-cn', 'zh-Hant': 'zh-tw' };

/**
 * 组件按本地时区换算时，要把 toLocaleString 的结果再解析回日期，Hermes 解析不了会把时间算错；
 * 所以固定用 UTC 时区，传进去的是「UTC 读数等于本机读数」的镜像时间，选出来再换回本机时间
 */
const toMirror = (date: Date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()));
const fromMirror = (date: Date) => new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes());

/**
 * 日历 + 时分滚轮（点日历顶部的时间切换到滚轮），选的是本机时间。
 * 不标「今天」：组件按 UTC 算今天，凌晨会标错日子；今天之前不可选时第一个可选日即今天
 */
export const DateTimePicker = memo(function DateTimePicker({ date, minDate, language, colors, timePicker = true, onChange }: {
  date: Date;
  /** 最早可选的日子（只看日期） */
  minDate?: Date;
  /** 网页的当前语言，如 zh-Hans、en */
  language: string;
  colors: Colors;
  /** 是否显示时分选择（默认显示） */
  timePicker?: boolean;
  onChange: (date: Date) => void;
}) {
  const value = useMemo(() => toMirror(date), [date]);
  const min = useMemo(() => minDate && new Date(Date.UTC(minDate.getFullYear(), minDate.getMonth(), minDate.getDate())), [minDate]);
  const handleChange = useCallback(({ date: picked }: { date: DateType }) => {
    if (picked) onChange(fromMirror(new Date(picked instanceof Date ? picked : (picked as string | number))));
  }, [onChange]);

  return (
    <Picker
      mode="single"
      timeZone="UTC"
      locale={LOCALES[language] ?? (language || 'zh-cn')}
      // 英文习惯周日开头，其余周一
      firstDayOfWeek={language === 'en' ? 0 : 1}
      date={value}
      minDate={min}
      timePicker={timePicker}
      onChange={handleChange}
      styles={{
        header: { paddingHorizontal: 0 },
        month_selector_label: { color: colors.text, fontWeight: '600' },
        year_selector_label: { color: colors.text, fontWeight: '600' },
        time_selector_label: { color: colors.primaryText, fontWeight: '600' },
        button_prev_image: { tintColor: colors.text2 },
        button_next_image: { tintColor: colors.text2 },
        weekday_label: { color: colors.text3 },
        day_label: { color: colors.text },
        disabled_label: { color: colors.text4 },
        selected: { backgroundColor: colors.primary, borderRadius: radius.block },
        selected_label: { color: '#FFFFFF', fontWeight: '600' },
        month_label: { color: colors.text },
        year_label: { color: colors.text },
        selected_month: { backgroundColor: colors.primary, borderRadius: radius.block },
        selected_month_label: { color: '#FFFFFF' },
        selected_year: { backgroundColor: colors.primary, borderRadius: radius.block },
        selected_year_label: { color: '#FFFFFF' },
        time_label: { color: colors.text },
        time_selected_indicator: { backgroundColor: colors.fill, borderRadius: radius.block },
      }}
    />
  );
});
