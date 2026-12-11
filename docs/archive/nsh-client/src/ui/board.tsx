/** The main pane: header, Quick Add, and the grouped task list for a view. */

import { computed, effect, Scroll, signal, Text, View } from "nsh";
import type { ViewRef } from "nsh";
import { Input } from "nsh/base";
import { bucketOf, formatDue, longDate, parseYmd, today, todayString, weekdayName, ymdToString } from "../dates";
import { parseQuickAdd } from "../quickadd";
import {
  activity,
  bulkComplete,
  bulkDelete,
  bulkMove,
  clearSelection,
  createTask,
  error,
  filters,
  labels,
  loadActivity,
  loadStats,
  moveTask,
  moveTaskToColumn,
  projects,
  reparentTask,
  search,
  selectAllVisible,
  selectTask,
  selectMode,
  selectedIds,
  stats,
  statsRange,
  tasks,
  toggleTask,
  transition,
  view,
  visibleTasks,
} from "../store";
import type { ActivityEntry, ProductivityStats, Project, Task } from "../types";
import { PRIORITY_COLORS } from "../types";
import { Dot, Icon } from "./bits";
import { C, FONT, dark } from "./palette";
import { TaskRow } from "./task-row";

/** Shared drag state for the board's reorderable rows. */
const draggingId = signal<string | null>(null);
const dropBeforeId = signal<string | null>(null);
const dropAtEnd = signal(false);
const dropParentId = signal<string | null>(null);
const dragMoved = signal(false);
const rowGeometry = signal<{ id: string; top: number; bottom: number; left: number; width: number }[]>([]);
const rowRefs = new Map<string, ViewRef>();

export function Board() {
  const title = computed(() => {
    const v = view();
    switch (v.kind) {
      case "inbox":
        return "收件箱";
      case "today":
        return "今天";
      case "upcoming":
        return "即将到来";
      case "calendar":
        return "日历";
      case "kanban":
        return "看板";
      case "all":
        return "全部任务";
      case "project":
        return projects().find((p) => p.id === v.id)?.name ?? "项目";
      case "label":
        return `@${v.name}`;
      case "filter":
        return filters().find((f) => f.id === v.id)?.name ?? "过滤器";
      case "stats":
        return "统计";
    }
  });

  const accent = computed(() => {
    const v = view();
    if (v.kind === "project") {
      const p = projects().find((x) => x.id === v.id);
      return p ? colorOf(p.color) : "#808080";
    }
    switch (v.kind) {
      case "today":
        return "#058527";
      case "upcoming":
        return "#692fc2";
      case "inbox":
        return "#246fe0";
      default:
        return C.muted;
    }
  });

  const projectForAdd = computed<string | undefined>(() => {
    const v = view();
    if (v.kind === "project") return v.id;
    if (v.kind === "inbox") return projects().find((p) => p.is_inbox)?.id;
    return undefined;
  });

  const subtitle = computed(() => {
    const v = view();
    if (v.kind === "today" || v.kind === "upcoming") return longDate();
    const open = visibleTasks().filter((t) => !t.completed).length;
    return `${open} 个待办`;
  });

  // Load the activity feed whenever a project is on screen.
  effect(() => {
    const v = view();
    loadActivity(v.kind === "project" ? v.id : null);
  });

  // Load productivity stats when the stats view is shown or the range changes.
  effect(() => {
    const v = view();
    if (v.kind === "stats") {
      void loadStats();
    }
  });

  return (
    <View style={{ flex: 1, height: "100%", backgroundColor: C.bg }}>
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 44,
          paddingTop: 22,
          paddingBottom: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "column", flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <If when={view().kind === "project"}>
              <Dot color={accent()} size={11} />
            </If>
            <Text style={{ fontSize: 20, fontWeight: 700, color: C.text, fontFamily: FONT }}>
              {title()}
            </Text>
          </View>
          <Text style={{ fontSize: 13, color: C.muted, fontFamily: FONT }}>{subtitle()}</Text>
        </View>

        <If when={selectMode()}>
          <View
            role="button"
            accessibilityLabel="全选"
            onPress={selectAllVisible}
            hoverStyle={{ opacity: 0.85 }}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: selectedIds().size > 0 ? C.accent : C.btnBg,
            }}
          >
            <Text style={{ fontSize: 12, color: selectedIds().size > 0 ? "#ffffff" : C.text, fontFamily: FONT, fontWeight: 500 }}>
              全选
            </Text>
          </View>
        </If>

          <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            width: 220,
            paddingHorizontal: 9,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: C.hover,
          }}
        >
          <Icon glyph="⌕" size={13} />
          <Input
            value={search()}
            placeholder="搜索任务"
            accessibilityLabel="搜索任务"
            onChange={({ value }) => search.set(value)}
            style={{ flex: 1, fontSize: 12.5, color: C.text, fontFamily: FONT, paddingVertical: 1 }}
          />
        </View>

        <TextButton label="⋯" accessibilityLabel="视图选项" />
      </View>

      {/* Sync progress: a hairline that appears while a request is in flight. */}
      <View
        style={{
          height: 2,
          marginHorizontal: 44,
          backgroundColor: transition() > 0 ? accent() : "transparent",
          borderRadius: 1,
          opacity: transition() > 0 ? 0.5 : 0,
          transitionProperty: "background-color, opacity",
          transitionDuration: 180,
        }}
      />

      <If when={error() !== null}>
        <View
          style={{
            marginHorizontal: 44,
            marginTop: 8,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 7,
            backgroundColor: C.accentSoft,
          }}
        >
          <Text style={{ fontSize: 12, color: C.danger, fontFamily: FONT }}>{error() ?? ""}</Text>
        </View>
      </If>

      <Scroll
        style={{ flex: 1 }}
        contentStyle={{ paddingHorizontal: 34, paddingTop: 8, paddingBottom: 80 }}
      >
        <If when={view().kind === "stats"}>
          <StatsView />
        </If>
        <If when={view().kind !== "stats" && view().kind !== "kanban"}>
          <QuickAdd projectId={projectForAdd()} accent={accent()} />
        </If>
        <If when={view().kind !== "stats"}>
          <TaskGroups />
        </If>
        <If when={view().kind === "project"}>
          <CompletedSection projectId={(view() as { id: string }).id} />
        </If>
        <If when={view().kind === "project"}>
          <ActivityPanel projectId={view().kind === "project" ? (view() as { id: string }).id : ""} />
        </If>
      </Scroll>

      <If when={selectMode()}>
        <BulkBar />
      </If>
    </View>
  );
}

