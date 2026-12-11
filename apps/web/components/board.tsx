"use client";

import { useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  closestCenter,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { MAX_DEPTH, useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { bucketOf } from "@/lib/dates";
import { parseQuickAdd, describeParsedDate, type ParsedQuickAdd } from "@/lib/quickadd";
import type { Task } from "@/lib/types";
import { TaskRow, DropLine, INDENT_STEP } from "./task-row";
import Calendar from "./calendar";
import Stats from "./stats";

const PRIORITY_FILTERS: { label: string; value: number | 0 }[] = [
  { label: "全部", value: 0 },
  { label: "P1", value: 1 },
  { label: "P2", value: 2 },
  { label: "P3", value: 3 },
  { label: "P4", value: 4 },
];

const BUCKET_ORDER = ["逾期", "今天", "明天", "本周", "之后", "无日期"] as const;

const END_ZONE_ID = "end-of-list";

/**
 * Live drop hint shown while dragging — Todoist style.
 * - "row": a lollipop line at `edge` of `overId`, indented to `depth`
 *   (the resulting hierarchy level). `isChild` = the dragged task will
 *   become a subtask of the hovered row (line indents one level deeper).
 * - "end": dropped below the last row → top-level task at the list end.
 */
type DropHint =
  | { kind: "end" }
  | {
      kind: "row";
      overId: string;
      edge: "top" | "bottom";
      depth: number;
      isChild: boolean;
    };

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Flatten tasks into a single list with depth, preserving order. */
function flattenTasks(
  taskList: Task[],
  childMap: Map<string, Task[]>,
): { task: Task; depth: number }[] {
  const out: { task: Task; depth: number }[] = [];
  const walk = (list: Task[], depth: number) => {
    for (const t of list) {
      out.push({ task: t, depth });
      const kids = (childMap.get(t.id) ?? []).filter((k) => !k.completed);
      if (kids.length) walk(kids, depth + 1);
    }
  };
  walk(taskList, 0);
  return out;
}

/**
 * Todoist-style drop-zone computation. Vertical position picks the target row
 * and edge (top/bottom), while the horizontal offset of the dragged row picks
 * the resulting indent level: each INDENT_STEP px to the right raises the
 * depth (max one level deeper than the hovered row = becomes its subtask),
 * each step to the left lowers it. The middle band of a row forces "child".
 */
function computeDropHint(
  active: DragOverEvent["active"],
  over: DragOverEvent["over"],
  depthMap: Map<string, number>,
): DropHint | null {
  if (!over) return null;
  const overId = String(over.id);
  if (overId === END_ZONE_ID) return { kind: "end" };

  const overDepth = depthMap.get(overId) ?? 0;
  const activeRect = active.rect.current.translated;
  const overRect = over.rect;
  if (!activeRect || !overRect || overRect.height === 0) {
    return { kind: "row", overId, edge: "top", depth: overDepth, isChild: false };
  }

  const draggedCenterY = activeRect.top + activeRect.height / 2;
  const relY = (draggedCenterY - overRect.top) / overRect.height;
  const middleBand =
    relY > 0.3 && relY < 0.7 && draggedCenterY >= overRect.top && draggedCenterY <= overRect.bottom;

  // Horizontal offset → indent steps relative to the hovered row.
  const steps = Math.round((activeRect.left - overRect.left) / INDENT_STEP);
  const maxDepth = Math.min(overDepth + 1, MAX_DEPTH);
  const horizDepth = clamp(overDepth + steps, 0, maxDepth);

  if (middleBand || horizDepth > overDepth) {
    // Deepest allowed level → become the hovered row's subtask.
    if (overDepth + 1 > MAX_DEPTH) {
      return { kind: "row", overId, edge: "bottom", depth: overDepth, isChild: false };
    }
    return { kind: "row", overId, edge: "bottom", depth: overDepth + 1, isChild: true };
  }

  const edge = relY <= 0.5 ? "top" : "bottom";
  return { kind: "row", overId, edge, depth: horizDepth, isChild: false };
}

export default function Board() {
  const {
    visibleTasks,
    tasks,
    childMap,
    createTask,
    moveTask,
    reparentTask,
    view,
    inboxId,
    reload,
  } = useApp();
  const [draft, setDraft] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [prioFilter, setPrioFilter] = useState<number | 0>(0);
  const [batch, setBatch] = useState<Set<string>>(new Set());
  const [batchMode, setBatchMode] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  // Refs mirror the live drop computation so drag-end applies exactly what
  // the user last saw — the hint never lies about the result.
  const dropRef = useRef<DropHint | null>(null);
  const overRef = useRef<DragOverEvent["over"]>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const projectId = view.kind === "project" ? view.id : inboxId;

  const listTasks = useMemo(
    () =>
      prioFilter === 0
        ? visibleTasks
        : visibleTasks.filter((t) => t.priority === prioFilter),
    [visibleTasks, prioFilter],
  );

  // Flatten all tasks (main + subtasks) into a single sortable list
  const flatList = useMemo(
    () => flattenTasks(listTasks, childMap),
    [listTasks, childMap],
  );

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const depthMap = useMemo(
    () => new Map(flatList.map((i) => [i.task.id, i.depth])),
    [flatList],
  );

  const groups = useMemo(() => {
    if (view.kind !== "today") return null;
    const map = new Map<string, { task: Task; depth: number }[]>();
    for (const item of flatList) {
      const bucket = bucketOf(item.task.due_date);
      const list = map.get(bucket) ?? [];
      list.push(item);
      map.set(bucket, list);
    }
    return BUCKET_ORDER.filter((b) => map.has(b)).map((b) => [b, map.get(b)!] as const);
  }, [flatList, view.kind]);

  const submitAdd = () => {
    const content = draft.trim();
    if (!content) return;
    const parsed: ParsedQuickAdd = parseQuickAdd(content);
    if (!parsed.content) {
      setHint("无法识别任务内容");
      return;
    }
    void createTask({
      content: parsed.content,
      due_date: parsed.due_date,
      priority: parsed.priority ?? undefined,
      project_id: projectId ?? undefined,
    })
      .then((created) => {
        if (!created) return;
        for (const name of parsed.labelNames) {
          void api.attachLabel(created.id, name).catch(() => {});
        }
        const bits: string[] = [];
        if (parsed.due_date) bits.push(describeParsedDate(parsed));
        if (parsed.priority) bits.push(`P${parsed.priority}`);
        if (parsed.labelNames.length) bits.push(`#${parsed.labelNames.join(" #")}`);
        setHint(bits.length ? `已解析: ${bits.join(" · ")}` : null);
        window.setTimeout(() => setHint(null), 3500);
      })
      .catch((err) => {
        setHint(`创建失败: ${err instanceof Error ? err.message : "未知错误"}`);
        window.setTimeout(() => setHint(null), 3500);
      });
    setDraft("");
  };

  const toggleSelect = (taskId: string) =>
    setBatch((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });

  const batchComplete = async () => {
    for (const id of batch) await api.completeTask(id).catch(() => {});
    setBatch(new Set());
    await reload();
  };

  const batchDelete = async () => {
    for (const id of batch) await api.deleteTask(id).catch(() => {});
    setBatch(new Set());
    await reload();
  };

  const renderRows = (items: { task: Task; depth: number }[]) => (
    <SortableContext items={items.map((i) => i.task.id)} strategy={verticalListSortingStrategy}>
      {items.map(({ task, depth }) => {
        const rowHint =
          dropHint && dropHint.kind === "row" && dropHint.overId === task.id
            ? dropHint
            : null;
        return (
          <TaskRow
            key={task.id}
            task={task}
            depth={depth}
            isDragging={activeId === task.id}
            dropIndicator={
              rowHint ? { edge: rowHint.edge, depth: rowHint.depth } : null
            }
            dropParent={rowHint?.isChild ?? false}
            selectable={batchMode}
            selected={batch.has(task.id)}
            onToggleSelect={toggleSelect}
          />
        );
      })}
    </SortableContext>
  );

  /** Next sibling under the same parent (for "insert after this row"). */
  const nextSiblingId = (t: Task): string | null => {
    const after = tasks
      .filter((x) => x.parent_id === t.parent_id && x.id !== t.id && x.position > t.position)
      .sort((a, b) => a.position - b.position);
    return after[0]?.id ?? null;
  };

  /** Walk up from `over` to the ancestor sitting exactly at `targetDepth`. */
  const ancestorAtDepth = (
    over: Task,
    overDepth: number,
    targetDepth: number,
  ): Task | null => {
    let cur: Task | undefined = over;
    let d = overDepth;
    while (cur && d > targetDepth) {
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      d -= 1;
    }
    return cur ?? null;
  };

  /** Apply the last shown hint — what you see while dragging is what drops. */
  const applyDrop = (drop: DropHint | null, draggedId: string) => {
    const dragged = byId.get(draggedId);
    if (!dragged) return;

    // Dropped on empty space → promote to top-level if it was a subtask
    if (!drop) {
      if (dragged.parent_id) void reparentTask(draggedId, null);
      return;
    }

    // Dropped on the end zone → top-level task appended at the list end
    if (drop.kind === "end") {
      if (dragged.parent_id) void reparentTask(draggedId, null);
      else void moveTask(draggedId, null);
      return;
    }

    const overId = drop.overId;
    if (overId === draggedId) return;
    const over = byId.get(overId);
    if (!over) return;

    // Lollipop line one level deeper → becomes the hovered row's subtask
    if (drop.isChild) {
      void reparentTask(draggedId, overId);
      return;
    }

    const overDepth = depthMap.get(overId) ?? 0;

    // Same level as the hovered row → reorder within its parent
    if (drop.depth === overDepth) {
      const beforeId = drop.edge === "top" ? overId : nextSiblingId(over);
      if (dragged.parent_id === over.parent_id) {
        void moveTask(draggedId, beforeId);
      } else {
        void reparentTask(draggedId, over.parent_id, beforeId);
      }
      return;
    }

    // Shallower level (dragged left) → land next to one of its ancestors
    const ancestor = ancestorAtDepth(over, overDepth, drop.depth);
    if (!ancestor || ancestor.id === draggedId) return;
    const beforeId = drop.edge === "top" ? ancestor.id : nextSiblingId(ancestor);
    void reparentTask(draggedId, ancestor.parent_id, beforeId);
  };

  const updateHint = (
    active: DragOverEvent["active"],
    over: DragOverEvent["over"],
  ) => {
    overRef.current = over;
    const next = computeDropHint(active, over, depthMap);
    dropRef.current = next;
    setDropHint(next);
  };

  const resetDragState = () => {
    setActiveId(null);
    setDropHint(null);
    dropRef.current = null;
    overRef.current = null;
  };

  const handleDragEnd = (e: DragEndEvent) => {
    const draggedId = String(e.active.id);
    const drop = dropRef.current;
    resetDragState();
    applyDrop(drop, draggedId);
  };

  const isEmpty = groups ? groups.length === 0 : flatList.length === 0;

  const activeTask = activeId ? tasks.find((t) => t.id === activeId) ?? null : null;

  // Small live badge in the floating ghost: tells the user exactly which
  // hierarchy level the task will land at (Todoist shows it implicitly via
  // the lollipop line; this makes it explicit).
  // NB: must stay above the early returns — hooks may not be skipped.
  const dropBadge = useMemo(() => {
    if (!dropHint) return null;
    if (dropHint.kind === "end") return { icon: "⇤", text: "将作为一级任务放到列表末尾" };
    const over = byId.get(dropHint.overId);
    const overDepth = depthMap.get(dropHint.overId) ?? 0;
    if (dropHint.isChild) {
      const name = over?.content ?? "";
      const short = name.length > 16 ? `${name.slice(0, 16)}…` : name;
      return { icon: "↳", text: `将成为「${short}」的子任务` };
    }
    if (dropHint.depth < overDepth) {
      return { icon: "⇤", text: `将提升到第 ${dropHint.depth + 1} 级` };
    }
    return null;
  }, [dropHint, byId, depthMap]);

  if (view.kind === "stats") {
    return (
      <div className="flex-1 overflow-auto">
        <Stats />
      </div>
    );
  }

  if (view.kind === "calendar") {
    return (
      <div className="flex-1 overflow-auto p-4">
        <Calendar />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 flex-1 overflow-auto p-4">
      {/* Quick-add bar */}
      <div
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          padding: "4px 0",
        }}
      >
        <div style={{ flex: 1, position: "relative" }}>
          <span
            style={{
              position: "absolute",
              left: 10,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--faint)",
              fontSize: 14,
              pointerEvents: "none",
            }}
          >
            +
          </span>
          <input
            className="input"
            placeholder="添加任务，回车保存（支持 明天 / P2 / #标签）"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAdd();
            }}
            style={{ paddingLeft: 30 }}
          />
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ flexShrink: 0 }}
          onClick={() => {
            setBatchMode((m) => !m);
            if (batchMode) setBatch(new Set());
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 4 }}>
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          {batchMode ? "退出选择" : "批量操作"}
        </button>
      </div>
      {hint && (
        <div
          style={{
            fontSize: 12,
            color: "var(--accent)",
            padding: "2px 4px",
            display: "flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          <span aria-hidden>✓</span>
          {hint}
        </div>
      )}
      {batchMode && (
        <div
          className="card"
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            padding: "8px 12px",
            background: "var(--accent-soft)",
            borderColor: "var(--accent)",
            fontSize: 13,
          }}
        >
          <span style={{ fontWeight: 500 }}>已选 {batch.size} 项</span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={batch.size === 0}
            onClick={() => void batchComplete()}
          >
            标记完成
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={batch.size === 0}
            onClick={() => void batchDelete()}
          >
            删除
          </button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
        onDragOver={(e: DragOverEvent) => updateHint(e.active, e.over)}
        onDragMove={(e) => updateHint(e.active, overRef.current)}
        onDragEnd={handleDragEnd}
        onDragCancel={resetDragState}
      >
        {isEmpty ? (
          <div className="empty-state">
            <div className="empty-state-icon">📋</div>
            <div className="empty-state-text">暂无任务，在上方输入框添加第一个任务吧</div>
          </div>
        ) : (
          <>
            {groups ? (
              groups.map(([bucket, items]) => (
                <div key={bucket} className="flex flex-col gap-1">
                  <div className="text-[13px] font-bold px-2">{bucket}</div>
                  {renderRows(items)}
                </div>
              ))
            ) : (
              renderRows(flatList)
            )}
            {/* End-of-list drop zone: a clear landing spot at the bottom. */}
            <EndDropZone showLine={dropHint?.kind === "end"} />
          </>
        )}

        {/* Floating ghost that follows the cursor — Todoist style. */}
        <DragOverlay dropAnimation={null}>
          {activeTask ? (
            <div
              style={{
                opacity: 0.95,
                transform: "rotate(1.5deg)",
                boxShadow: "0 8px 28px rgba(0,0,0,0.22)",
                borderRadius: "var(--radius)",
                background: "var(--surface)",
                border: "1px solid var(--border-strong)",
                padding: "10px 14px",
                maxWidth: 480,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 500 }}>{activeTask.content}</div>
              {activeTask.due_date && (
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                  {activeTask.due_date}
                </div>
              )}
              {dropBadge && (
                <div
                  style={{
                    marginTop: 6,
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: "var(--accent)",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <span aria-hidden>{dropBadge.icon}</span>
                  <span>{dropBadge.text}</span>
                </div>
              )}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <div style={{ display: "flex", gap: 6, padding: "4px 0", fontSize: 12 }}>
        {PRIORITY_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setPrioFilter(f.value)}
            style={{
              padding: "3px 12px",
              borderRadius: 999,
              border: `1px solid ${prioFilter === f.value ? "var(--accent)" : "var(--border)"}`,
              color: prioFilter === f.value ? "var(--accent)" : "var(--muted)",
              background: prioFilter === f.value ? "var(--accent-soft)" : "transparent",
              cursor: "pointer",
              fontWeight: 500,
              transition: "all var(--transition)",
            }}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Invisible droppable strip below the last row. Hovering it during a drag
 * shows a top-level lollipop line, making "drop at the end of the list as a
 * top-level task" an explicit landing spot instead of a hidden behaviour.
 */
function EndDropZone({ showLine }: { showLine: boolean }) {
  const { setNodeRef } = useDroppable({ id: END_ZONE_ID });
  return (
    <div ref={setNodeRef} style={{ height: 28 }} aria-hidden>
      {showLine && <DropLine depth={0} />}
    </div>
  );
}
