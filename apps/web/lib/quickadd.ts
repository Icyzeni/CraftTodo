/** Minimal Chinese natural-language quick-add parser.
 * Extracts from the tail of the input: due date, priority, labels.
 * Supported tokens:
 *   今天 / 明天 / 后天 / 大后天
 *   周一..周日 / 下周X
 *   12月8日 / 12-8 / 8号(今年内)
 *   P1..P4 / 优先级P2
 *   #工作 #深度工作  (labels by name)
 * Everything else is the task content.
 */

import { todayYmd, daysFromToday } from "./dates";

export interface ParsedQuickAdd {
  content: string;
  due_date: string | null;
  priority: number | null;
  labelNames: string[];
}

const WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
};

/** Parse "明天" / "后天" / "大后天" / "周一.." / "12月8日" / "12-8" → ymd or null. */
export function parseQuickAdd(raw: string): ParsedQuickAdd {
  let text = raw.trim();
  const result: ParsedQuickAdd = { content: "", due_date: null, priority: null, labelNames: [] };

  // Priority: P1..P4 anywhere.
  const prioMatch = text.match(/P([1-4])\b/);
  if (prioMatch) {
    result.priority = Number(prioMatch[1]);
    text = text.replace(prioMatch[0], " ").trim();
  }

  // Labels: #Name (Chinese/ASCII word chars).
  const labelRe = /#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;
  let m: RegExpExecArray | null;
  while ((m = labelRe.exec(text)) !== null) {
    result.labelNames.push(m[1]);
  }
  text = text.replace(labelRe, " ").trim();

  // Absolute dates: 12月8日 / 12-8 / 12/8
  const absMatch = text.match(/(\d{1,2})月(\d{1,2})日?/) ?? text.match(/(\d{1,2})[-/](\d{1,2})/);
  if (absMatch) {
    const month = Number(absMatch[1]);
    const day = Number(absMatch[2]);
    const now = new Date();
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(now.getFullYear(), month - 1, day);
      result.due_date = ymd(d);
      text = text.replace(absMatch[0], " ").trim();
    }
  }

  // Relative dates (anywhere in the string).
  if (!result.due_date) {
    const relMatch = text.match(/(今天|明天|后天|大后天)/);
    if (relMatch) {
      const offset = relMatch[1] === "今天" ? 0 : relMatch[1] === "明天" ? 1 : relMatch[1] === "后天" ? 2 : 3;
      const d = new Date();
      d.setDate(d.getDate() + offset);
      result.due_date = ymd(d);
      text = text.replace(relMatch[0], " ").trim();
    }
  }

  // Weekday: 周一 / 下周三
  if (!result.due_date) {
    const wdMatch = text.match(/(下周|周|星期)([一二三四五六日天])/);
    if (wdMatch) {
      const target = WEEKDAY_MAP[wdMatch[2]];
      if (target) {
        const d = new Date();
        const cur = d.getDay() === 0 ? 7 : d.getDay();
        let delta = target - cur;
        if (delta <= 0) delta += 7;
        if (wdMatch[1] === "下周") delta += 7;
        d.setDate(d.getDate() + delta);
        result.due_date = ymd(d);
        text = text.replace(wdMatch[0], " ").trim();
      }
    }
  }

  // Bare day number "8号" → this year.
  if (!result.due_date) {
    const dayMatch = text.match(/(\d{1,2})号/);
    if (dayMatch) {
      const day = Number(dayMatch[1]);
      if (day >= 1 && day <= 31) {
        const d = new Date();
        const base = new Date(d.getFullYear(), d.getMonth(), day);
        // If that day already passed this year, roll to next year.
        if (base.getTime() < new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) {
          base.setFullYear(d.getFullYear() + 1);
        }
        result.due_date = ymd(base);
        text = text.replace(dayMatch[0], " ").trim();
      }
    }
  }

  result.content = text.replace(/\s+/g, " ").trim();
  return result;
}

function ymd(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Human label for a parsed due date (for the hint chip). */
export function describeParsedDate(parsed: ParsedQuickAdd): string {
  if (!parsed.due_date) return "";
  const delta = daysFromToday(parsed.due_date);
  if (delta === null) return "";
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta === 2) return "后天";
  if (delta < 0) return `已延期 ${-delta} 天`;
  if (delta < 7) return `周${WEEKDAY_MAP[weekdayKey(new Date(parsed.due_date + "T00:00:00"))] ?? ""}`;
  return parsed.due_date;
}

function weekdayKey(d: Date): string {
  const map = ["日", "一", "二", "三", "四", "五", "六"];
  return map[d.getDay()];
}