function colorOf(name: string): string {
  const map: Record<string, string> = {
    grey: "#b8b8b8",
    charcoal: "#808080",
    red: "#db4035",
    orange: "#ff9933",
    yellow: "#fad000",
    green: "#299438",
    teal: "#14aaf5",
    blue: "#4073ff",
    purple: "#884dff",
    pink: "#e05194",
  };
  return map[name] ?? name;
}

/** Whether the current view lists tasks in a user-chosen order (draggable). */
function canDrag(): boolean {
  const v = view();
  return v.kind === "project" || v.kind === "label";
}

/** The project tasks reorder within (the dragged task's own project in label views). */
function dragProjectId(taskId: string): string | undefined {
  const v = view();
  if (v.kind === "project") return v.id;
  if (v.kind === "label") return tasks().find((t) => t.id === taskId)?.project_id;
  return undefined;
}

/**
 * Groups the current view: by due-date bucket for Today, by day for Upcoming,
 * and flat everywhere else.
 */
function TaskGroups() {
  return (
    <View style={{ flexDirection: "column" }}>
      <If when={view().kind === "calendar"}>
        <CalendarView />
      </If>

      <If when={view().kind === "kanban"}>
        <KanbanView />
      </If>

      <If when={view().kind === "today" || view().kind === "inbox"}>
        <View style={{ flexDirection: "column" }}>
          <Each of={bucketNames()} key="index">
            {(bucket) => (
              <View style={{ flexDirection: "column" }}>
                <BucketHeader name={bucket()} />
                <Each of={bucketsForCurrentView()[bucket()] ?? []} key={(t) => t.id}>
                  {(task) => <TaskRow task={task()} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={view().kind === "all"}>
        <AllTasksView />
      </If>

      <If when={view().kind === "upcoming"}>
        <View style={{ flexDirection: "column" }}>
          <Each of={upcomingDays()} key="index">
            {(day) => (
              <View style={{ flexDirection: "column" }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: C.text,
                    fontFamily: FONT,
                    marginTop: 12,
                    marginBottom: 4,
                  }}
                >
                  {longDate(day())}
                </Text>
                <Each of={tasksOnDay(day())} key={(t) => t.id}>
                  {(task) => <TaskRow task={task()} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={canDrag() || view().kind === "filter"}>
        <DraggableList
          tasks={visibleTasks().filter((t) => !t.completed)}
          draggable={canDrag()}
        />
      </If>

      <If
        when={
          view().kind !== "calendar" &&
          view().kind !== "kanban" &&
          visibleTasks().filter((t) => !t.completed).length === 0 &&
          search() === ""
        }
      >
        <EmptyState kind={view().kind} />
      </If>
    </View>
  );
}

/** Todoist's collapsible "Completed (N)" footer on the project view. */
function CompletedSection(props: { projectId: string }) {
  const show = signal(false);
  const items = computed(() =>
    tasks().filter((t) => t.project_id === props.projectId && t.completed),
  );

  return (
    <View style={{ marginTop: 16 }}>
      <View
        role="button"
        accessibilityLabel={`已完成 ${items().length} 项`}
        onPress={() => show.update((v) => !v)}
        hoverStyle={{ opacity: 0.7 }}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6, paddingHorizontal: 4 }}
      >
        <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>
          {show() ? "▾" : "▸"} 已完成 ({items().length})
        </Text>
      </View>
      <If when={show() && items().length > 0}>
        <View style={{ flexDirection: "column" }}>
          <Each of={items()} key={(t) => t.id}>
            {(task) => (
              <View
                role="button"
                onPress={() => selectTask(task().id)}
                hoverStyle={{ backgroundColor: C.hover }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingVertical: 5,
                  paddingHorizontal: 4,
                  borderRadius: 6,
                }}
              >
                <View
                  style={{
                    width: 15,
                    height: 15,
                    borderRadius: 8,
                    backgroundColor: C.accent,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 10, color: "#ffffff", fontFamily: FONT, fontWeight: 700 }}>✓</Text>
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    color: C.done,
                    fontFamily: FONT,
                    textDecorationLine: "line-through",
                    textDecorationColor: C.done,
                  }}
                >
                  {task().content}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/** One open task per project, in project order (Todoist's "All tasks" grouping). */
function AllTasksView() {
  const groups = computed<Record<string, Task[]>>(() => {
    const map: Record<string, Task[]> = {};
    for (const task of visibleTasks()) {
      if (task.completed || task.parent_id !== null) continue;
      (map[task.project_id] ?? (map[task.project_id] = [])).push(task);
    }
    return map;
  });

  return (
    <View style={{ flexDirection: "column" }}>
      <Each of={projects()} key={(p) => p.id}>
        {(project) => (
          <If when={(groups()[project().id] ?? []).length > 0}>
            <View style={{ flexDirection: "column" }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 12,
                  marginBottom: 4,
                }}
              >
                <Dot color={colorOf(project().color)} size={9} />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: C.text,
                    fontFamily: FONT,
                  }}
                >
                  {project().name}
                </Text>
                <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                  {String((groups()[project().id] ?? []).length)}
                </Text>
              </View>
              <Each of={groups()[project().id] ?? []} key={(t) => t.id}>
                {(task) => <TaskRow task={task()} />}
              </Each>
            </View>
          </If>
        )}
      </Each>
    </View>
  );
}

/** The month the calendar shows; kept while switching views. */
const calendarMonth = signal<{ y: number; m: number }>(today());

/** The day whose task list is shown under the calendar grid (null = none). */
const calendarDay = signal<string | null>(null);

/** 42 cells (6 weeks × 7 days) covering the month, as YYYY-MM-DD strings. */
function monthCells(year: number, month: number): string[] {
  const first = new Date(year, month - 1, 1);
  // Monday-based offset: pull the 1st back to the start of its week.
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month - 1, 1 - lead);
  const cells: string[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push(ymdToString({ y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }));
  }
  return cells;
}

