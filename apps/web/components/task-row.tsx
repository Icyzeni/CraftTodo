"use client";

import { useMemo, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useApp } from "@/lib/store";
import { daysFromToday, formatDue } from "@/lib/dates";
import { PROJECT_COLORS, type Task } from "@/lib/types";

/** Todoist-style drop indicator: lollipop line pinned to the target depth. */
export interface DropIndicator {
  edge: "top" | "bottom";
  /** Resulting hierarchy level of the dragged task (0 = top-level). */
  depth: number;
}

export interface TaskRowProps {
  task: Task;
  depth: number;
  /** This row is being dragged — dim it (DragOverlay shows the ghost). */
  isDragging?: boolean;
  /** Lollipop insertion line at this row's top/bottom edge, indented to depth. */
  dropIndicator?: DropIndicator | null;
  /** Whole-row highlight: dropping here makes this task a subtask of it. */
  dropParent?: boolean;
  /** Batch-selection mode: show checkbox and honor selection state. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (taskId: string) => void;
}

/** Row left-padding base (matches rowStyle.paddingLeft = 24 + depth * 24). */
export const INDENT_BASE = 24;
export const INDENT_STEP = 24;

/** Priority color class for the left bar. */
function priorityClass(p: number): string {
  return `priority-p${p}`;
}

/**
 * The lollipop drop line: a dot whose center marks the exact indent position
 * the dragged task will get, plus a bar running to the right edge.
 */
export function DropLine({ depth }: { depth: number }) {
  return (
    <div
      className="drop-line"
      style={{ marginLeft: INDENT_BASE + depth * INDENT_STEP - 5 }}
      aria-hidden
    >
      <span className="drop-line-dot" />
      <span className="drop-line-bar" />
    </div>
  );
}

export function TaskRow({
  task,
  depth,
  isDragging,
  dropIndicator,
  dropParent,
  selectable,
  selected,
  onToggleSelect,
}: TaskRowProps) {
  const {
    selectedTaskId,
    selectTask,
    snapshot,
    toggleComplete,
    createSubtask,
    updateTask,
    reload,
  } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [subText, setSubText] = useState("");
  const [moveOpen, setMoveOpen] = useState(false);

  const labelMap = useMemo(
    () => new Map((snapshot?.labels ?? []).map((l) => [l.id, l])),
    [snapshot],
  );
  const projects = snapshot?.projects ?? [];

  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: task.id,
    disabled: isDragging,
  });

  // When using DragOverlay, the original item stays in place — no transform.
  const rowStyle = {
    paddingLeft: INDENT_BASE + depth * INDENT_STEP,
    transition: "opacity 0.12s",
  } as const;

  const dueColor = (() => {
    const delta = daysFromToday(task.due_date);
    if (delta !== null && delta < 0) return "var(--danger)";
    if (delta === 0) return "var(--green)";
    return "var(--gold)";
  })();

  const submitSubtask = () => {
    const text = subText.trim();
    setAdding(false);
    setSubText("");
    if (text) void createSubtask(task.id, text);
  };

  // Count children for collapse indicator
  const childCount = task.child_count ?? 0;

  return (
    <>
      {dropIndicator?.edge === "top" && <DropLine depth={dropIndicator.depth} />}
      <div
        ref={setNodeRef}
        style={rowStyle}
        className={[
          "task-row group",
          selectedTaskId === task.id ? "selected" : "",
          dropParent ? "drop-parent" : "",
          isDragging ? "drag-source" : "",
        ].join(" ")}
        {...attributes}
        {...listeners}
        onClick={() => selectTask(task.id)}
      >
        {selectable && (
          <button
            type="button"
            aria-label={selected ? "取消选择" : "选择任务"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect?.(task.id);
            }}
            style={{
              width: 14,
              height: 14,
              marginTop: 5,
              borderRadius: 3,
              border: `1.5px solid ${selected ? "var(--accent)" : "var(--border)"}`,
              background: selected ? "var(--accent)" : "transparent",
              flexShrink: 0,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontSize: 9,
              transition: "all var(--transition)",
            }}
          >
            {selected ? "✓" : ""}
          </button>
        )}

        {/* Priority color bar */}
        <span
          className={`priority-bar ${priorityClass(task.priority)}`}
          style={{ opacity: 0.6, height: 16, marginTop: 3 }}
          aria-hidden
        />

        {/* Drag handle — always visible, subtle. */}
        <span
          aria-hidden
          title="拖动排序 / 拖到任务上变子任务 / 拖到空白处变一级任务"
          className={`text-muted hover:text-accent cursor-grab active:cursor-grabbing select-none text-xs leading-none mt-1.5 transition-colors ${isDragging ? "text-accent" : ""}`}
          style={{ opacity: isDragging ? 1 : 0.35 }}
        >
          ⋮⋮
        </span>

        {childCount > 0 ? (
          <button
            type="button"
            aria-label={collapsed ? "展开子任务" : "收起子任务"}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((c) => !c);
            }}
            className="text-muted hover:text-accent text-xs leading-none mt-1.5 select-none transition-colors"
          >
            {collapsed ? "▸" : "▾"}
          </button>
        ) : (
          <span className="w-3 shrink-0" />
        )}

        <button
          type="button"
          aria-label={task.completed ? "标记为未完成" : "标记为完成"}
          className={`todo-check ${task.completed ? "done" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            void toggleComplete(task.id, !task.completed);
          }}
        />

        <div className="flex-1 min-w-0">
          <div
            className={`text-sm leading-5 break-words ${
              task.completed ? "line-through text-done" : ""
            }`}
          >
            {task.content}
          </div>

          {task.description && depth === 0 && (
            <div className="text-muted text-[13px] mt-0.5 break-words">{task.description}</div>
          )}

          {/* Metadata row */}
          {(task.due_date || task.labels.length > 0 || (childCount > 0 && depth === 0)) && (
            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
              {task.due_date && (
                <span
                  style={{ color: dueColor }}
                  className="text-[12px] inline-flex items-center gap-0.5 font-medium"
                >
                  <span aria-hidden>⚑</span>
                  {formatDue(task.due_date)}
                </span>
              )}
              {task.labels.map((label) => (
                <span
                  key={label}
                  className="badge"
                  style={{ fontSize: 11, padding: "1px 7px" }}
                >
                  {labelMap.get(label)?.name ?? label}
                </span>
              ))}
              {childCount > 0 && depth === 0 && (
                <span className="text-[12px] text-muted font-medium">
                  ⤷ {childCount} 子任务
                </span>
              )}
            </div>
          )}

          {adding && (
            <input
              autoFocus
              className="input mt-1.5"
              placeholder="添加子任务，回车保存"
              value={subText}
              onChange={(e) => setSubText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitSubtask();
                if (e.key === "Escape") {
                  setAdding(false);
                  setSubText("");
                }
              }}
            />
          )}
        </div>

        <div className="flex items-center">
          <button
            type="button"
            aria-label="移动到项目"
            onClick={(e) => {
              e.stopPropagation();
              setMoveOpen((o) => !o);
            }}
            className={`opacity-0 group-hover:opacity-100 transition-opacity text-muted hover:text-accent text-xs leading-none mt-1.5 select-none ${moveOpen ? "opacity-100" : ""}`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>

          {moveOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                onClick={() => setMoveOpen(false)}
              />
              <div className="absolute right-0 top-full mt-1 z-20 w-[200px] rounded-lg bg-surface shadow-lg py-1 border border-app">
                {projects
                  .filter((p) => !p.is_inbox)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void updateTask(task.id, { project_id: p.id }).then(() =>
                          reload(),
                        );
                        setMoveOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] text-muted hover:bg-hover hover:text-accent transition-colors"
                    >
                      <span
                        aria-hidden
                        style={{ backgroundColor: PROJECT_COLORS[p.color] ?? "#b8b8b8" }}
                        className="size-2.5 shrink-0 rounded-full"
                      />
                      {p.name}
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>

        {depth < 4 && (
          <button
            type="button"
            aria-label="添加子任务"
            onClick={(e) => {
              e.stopPropagation();
              setAdding(true);
            }}
            className="opacity-0 group-hover:opacity-100 transition-opacity text-muted hover:text-accent text-sm leading-none mt-0.5 select-none"
          >
            +
          </button>
        )}
      </div>
      {dropIndicator?.edge === "bottom" && <DropLine depth={dropIndicator.depth} />}
    </>
  );
}
