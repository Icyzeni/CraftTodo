/** Date helpers. Dates travel as `YYYY-MM-DD`, in the user's own calendar. */

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function today(): Ymd {
  const now = new Date();
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

export function ymdToString({ y, m, d }: Ymd): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function todayString(): string {
  return ymdToString(today());
}

export function parseYmd(value: string | null | undefined): Ymd | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function toDate({ y, m, d }: Ymd): Date {
  return new Date(y, m - 1, d);
}

/** Whole days from today: 0 today, 1 tomorrow, -1 yesterday. */
export function daysFromToday(value: string | null | undefined): number | null {
  const target = parseYmd(value);
  if (!target) return null;
  const start = toDate(today()).getTime();
  const end = toDate(target).getTime();
  return Math.round((end - start) / 86_400_000);
}

export function shiftDays(days: number): string {
  const base = toDate(today());
  base.setDate(base.getDate() + days);
  return ymdToString({ y: base.getFullYear(), m: base.getMonth() + 1, d: base.getDate() });
}

/** Monday-based weekday index, 0 = Monday. */
export function weekdayIndex(value: string): number {
  const date = toDate(parseYmd(value)!);
  return (date.getDay() + 6) % 7;
}

const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export function weekdayName(value: string): string {
  return WEEKDAYS[weekdayIndex(value)];
}

/**
 * The label a due date shows: 今天 / 明天 / 昨天 / 周五 / 3月5日 / 2027年1月2日.
 */
export function formatDue(value: string | null): string {
  if (!value) return "";
  const delta = daysFromToday(value);
  if (delta === null) return value;
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta === -1) return "昨天";
  if (delta > 1 && delta <= 6) return weekdayName(value);
  const date = parseYmd(value)!;
  if (date.y !== today().y) return `${date.y}年${date.m}月${date.d}日`;
  // Two days ago and further back read as a date too.
  return `${date.m}月${date.d}日`;
}

/** Headings for grouped lists: 逾期 / 今天 / 明天 / 本周 / 之后 / 无日期. */
export function bucketOf(value: string | null): string {
  const delta = daysFromToday(value);
  if (delta === null) return "无日期";
  if (delta < 0) return "逾期";
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta <= 7) return "本周";
  return "之后";
}

export const BUCKET_ORDER = ["逾期", "今天", "明天", "本周", "之后", "无日期"];

/** Many days shown in the Upcoming view header, e.g. `2026年12月4日 周五`. */
export function longDate(value: string = todayString()): string {
  const d = parseYmd(value)!;
  return `${d.y}年${d.m}月${d.d}日 ${weekdayName(value)}`;
}

/** `HH:MM` for an optional due time. */
export function formatTime(time: string | null): string {
  return time ?? "";
}