function shiftMonth(month: { y: number; m: number }, delta: number): { y: number; m: number } {
  const d = new Date(month.y, month.m - 1 + delta, 1);
  return { y: d.getFullYear(), m: d.getMonth() + 1 };
}

/** A calendar day heading without the year: "12月5日 周六". */
function dayTitle(value: string): string {
  const d = parseYmd(value)!;
  return `${d.m}月${d.d}日 ${weekdayName(value)}`;
}

/** One month grid: navigation, day cells with task pills, and a day list. */
function CalendarView() {
  const title = computed(() => {
    const m = calendarMonth();
    return `${m.y}年${String(m.m).padStart(2, "0")}月`;
  });

  const cells = computed(() => monthCells(calendarMonth().y, calendarMonth().m));

  const tasksByDay = computed<Record<string, Task[]>>(() => {
    const map: Record<string, Task[]> = {};
    for (const task of tasks()) {
      if (!task.due_date) continue;
      (map[task.due_date] ?? (map[task.due_date] = [])).push(task);
    }
    return map;
  });

  return (
    <View style={{ flexDirection: "column" }}>
      {/* Month navigation */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingVertical: 8,
        }}
      >
        <NavButton label="←" onPress={() => calendarMonth.set(shiftMonth(calendarMonth(), -1))} />
        <Text style={{ fontSize: 16, fontWeight: 700, color: C.text, fontFamily: FONT }}>
          {title()}
        </Text>
        <NavButton label="→" onPress={() => calendarMonth.set(shiftMonth(calendarMonth(), 1))} />
      </View>

      {/* Weekday header */}
      <View style={{ flexDirection: "row", paddingBottom: 6 }}>
        <Each of={["一", "二", "三", "四", "五", "六", "日"]} key="index">
          {(w) => (
            <Text
              style={{
                width: "14.28%",
                fontSize: 11,
                color: C.muted,
                fontFamily: FONT,
                textAlign: "center",
              }}
            >
              {w()}
            </Text>
          )}
        </Each>
      </View>

      {/* Day cells */}
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Each of={cells()} key={(d) => d}>
          {(day) => (
            <CalendarCell
              day={day()}
              tasks={tasksByDay()[day()] ?? []}
              selected={calendarDay() === day()}
              onPress={() =>
                calendarDay.update((d) => (d === day() ? null : day()))
              }
            />
          )}
        </Each>
      </View>

      {/* The selected day's tasks, as a list under the grid. */}
      <If when={calendarDay() !== null}>
        <View style={{ flexDirection: "column", marginTop: 16 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <View
              role="button"
              accessibilityLabel="返回"
              onPress={() => calendarDay.set(null)}
              hoverStyle={{ opacity: 0.7 }}
              style={{
                width: 26,
                height: 26,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 6,
              }}
            >
              <Text style={{ fontSize: 14, color: C.muted, fontFamily: FONT }}>←</Text>
            </View>
            <Text style={{ fontSize: 14, fontWeight: 600, color: C.text, fontFamily: FONT }}>
              {dayTitle(calendarDay()!)}
            </Text>
          </View>
          <Each of={tasksByDay()[calendarDay()!] ?? []} key={(t) => t.id}>
            {(task) => <TaskRow task={task()} />}
          </Each>
          <If when={(tasksByDay()[calendarDay()!] ?? []).length === 0}>
            <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 8 }}>
              这一天没有任务
            </Text>
          </If>
        </View>
      </If>

      {/* A quiet hint when the whole month is empty. */}
      <If
        when={
          calendarDay() === null &&
          cells().every((d) => (tasksByDay()[d] ?? []).length === 0)
        }
      >
        <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 16, textAlign: "center" }}>
          本月暂无任务
        </Text>
      </If>
    </View>
  );
}

function NavButton(props: { label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label === "←" ? "上个月" : "下个月"}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.hover }}
      style={{
        width: 32,
        height: 28,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
      }}
    >
      <Text style={{ fontSize: 15, color: C.text, fontFamily: FONT }}>{props.label}</Text>
    </View>
  );
}

