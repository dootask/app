import { formatDay, formatTime } from '../dialog/parts';

/** 「今天 09:00 ~ 18:00」，跨天时结束也带日期 */
export function formatRange(start: number, end: number): string {
  const from = `${formatDay(start)} ${formatTime(start)}`;
  const sameDay = new Date(start).toDateString() === new Date(end).toDateString();
  return `${from} ~ ${sameDay ? formatTime(end) : `${formatDay(end)} ${formatTime(end)}`}`;
}

/** 倒计时 HH:MM:SS（不到 24 小时时显示） */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/** 某天的「09:00」时刻 */
export function atTime(day: Date, time: string): Date {
  const [hour, minute] = time.split(':').map((part) => Number(part) || 0);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
}
