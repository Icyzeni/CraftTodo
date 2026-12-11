/**
 * Todoist's Quick Add: one line of text becomes a task with a due date,
 * a priority, a project and labels.
 *
 *   "明天下午3点 交周报 !! @工作 #生活"
 *   → content "交周报", due 明天 15:00, priority 2, label 工作, project 生活
 *
 * Supported: 今天/明天/后天/大后天, 下周X/周X, N天后, M月D日,
 * 上午/下午/晚上/早上 H点(半)，HH:MM, !!!/!!/! or 优先级1-4,
 * @label, #项目, 每天/每周/每月/每N天(周/月) 重复.
 */

import type { Project } from "./types";
import { shiftDays, today, todayString, weekdayIndex, ymdToString } from "./dates";

export interface ParsedQuickAdd {
  content: string;
  due_date: string | null;
  due_time: string | null;
  priority: number;
  labels: string[];
  project_id: string | null;
  recurrence: string | null;
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function cnNumber(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  if (!text) return null;
  // 十, 十一, 十二, 二十, 二十三
  if (text === "十") return 10;
  if (text.startsWith("十")) {
    const rest = CN_DIGITS[text.slice(1)];
    return rest === undefined ? null : 10 + rest;
  }
  if (text.length === 2 && text[1] === "十") {
    const tens = CN_DIGITS[text[0]];
    return tens === undefined ? null : tens * 10;
  }
  if (text.length === 3 && text[1] === "十") {
    const tens = CN_DIGITS[text[0]];
    const ones = CN_DIGITS[text[2]];
    if (tens === undefined || ones === undefined) return null;
    return tens * 10 + ones;
  }
  return CN_DIGITS[text] ?? null;
}

/** The next occurrence of a Monday-based weekday, never today. */
function nextWeekday(target: number, allowToday = false): string {
  const base = todayString();
  const current = weekdayIndex(base);
  let delta = (target - current + 7) % 7;
  if (delta === 0 && !allowToday) delta = 7;
  return shiftDays(delta);
}

const WEEKDAY_PATTERN: Record<string, number> = {
  一: 0,
  二: 1,
  三: 2,
  四: 3,
  五: 4,
  六: 5,
  日: 6,
  天: 6,
};

const PRIORITY_WORDS: Record<string, number> = {
  高: 2,
  中: 3,
  低: 4,
  紧急: 1,
};

export function parseQuickAdd(
  input: string,
  projects: Project[],
): ParsedQuickAdd {
  let text = ` ${input} `;
  let due_date: string | null = null;
  let due_time: string | null = null;
  let priority = 4;
  const labels: string[] = [];
  let project_id: string | null = null;

  const take = (pattern: RegExp, apply: (m: RegExpExecArray) => void) => {
    const m = pattern.exec(text);
    if (!m) return false;
    apply(m);
    text = text.slice(0, m.index) + " " + text.slice(m.index + m[0].length);
    return true;
  };

  // A time first, so "明天下午3点" leaves "明天下午" for the date rules.
  take(
    /(上午|下午|晚上|早上|中午)?\s?([0-9]{1,2}|[一二三四五六七八九十]{1,3})[:：点时](半|[0-9]{2})?/,
    (m) => {
      let hour = cnNumber(m[2]) ?? 0;
      const half = m[3] === "半" ? 30 : m[3] ? Number(m[3]) : 0;
      if ((m[1] === "下午" || m[1] === "晚上") && hour < 12) hour += 12;
      if (m[1] === "中午" && hour < 11) hour += 12;
      if (!m[1] && hour < 6) hour += 12; // "3点" reads as the afternoon
      due_time = `${hour < 10 ? "0" : ""}${hour}:${half === 0 ? "00" : `${half}`}`;
    },
  );

  // Relative days.
  if (!due_date) {
    take(/(大后天|后天|明天|今天)/, (m) => {
      const map: Record<string, number> = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 };
      due_date = shiftDays(map[m[1]]);
    });
  }
  if (!due_date) {
    take(/([0-9]{1,2})\s?天(?:以)?后/, (m) => {
      due_date = shiftDays(Number(m[1]));
    });
  }
  // Next week's weekday, or this week's coming one.
  if (!due_date) {
    take(/(下)?(?:周|星期|礼拜)([一二三四五六日天])/, (m) => {
      const target = WEEKDAY_PATTERN[m[2]];
      due_date = m[1] ? shiftDays(((target - weekdayIndex(todayString()) + 7) % 7) + 7) : nextWeekday(target);
    });
  }
  if (!due_date) {
    take(/([0-9]{1,2})\s?月([0-9]{1,2})\s?[日号]/, (m) => {
      const now = today();
      let year = now.y;
      let month = Number(m[1]);
      const day = Number(m[2]);
      if (month < now.m || (month === now.m && day < now.d)) year += 1;
      due_date = ymdToString({ y: year, m: month, d: day });
    });
  }
  if (!due_date && (text.includes("今天") || text.includes("明天"))) {
    due_date = text.includes("今天") ? shiftDays(0) : shiftDays(1);
  }
  if (due_time && !due_date) due_date = todayString();