/** One calendar cell: the date number plus up to three task pills. */
function CalendarCell(props: {
  day: string;
  tasks: Task[];
  selected: boolean;
  onPress: () => void;
}) {
  const inMonth = parseYmd(props.day)?.m === calendarMonth().m;
  const isToday = props.day === todayString();
  const shown = props.tasks.slice(0, 3);
  const extra = props.tasks.length - shown.length;

  return (
    <View
      role="button"
      accessibilityLabel={`${props.day}，${props.tasks.length} 个任务`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.hover }}
      style={{
        width: "14.28%",
        minHeight: 92,
        padding: 4,
        borderRadius: 8,
        backgroundColor: props.selected ? C.selected : "transparent",
        borderWidth: isToday || props.selected ? 1.5 : 0,
        borderColor: isToday ? C.accent : C.accentSoft,
        flexDirection: "column",
        gap: 2,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: isToday ? 700 : 400,
          color: isToday ? C.accent : inMonth ? C.text : C.faint,
          fontFamily: FONT,
        }}
      >
        {Number(parseYmd(props.day)!.d)}
      </Text>
      <Each of={shown} key={(t) => t.id}>
        {(task) => (
          <View
            style={{
              paddingHorizontal: 4,
              paddingVertical: 1,
              borderRadius: 4,
              borderLeftWidth: 2,
              borderColor: PRIORITY_COLORS[task().priority] ?? "#9aa0a6",
              backgroundColor: task().completed ? C.surfaceAlt : C.hover,
            }}
          >
            <Text
              style={{
                fontSize: 10,
                color: task().completed ? C.done : C.text,
                fontFamily: FONT,
                numberOfLines: 1,
                textDecorationLine: task().completed ? "line-through" : "none",
              }}
            >
              {task().content}
            </Text>
          </View>
        )}
      </Each>
      <If when={extra > 0}>
        <Text style={{ fontSize: 10, color: C.muted, fontFamily: FONT }}>+{extra} 更多</Text>
      </If>
    </View>
  );
}

// ------------------------------------------------------------ kanban

type KanbanColumn = "todo" | "doing" | "done";

const KANBAN_COLUMNS: { id: KanbanColumn; label: string }[] = [
  { id: "todo", label: "待办" },
  { id: "doing", label: "进行中" },
  { id: "done", label: "已完成" },
];

/** Shared drag state for the kanban board's columns and cards. */
const kDraggingId = signal<string | null>(null);
const kDropColumn = signal<KanbanColumn | null>(null);
const kDropBeforeId = signal<string | null>(null);
const kDragMoved = signal(false);
const kCardRefs = new Map<string, ViewRef>();
const kColumnRefs = new Map<KanbanColumn, ViewRef>();
const kGeometry = signal<{ id: string; column: KanbanColumn; top: number; bottom: number }[]>([]);

/** Which column a task reads as: done when completed, dated = in progress. */
function columnOf(task: Task): KanbanColumn {
  if (task.completed) return "done";
  return task.due_date !== null ? "doing" : "todo";
}

/** Three draggable columns: 待办 / 进行中 / 已完成. */
function KanbanView() {
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <Each of={KANBAN_COLUMNS} key={(c) => c.id}>
        {(column) => (
          <KanbanColumnBody
            column={column().id}
            label={column().label}
            tasks={tasks().filter((t) => columnOf(t) === column().id)}
          />
        )}
      </Each>
    </View>
  );
}

function KanbanColumnBody(props: { column: KanbanColumn; label: string; tasks: Task[] }) {
  const columnTasks = computed(() => tasks().filter((t) => columnOf(t) === props.column));

  return (
    <View
      ref={(node: ViewRef | null) => {
        if (node) kColumnRefs.set(props.column, node);
        else kColumnRefs.delete(props.column);
      }}
      style={{
        width: "32.5%",
        flexShrink: 0,
        minHeight: 200,
        borderRadius: 10,
        backgroundColor: C.hover,
        padding: 8,
        borderWidth: kDropColumn() === props.column ? 2 : 0,
        borderColor: kDropColumn() === props.column ? C.accent : "transparent",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingVertical: 4,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: 700, color: C.text, fontFamily: FONT }}>
          {props.label}
        </Text>
        <View
          style={{
            backgroundColor: C.chipBg,
            borderRadius: 10,
            paddingHorizontal: 7,
          }}
        >
          <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
            {String(columnTasks().length)}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "column", gap: 6, marginTop: 6 }}>
        <If when={kDropColumn() === props.column && kDropBeforeId() === null}>
          <View
            style={{
              height: 2.5,
              backgroundColor: C.accent,
              borderRadius: 1,
              marginBottom: 2,
            }}
          />
        </If>
        <Each of={columnTasks()} key={(t) => t.id}>
          {(task) => (
            <View style={{ flexDirection: "column" }}>
              <If when={kDropBeforeId() === task().id}>
                <View
                  style={{
                    height: 2.5,
                    backgroundColor: C.accent,
                    borderRadius: 1,
                    marginVertical: 1,
                  }}
                />
              </If>
              <KanbanCard
                task={task()}
                dragging={kDraggingId() === task().id}
                onDragStart={(id) => startKanbanDrag(id)}
                onDragMove={onKanbanDragMove}
                onDragEnd={onKanbanDragEnd}
              />
            </View>
          )}
        </Each>
        <If when={columnTasks().length === 0}>
          <Text style={{ fontSize: 11.5, color: C.faint, fontFamily: FONT, paddingVertical: 10, textAlign: "center" }}>
            拖拽任务到这里
          </Text>
        </If>
      </View>
    </View>
  );
}

/** A kanban card: content, priority colour, and the drag grip. */
function KanbanCard(props: {
  task: Task;
  dragging: boolean;
  onDragStart: (id: string) => void;
  onDragMove: (x: number, y: number) => void;
  onDragEnd: () => void;
}) {
  const due = props.task.due_date ? formatDue(props.task.due_date) : "";

  return (
    <View
      testID={`kanban-card-${props.task.id}`}
      ref={(node: ViewRef | null) => {
        if (node) kCardRefs.set(props.task.id, node);
        else kCardRefs.delete(props.task.id);
      }}
      onTouchStart={(e) => {
        e.stopPropagation();
        props.onDragStart(props.task.id);
      }}
      onTouchMove={(e) => {
        const t = e.touches[0] ?? e.changedTouches[0];
        if (t) props.onDragMove(t.pageX, t.pageY);
      }}
      onTouchEnd={(e) => {
        e.stopPropagation();
        props.onDragEnd();
      }}
      onTouchCancel={() => props.onDragEnd()}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: C.bg,
        borderWidth: 1,
        borderColor: C.border,
        borderLeftWidth: 3,
        borderLeftColor: PRIORITY_COLORS[props.task.priority] ?? "#9aa0a6",
        opacity: props.dragging ? 0.45 : 1,
      }}
    >
      <View style={{ flexDirection: "column", gap: 4 }}>
        <Text
          style={{
            fontSize: 13,
            color: props.task.completed ? C.done : C.text,
            fontFamily: FONT,
            textDecorationLine: props.task.completed ? "line-through" : "none",
          }}
        >
          {props.task.content}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {due ? (
            <Text style={{ fontSize: 10.5, color: C.muted, fontFamily: FONT }}>{due}</Text>
          ) : null}
          <Text style={{ flex: 1 }} />
          <Text style={{ fontSize: 11, color: C.faint, fontFamily: FONT }}>⋮⋮</Text>
        </View>
      </View>
    </View>
  );
}

