/** Date helpers, local-time only (no toISOString UTC drift). */

export function todayYmd(): string {
  const d = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysFromToday(ymd: string | null): number | null {
  if (!ymd) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

/** "今天" / "明天" / "昨天" / "MM月DD日" / "已延期 N 天". */
export function formatDue(due: string | null): string {
  if (!due) return "无日期";
  const delta = daysFromToday(due) ?? 0;
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta === -1) return "昨天";
  if (delta < 0) return `已延期 ${-delta} 天`;
  if (delta < 7) return `${["周日", "周一", "周二", "周三", "周四", "周五", "周六"][dueEnd(due)]}`;
  const [y, m, d] = due.split("-").map(Number);
  return `${m}月${d}日`;
}

function dueEnd(due: string): number {
  const [y, m, d] = due.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

/** Bucket name for the Today view: 逾期 / 今天 / 明天 / 本周 / 之后 / 无日期. */
export function bucketOf(due: string | null): string {
  if (!due) return "无日期";
  const delta = daysFromToday(due)!;
  if (delta < 0) return "逾期";
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta < 7) return "本周";
  return "之后";
}

export function weekdayName(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("zh-CN", {
    weekday: "long",
  });
}