  // Recurrence: 每天/每日, 每周(含每周一), 每月, 每N天/周/月.
  let recurrence: string | null = null;
  take(/每([0-9]{1,3})\s?天/, (m) => {
    recurrence = `every_${m[1]}_days`;
  });
  take(/每([0-9]{1,3})\s?周/, (m) => {
    recurrence = `every_${m[1]}_weeks`;
  });
  take(/每([0-9]{1,3})\s?月/, (m) => {
    recurrence = `every_${m[1]}_months`;
  });
  take(/(每天|每日)/, () => {
    recurrence = "daily";
  });
  take(/每周/, () => {
    recurrence = "weekly";
  });
  take(/每月/, () => {
    recurrence = "monthly";
  });

  // Priority: !!! !! ! or p1..p4 or 优先级N.
  take(/(?:^|\s)(!{1,3})(?=\s|$)/, (m) => {
    priority = 4 - m[1].length;
  });
  if (priority === 4) {
    take(/(?:^|\s)(?:p|P)([1-4])(?=\s|$)/, (m) => {
      priority = Number(m[1]);
    });
  }
  if (priority === 4) {
    take(/优先级\s?([1-4一二三四])/, (m) => {
      const n = /^\d$/.test(m[1]) ? Number(m[1]) : cnNumber(m[1]) ?? 4;
      priority = Math.min(4, Math.max(1, n));
    });
  }

  // Labels and projects.
  let match: RegExpExecArray | null;
  const labelPattern = /(?:^|\s)@([^\s@#]+)/g;
  while ((match = labelPattern.exec(text))) {
    labels.push(match[1]);
  }
  text = text.replace(labelPattern, " ");

  const projectPattern = /(?:^|\s)#([^\s@#]+)/g;
  const projectNames: string[] = [];
  while ((match = projectPattern.exec(text))) {
    projectNames.push(match[1]);
  }
  text = text.replace(projectPattern, " ");
  if (projectNames.length) {
    const wanted = projectNames[projectNames.length - 1];
    const project =
      projects.find((p) => p.name === wanted) ??
      projects.find((p) => p.name.includes(wanted));
    project_id = project ? project.id : null;
    if (!project) labels.push(wanted);
  }

  // Trailing "!!"-style words without a space are caught here too.
  text = text
    .replace(/(?:^|\s)(?:优先级)?(紧急|高|中|低)(?=\s|$)/, (all, word: string) => {
      priority = Math.min(priority, PRIORITY_WORDS[word] ?? 4);
      return " ";
    })
    .replace(/\s{2,}/g, " ");

  return {
    content: text.trim(),
    due_date,
    due_time,
    priority,
    labels,
    project_id,
    recurrence,
  };
}