/** Measures columns and cards once, when a drag starts. */
async function startKanbanDrag(taskId: string) {
  kDraggingId.set(taskId);
  kDropColumn.set(null);
  kDropBeforeId.set(null);
  kDragMoved.set(false);

  const measured = await Promise.all(
    [...kColumnRefs.entries()].map(async ([column, ref]) => {
      const box = await ref.measure();
      if (!box) return { column, x0: 0, x1: 0 };
      return {
        column,
        x0: box.pagePosition.x,
        x1: box.pagePosition.x + box.bounds.size.width,
      };
    }),
  );
  const columns = measured.filter((m): m is { column: KanbanColumn; x0: number; x1: number } => m.x1 > m.x0);

  const cards = await Promise.all(
    [...kCardRefs.entries()].map(async ([id, ref]) => {
      const box = await ref.measure();
      if (!box) return null;
      const task = tasks().find((t) => t.id === id);
      if (!task) return null;
      return {
        id,
        column: columnOf(task),
        top: box.pagePosition.y,
        bottom: box.pagePosition.y + box.bounds.size.height,
      };
    }),
  );
  kGeometry.set(cards.filter((c): c is NonNullable<typeof c> => c !== null));
  // Column bounds travel with the geometry so onDragMove needs no ref lookups.
  kColumnBounds.set(columns);
}

/** Column x-ranges, refreshed alongside the card geometry at drag start. */
const kColumnBounds = signal<{ column: KanbanColumn; x0: number; x1: number }[]>([]);

/** Finds the column and card the pointer is over; highlights both. */
function onKanbanDragMove(x: number, y: number) {
  kDragMoved.set(true);
  const bounds = kColumnBounds();
  const column = bounds.find((b) => x >= b.x0 && x <= b.x1)?.column ?? null;
  if (!column) return;

  const geo = kGeometry().filter((g) => g.column === column);
  let before: string | null = null;
  for (const g of geo) {
    if (y < g.top) {
      before = g.id;
      break;
    }
    if (y <= g.bottom) {
      before = y - g.top < g.bottom - y ? g.id : null;
      break;
    }
  }
  kDropColumn.set(column);
  kDropBeforeId.set(before);
}

/** Completes/uncompletes on a Done drop, reorders otherwise. */
function onKanbanDragEnd() {
  const id = kDraggingId();
  const target = kDropColumn();
  const before = kDropBeforeId();
  const task = id ? tasks().find((t) => t.id === id) : undefined;
  kDraggingId.set(null);
  kDropColumn.set(null);
  kDropBeforeId.set(null);
  if (!id || !task || !target || !kDragMoved()) return;

  const source = columnOf(task);
  if (target === "done" && source !== "done") {
    void toggleTask(id);
    return;
  }
  if (target !== "done" && source === "done") {
    void toggleTask(id);
    return;
  }
  if (target !== source) {
    // 待办 ⇄ 进行中 is a due-date change, not just a reorder: without it
    // the task snaps back to its old column on the next snapshot.
    if (target === "todo" || target === "doing") {
      void moveTaskToColumn(id, target, before);
    } else {
      void moveTask(id, task.project_id, before);
    }
  }
}

/** A flat, reorderable list: project and label views (not date-sorted ones). */
function DraggableList(props: { tasks: Task[]; draggable: boolean }) {
  const registerRef = (id: string, ref: ViewRef | null) => {
    if (ref) rowRefs.set(id, ref);
    else rowRefs.delete(id);
  };

  // Only one list is mounted at a time: drop every ref when it goes away.
  effect(() => {
    return () => {
      rowRefs.clear();
    };
  });

  return (
    <View style={{ flexDirection: "column", marginTop: 4 }}>
      <Each of={props.tasks} key={(t) => t.id}>
        {(task) => (
          <View style={{ flexDirection: "column" }}>
            {/* Drop indicator: a line where the dragged task will land. */}
            <If when={dropBeforeId() === task().id}>
              <View
                style={{
                  height: 2.5,
                  backgroundColor: C.accent,
                  borderRadius: 1,
                  marginVertical: 1,
                }}
              />
            </If>
            <TaskRow
              task={task()}
              draggable={props.draggable}
              selectMode={selectMode()}
              highlight={dropParentId() === task().id}
              registerRef={registerRef}
              onDragStart={(id) => startDrag(id)}
              onDragMove={onDragMove}
              onDragEnd={onDragEnd}
            />
          </View>
        )}
      </Each>
      <If when={dropAtEnd()}>
        <View
          style={{
            height: 2.5,
            backgroundColor: C.accent,
            borderRadius: 1,
            marginVertical: 1,
            marginBottom: 4,
          }}
        />
      </If>
    </View>
  );
}

