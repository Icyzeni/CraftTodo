"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useApp } from "@/lib/store";
import { todayYmd } from "@/lib/dates";
import type { Task } from "@/lib/types";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function ymd(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 42 cells (6 weeks) starting from the Monday on/before the 1st. */
function monthGrid(year: number, month: number): string[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // JS Sunday=0 → Monday-first offset
  const start = new Date(year, month, 1 - lead);
  const days: string[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    days.push(ymd(d));
  }
  return days;
}

function TaskChip({ task }: { task: Task }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
  });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        opacity: isDragging ? 0.5 : 1,
        fontSize: 11,
        padding: "2px 6px",
        borderRadius: 4,
        background: "var(--accent-soft)",
        color: "var(--accent)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        cursor: "grab",
        fontWeight: 500,
        transition: "opacity var(--transition)",
      }}
      title={task.content}
      {...attributes}
      {...listeners}
    >
      {task.content}
    </div>
  );
}

function DayCell({
  date,
  inMonth,
  dayTasks,
  today,
  quickAddDate,
  onActivate,
  onQuickAdd,
}: {
  date: string;
  inMonth: boolean;
  dayTasks: Task[];
  today: string;
  quickAddDate: string | null;
  onActivate: (date: string) => void;
  onQuickAdd: (date: string, content: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${date}` });
  const isToday = date === today;
  return (
    <div
      ref={setNodeRef}
      onClick={() => onActivate(date)}
      style={{
        minHeight: 96,
        padding: 6,
        display: "flex",
        flexDirection: "column",
        gap: 3,
        background: isToday ? "var(--accent-soft)" : isOver ? "var(--accent-soft)" : "transparent",
        border: isToday ? "1px solid var(--accent)" : "1px solid var(--border)",
        borderRadius: "var(--radius-sm)",
        opacity: inMonth ? 1 : 0.4,
        cursor: "text",
        transition: "all var(--transition)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span
          style={{
            width: 22,
            height: 22,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 12,
            fontWeight: 600,
            background: isToday ? "var(--accent)" : "transparent",
            color: isToday ? "#fff" : "var(--text)",
            transition: "all var(--transition)",
          }}
        >
          {Number(date.slice(8, 10))}
        </span>
        {dayTasks.length > 2 && (
          <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 500 }}>
            +{dayTasks.length - 2}
          </span>
        )}
      </div>
      {dayTasks.slice(0, 2).map((t) => (
        <TaskChip key={t.id} task={t} />
      ))}
      {quickAddDate === date && (
        <input
          autoFocus
          placeholder="回车添加…"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const input = e.target as HTMLInputElement;
              if (input.value.trim()) onQuickAdd(date, input.value.trim());
              input.value = "";
            }
            if (e.key === "Escape") (e.target as HTMLInputElement).blur();
          }}
          style={{
            fontSize: 11,
            padding: "3px 6px",
            border: "1px solid var(--accent)",
            borderRadius: 4,
            outline: "none",
            background: "var(--surface)",
          }}
        />
      )}
    </div>
  );
}

export default function Calendar() {
  const { tasks, createTask, updateTask, reload, inboxId } = useApp();
  const today = todayYmd();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [quickAddDate, setQuickAddDate] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const days = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const monthPrefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`;
  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.due_date || t.parent_id) continue;
      const list = map.get(t.due_date) ?? [];
      list.push(t);
      map.set(t.due_date, list);
    }
    return map;
  }, [tasks]);

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over) return;
    const overId = String(over.id);
    if (!overId.startsWith("day:")) return;
    const date = overId.slice(4);
    const task = tasks.find((t) => t.id === String(active.id));
    if (!task || task.due_date === date) return;
    void updateTask(task.id, { due_date: date }).then(() => reload());
  };

  const quickAdd = (date: string, content: string) => {
    void createTask({ content, due_date: date, project_id: inboxId ?? undefined });
    setQuickAddDate((d) => (d === date ? null : date));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Month navigation */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "4px 0",
        }}
      >
        <button className="btn btn-sm" onClick={() => setCursor((c) => ({ ...c, month: c.month - 1 }))}>
          ← 上月
        </button>
        <span style={{ fontSize: 16, fontWeight: 600, minWidth: 120, textAlign: "center" }}>
          {cursor.year} 年 {cursor.month + 1} 月
        </span>
        <button
          className="btn btn-sm"
          onClick={() => setCursor({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 })}
        >
          今天
        </button>
        <button className="btn btn-sm" onClick={() => setCursor((c) => ({ ...c, month: c.month + 1 }))}>
          下月 →
        </button>
      </div>

      {/* Weekday headers */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
        {WEEKDAYS.map((w) => (
          <div
            key={w}
            style={{
              fontSize: 12,
              color: "var(--muted)",
              textAlign: "center",
              padding: "4px 0",
              fontWeight: 500,
            }}
          >
            {w}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
          {days.map((date) => (
            <DayCell
              key={date}
              date={date}
              inMonth={date.slice(0, 7) === monthPrefix}
              dayTasks={tasksByDay.get(date) ?? []}
              today={today}
              quickAddDate={quickAddDate}
              onActivate={setQuickAddDate}
              onQuickAdd={quickAdd}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