/** Measures every registered row (top-level + subtasks) once, when a drag starts. */
async function startDrag(taskId: string) {
  draggingId.set(taskId);
  dropBeforeId.set(null);
  dropAtEnd.set(false);
  dropParentId.set(null);
  dragMoved.set(false);
  const measured = await Promise.all(
    Array.from(rowRefs.entries()).map(async ([id, ref]) => {
      const m = await ref.measure();
      if (!m) return null;
      return {
        id,
        top: m.pagePosition.y,
        bottom: m.pagePosition.y + m.bounds.size.height,
        left: m.pagePosition.x,
        width: m.bounds.size.width,
      };
    }),
  );
  rowGeometry.set(
    measured
      .filter((g): g is { id: string; top: number; bottom: number; left: number; width: number } => g !== null)
      .sort((a, b) => a.top - b.top),
  );
}

/** Finds the hovered row, then splits it into left / middle / right zones. */
function onDragMove(y: number, x?: number) {
  dragMoved.set(true);
  const geo = rowGeometry();
  if (!geo.length) return;
  dropBeforeId.set(null);
  dropAtEnd.set(false);
  dropParentId.set(null);

  // Last row whose vertical span contains y.
  let hover: (typeof geo)[number] | null = null;
  for (const g of geo) {
    if (y >= g.top && y <= g.bottom) hover = g;
  }
  if (!hover) {
    if (y > geo[geo.length - 1].bottom) dropAtEnd.set(true);
    else if (y < geo[0].top) dropBeforeId.set(geo[0].id);
    return;
  }

  const idx = geo.indexOf(hover);
  if (x === undefined) {
    // No horizontal info: fall back to top/bottom half (sibling before/after).
    const mid = (hover.top + hover.bottom) / 2;
    if (y < mid) dropBeforeId.set(hover.id);
    else if (idx === geo.length - 1) dropAtEnd.set(true);
    else dropBeforeId.set(geo[idx + 1].id);
    return;
  }

  const W = hover.width > 0 ? hover.width : 1200;
  const rel = x - hover.left;
  if (rel < W * 0.35) {
    dropBeforeId.set(hover.id);
  } else if (rel > W * 0.65) {
    if (idx === geo.length - 1) dropAtEnd.set(true);
    else dropBeforeId.set(geo[idx + 1].id);
  } else {
    dropParentId.set(hover.id);
  }
}

/** Persists the new order (reparent or reorder), then clears visuals. */
function onDragEnd() {
  const id = draggingId();
  const parent = dropParentId();
  const before = dropBeforeId();
  const atEnd = dropAtEnd();
  const projectId = id ? dragProjectId(id) : undefined;
  draggingId.set(null);
  dropBeforeId.set(null);
  dropAtEnd.set(false);
  dropParentId.set(null);
  if (id && dragMoved()) {
    if (parent && parent !== id) {
      void reparentTask(id, parent);
      return;
    }
    if (projectId) {
      void moveTask(id, projectId, atEnd ? null : before);
    }
  }
}

const BUCKET_ORDER_LIST = ["逾期", "今天", "明天", "本周", "之后", "无日期"];

function bucketNames(): string[] {
  if (view().kind === "today") return ["逾期", "今天", "明天"];
  return BUCKET_ORDER_LIST;
}

function bucketsForCurrentView(): Record<string, Task[]> {
  const map: Record<string, Task[]> = { 逾期: [], 今天: [], 明天: [], 本周: [], 之后: [], 无日期: [] };
  for (const task of visibleTasks()) {
    if (task.completed) continue;
    if (task.parent_id !== null) continue;
    const key = bucketOf(task.due_date);
    (map[key] ?? (map[key] = [])).push(task);
  }
  return map;
}

function upcomingDays(): string[] {
  const days: string[] = [];
  for (const task of visibleTasks()) {
    if (task.completed || !task.due_date || task.parent_id !== null) continue;
    if (!days.includes(task.due_date)) days.push(task.due_date);
  }
  return days.sort();
}

export function tasksOnDay(day: string): Task[] {
  return visibleTasks().filter(
    (t) => !t.completed && t.due_date === day && t.parent_id === null,
  );
}

function BucketHeader(props: { name: string }) {
  const count = () =>
    (bucketsForCurrentView()[props.name] ?? []).length;
  return (
    <If when={count() > 0}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginTop: 12,
          marginBottom: 4,
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: 700,
            fontFamily: FONT,
            color: props.name === "逾期" ? C.danger : props.name === "今天" ? "#058527" : C.text,
          }}
        >
          {props.name}
        </Text>
        <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>{String(count())}</Text>
      </View>
    </If>
  );
}

function EmptyState(props: { kind: string }) {
  const isToday = props.kind === "today";
  return (
    <View style={{ alignItems: "center", paddingTop: 90, gap: 8 }}>
      <Text style={{ fontSize: 40, color: C.faint, fontFamily: FONT }}>{isToday ? "☕" : "📋"}</Text>
      <Text style={{ fontSize: 15, fontWeight: 600, color: C.muted, fontFamily: FONT }}>
        {isToday ? "今天没有任务，喝杯咖啡" : "暂无任务"}
      </Text>
    </View>
  );
}

/** Backend action names, in the user's language. */
const ACTION_LABELS: Record<string, string> = {
  task_created: "创建了任务",
  task_completed: "完成了任务",
  task_updated: "更新了任务",
  task_deleted: "删除了任务",
  comment_added: "添加了评论",
  member_joined: "加入了项目",
  member_left: "离开了项目",
  task_assigned: "分配了任务",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

/** "3 分钟前" style timestamps for the activity feed. */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

/**
 * The project's activity feed: who did what, most recent first. Shown at the
 * bottom of the project view.
 */
function ActivityPanel(props: { projectId: string }) {
  const entries = computed<ActivityEntry[]>(() =>
    activity().filter((a) => a.project_id === props.projectId),
  );

  return (
    <View
      style={{
        marginTop: 20,
        paddingTop: 12,
        borderTopWidth: 1,
        borderColor: C.border,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: C.text,
          fontFamily: FONT,
          paddingVertical: 8,
          paddingHorizontal: 4,
        }}
      >
        动态
      </Text>
      <If when={entries().length === 0}>
        <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingHorizontal: 4 }}>
          暂无动态
        </Text>
      </If>
      <Each of={entries()} key={(entry) => entry.id}>
        {(entry) => (
          <View style={{ paddingVertical: 5, paddingHorizontal: 4 }}>
            <Text style={{ fontSize: 12, color: C.text, fontFamily: FONT }}>
              {entry().user_name} {actionLabel(entry().action)}
              {entry().task_content ? `「${entry().task_content}」` : ""}
            </Text>
            <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
              {relativeTime(entry().created_at)}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The bottom action bar while tasks are selected for bulk editing. */
function BulkBar() {
  const count = () => selectedIds().size;
  const moving = signal(false);

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: 34,
        paddingTop: 10,
        paddingBottom: 16,
        backgroundColor: C.bg,
        borderTopWidth: 1,
        borderColor: C.border,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Text style={{ fontSize: 12.5, color: C.muted, fontFamily: FONT, flex: 1 }}>
        已选 {count()} 项
      </Text>
      <BarButton label="完成" onPress={() => bulkComplete([...selectedIds()], true)} />
      <BarButton label="移至项目" onPress={() => moving.update((v) => !v)} />
      <If when={moving()}>
        <View
          style={{
            position: "absolute",
            bottom: 62,
            left: 34,
            right: 34,
            zIndex: 30,
            backgroundColor: C.bg,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: C.border,
            boxShadow: C.shadow,
            paddingVertical: 6,
          }}
        >
          <Text style={{ fontSize: 11, color: C.muted, paddingHorizontal: 12, paddingVertical: 4, fontFamily: FONT }}>
            移动到
          </Text>
          <Each of={projects()} key={(p) => p.id}>
            {(project) => (
              <View
                role="button"
                hoverStyle={{ backgroundColor: C.hover }}
                onPress={() => {
                  bulkMove([...selectedIds()], project().id);
                  moving.set(false);
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 7 }}
              >
                <Dot color={colorOf(project().color)} />
                <Text style={{ fontSize: 13, color: C.text, fontFamily: FONT }}>{project().name}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <BarButton label="删除" danger onPress={() => bulkDelete([...selectedIds()])} />
      <BarButton label="取消选择" onPress={clearSelection} />
    </View>
  );
}

function BarButton(props: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.85 }}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 7,
        backgroundColor: props.danger ? C.danger : C.btnBg,
      }}
    >
      <Text
        style={{
          fontSize: 12.5,
          color: props.danger ? "#ffffff" : C.text,
          fontFamily: FONT,
          fontWeight: 500,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** Todoist's red primary button (the bits PrimaryButton equivalent). */
function PrimaryButton(props: { label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.85 }}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: C.accent,
      }}
    >
      <Text style={{ fontSize: 12.5, color: C.white, fontFamily: FONT, fontWeight: 600 }}>
        {props.label}
      </Text>
    </View>
  );
}

/** A plain text button, Todoist's "⋯" view-options style. */
function TextButton(props: { label: string; accessibilityLabel?: string; onPress?: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.6 }}
      style={{ paddingHorizontal: 6, paddingVertical: 4 }}
    >
      <Text style={{ fontSize: 16, color: C.text, fontFamily: FONT }}>{props.label}</Text>
    </View>
  );
}

/** Todoist's inline "Add task": the text, parsed into date, priority and labels. */
function QuickAdd(props: { projectId?: string; accent: string }) {
  const open = signal(false);
  const text = signal("");
  const parsed = computed(() => parseQuickAdd(text(), projects()));

  const submit = async () => {
    const draft = parsed();
    if (!draft.content) return;
    await createTask({
      content: draft.content,
      due_date: draft.due_date,
      due_time: draft.due_time,
      priority: draft.priority,
      labels: draft.labels,
      recurrence: draft.recurrence,
      project_id: draft.project_id ?? props.projectId,
    });
    text.set("");
  };

  return (
    <View style={{ flexDirection: "column", marginBottom: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backgroundColor: C.inputBg,
          borderWidth: 1,
          borderColor: C.inputBorder,
          borderRadius: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <Text style={{ fontSize: 16, color: C.accent, fontFamily: FONT }}>＋</Text>
        <Input
          value={text()}
          placeholder="添加任务，例如：明天开会 p1 #项目 @标签"
          accessibilityLabel="添加任务"
          autoFocus
          onChange={({ value }) => {
            text.set(value);
            open.set(value.length > 0);
          }}
          onSubmit={submit}
          style={{
            flex: 1,
            fontSize: 14,
            color: C.text,
            fontFamily: FONT,
            paddingVertical: 2,
          }}
        />
        <If when={text().length > 0}>
          <PrimaryButton label="添加" onPress={submit} />
        </If>
      </View>

      {/* What the parser understood, shown live as you type. */}
      <If when={open() && text().length > 0}>
        <View
          style={{
            flexDirection: "row",
            gap: 6,
            flexWrap: "wrap",
            paddingLeft: 32,
            paddingBottom: 8,
          }}
        >
          <If when={parsed().due_date !== null}>
            <Chip
              glyph="⚑"
              label={`${dayLabel(parsed().due_date)}${parsed().due_time ? ` ${parsed().due_time}` : ""}`}
              color="#058527"
            />
          </If>
          <If when={parsed().priority < 4}>
            <Chip glyph="!" label={`P${parsed().priority}`} color={PRIORITY_COLORS[parsed().priority]} />
          </If>
          <Each of={parsed().labels} key="index">
            {(label) => <Chip glyph="@" label={label()} color={C.muted} />}
          </Each>
          <If when={parsed().project_id !== null}>
            <Chip
              glyph="#"
              label={projects().find((p) => p.id === parsed().project_id)?.name ?? ""}
              color="#4073ff"
            />
          </If>
          <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
            {"回车添加 · 支持 明天/周五/3月5日 · 3点 · !! · @标签 · #项目"}
          </Text>
        </View>
      </If>
    </View>
  );
}

function dayLabel(value: string | null): string {
  if (!value) return "";
  if (value === todayString()) return "今天";
  return value.slice(5).replace("-", "/");
}

function Chip(props: { glyph: string; label: string; color: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
        backgroundColor: C.hover,
      }}
    >
      <Text style={{ fontSize: 10, color: props.color, fontFamily: FONT, fontWeight: 600 }}>
        {props.glyph}
      </Text>
      <Text style={{ fontSize: 11, color: props.color, fontFamily: FONT }}>{props.label}</Text>
    </View>
  );
}

// ------------------------------------------------------------ statistics view

const RANGE_LABELS: Record<string, string> = { "7": "最近7天", "30": "最近30天", month: "本月" };

/** The stats dashboard: summary cards, a daily bar chart, and project breakdown. */
function StatsView() {
  const data = stats;
  const maxDay = computed(() =>
    data() ? Math.max(1, ...data()!.by_day.map((d) => d.completed)) : 1,
  );
  const maxProject = computed(() =>
    data() ? Math.max(1, ...data()!.by_project.map((p) => p.completed)) : 1,
  );

  return (
    <View style={{ flexDirection: "column", gap: 16, paddingTop: 8 }}>
      {/* Date range selector */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Each of={["7", "30", "month"]} key="index">
          {(range) => (
            <View
              role="button"
              onPress={() => statsRange.set(range() as "7" | "30" | "month")}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 5,
                borderRadius: 7,
                backgroundColor: statsRange() === range() ? C.accent : C.btnBg,
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  color: statsRange() === range() ? "#ffffff" : C.text,
                  fontFamily: FONT,
                  fontWeight: 500,
                }}
              >
                {RANGE_LABELS[range()]}
              </Text>
            </View>
          )}
        </Each>
      </View>

      {/* Summary cards */}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <SummaryCard label="总完成数" value={data()?.total_completed ?? 0} color="#058527" />
        <SummaryCard label="总创建数" value={data()?.total_created ?? 0} color="#4073ff" />
        <SummaryCard label="连续天数" value={data()?.streak ?? 0} color="#dc4c3e" />
      </View>

      {/* Daily completions bar chart */}
      <View
        style={{
          flexDirection: "column",
          gap: 8,
          paddingVertical: 12,
          paddingHorizontal: 14,
          borderRadius: 10,
          backgroundColor: dark() ? "#1c1c1e" : "#fafafa",
          borderWidth: 1,
          borderColor: C.border,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: 600, color: C.text, fontFamily: FONT }}>
          每日完成趋势
        </Text>
        <If when={data() === null}>
          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 20 }}>
            加载中…
          </Text>
        </If>
        <If when={data() !== null && data()!.by_day.every((d) => d.completed === 0)}>
          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 20 }}>
            暂无完成记录
          </Text>
        </If>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3, minHeight: 100 }}>
          <Each of={data()?.by_day ?? []} key={(d) => d.date}>
            {(day) => {
              const height = maxDay() > 0 ? (day().completed / maxDay()) * 90 : 0;
              return (
                <View style={{ flex: 1, flexDirection: "column", alignItems: "center", gap: 3 }}>
                  <Text style={{ fontSize: 9, color: C.muted, fontFamily: FONT }}>
                    {day().completed > 0 ? String(day().completed) : ""}
                  </Text>
                  <View
                    style={{
                      width: "100%",
                      maxWidth: 24,
                      height: Math.max(2, height),
                      backgroundColor: day().completed > 0 ? C.accent : C.faint,
                      borderRadius: 3,
                    }}
                  />
                  <Text style={{ fontSize: 8, color: C.muted, fontFamily: FONT }}>
                    {day().date.slice(5).replace("-", "/")}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      {/* Project breakdown */}
      <View
        style={{
          flexDirection: "column",
          gap: 8,
          paddingVertical: 12,
          paddingHorizontal: 14,
          borderRadius: 10,
          backgroundColor: dark() ? "#1c1c1e" : "#fafafa",
          borderWidth: 1,
          borderColor: C.border,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: 600, color: C.text, fontFamily: FONT }}>
          项目完成分布
        </Text>
        <If when={data() === null}>
          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 20 }}>
            加载中…
          </Text>
        </If>
        <If when={data() !== null && data()!.by_project.length === 0}>
          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, paddingVertical: 20 }}>
            暂无完成记录
          </Text>
        </If>
        <Each of={data()?.by_project ?? []} key={(p) => p.project_id}>
          {(proj) => {
            const width = maxProject() > 0 ? (proj().completed / maxProject()) * 100 : 0;
            return (
              <View style={{ flexDirection: "column", gap: 3 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, color: C.text, fontFamily: FONT }}>
                    {proj().project_name}
                  </Text>
                  <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                    {String(proj().completed)}
                  </Text>
                </View>
                <View
                  style={{
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: dark() ? "#3a3a3c" : "#ececec",
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${width}%`,
                      height: "100%",
                      backgroundColor: C.accent,
                      borderRadius: 4,
                    }}
                  />
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

function SummaryCard(props: { label: string; value: number; color: string }) {
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "column",
        alignItems: "center",
        gap: 4,
        paddingVertical: 14,
        borderRadius: 10,
        backgroundColor: dark() ? "#1c1c1e" : "#fafafa",
        borderWidth: 1,
        borderColor: C.border,
      }}
    >
      <Text style={{ fontSize: 24, fontWeight: 700, color: props.color, fontFamily: FONT }}>
        {String(props.value)}
      </Text>
      <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>{props.label}</Text>
    </View>
  );
}
