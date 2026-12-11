/** One task row, as it reads in a list, plus its nested subtasks. */

import { signal, Text, View } from "nsh";
import type { ViewRef } from "nsh";
import { Input } from "nsh/base";
import { daysFromToday, formatDue } from "../dates";
import {
  childrenOf,
  createSubtask,
  hasChildren,
  labelName,
  MAX_DEPTH,
  moveTaskToProject,
  projects,
  selectTask,
  selectedIds,
  toggleSelected,
  toggleTask,
} from "../store";
import type { Task } from "../types";
import { C, FONT } from "./palette";
import { Checkbox, Dot, Icon, priorityColor } from "./bits";

export function TaskRow(props: {
  task: Task;
  depth?: number;
  draggable?: boolean;
  selectMode?: boolean;
  registerRef?: (id: string, ref: ViewRef | null) => void;
  onDragStart?: (id: string) => void;
  onDragMove?: (y: number, x?: number) => void;
  onDragEnd?: () => void;
  /** Drag hover: this row is the reparent target (Todoist's drop tint). */
  highlight?: boolean;
}) {
  // RowBody renders the row plus its nested subtasks, so the collapse state
  // lives next to the arrow that toggles it.
  return (
    <RowBody
      task={props.task}
      depth={props.depth ?? 0}
      draggable={props.draggable}
      selectMode={props.selectMode}
      selected={props.selectMode && selectedIds().has(props.task.id)}
      registerRef={props.registerRef}
      onDragStart={props.onDragStart}
      onDragMove={props.onDragMove}
      onDragEnd={props.onDragEnd}
      highlight={props.highlight}
    />
  );
}

function RowBody(props: {
  task: Task;
  depth: number;
  compact?: boolean;
  draggable?: boolean;
  selectMode?: boolean;
  selected?: boolean;
  registerRef?: (id: string, ref: ViewRef | null) => void;
  onDragStart?: (id: string) => void;
  onDragMove?: (y: number, x?: number) => void;
  onDragEnd?: () => void;
  highlight?: boolean;
}) {
  const open = signal(false);
  const dragId = signal<string | null>(null);
  /** Collapsed state for this row's subtask list (default: expanded). */
  const collapsed = signal(false);
  /** Inline "add subtask" input state. */
  const addingSub = signal(false);
  const subText = signal("");
  /** Subtask rows read as compact: smaller checkbox and text. */
  const compact = props.depth > 0 || Boolean(props.compact);
  /** Whether this row may gain a subtask: shallow enough, editable, not done. */
  const canAddSub = props.depth < MAX_DEPTH && !props.selectMode && !props.task.completed;

  const dueLabel = () => formatDue(props.task.due_date);
  /** Days past due, for Todoist's "已延期 N 天" label. */
  const overdueDays = () => {
    const d = props.task.due_date;
    if (!d) return null;
    const delta = daysFromToday(d);
    return delta !== null && delta < 0 ? -delta : null;
  };
  const dueText = () => {
    const od = overdueDays();
    return od !== null ? `已延期 ${od} 天` : dueLabel();
  };
  const dueColor = () => {
    const od = overdueDays();
    if (od !== null) return C.danger;
    return dueLabel() === "今天" ? "#058527" : C.gold;
  };

  const onSelectPress = () => {
    if (props.selectMode) {
      toggleSelected(props.task.id);
      return;
    }
    selectTask(props.task.id);
  };

  return (
    <View
      style={{ flexDirection: "column" }}
      ref={(node: ViewRef | null) => props.registerRef?.(props.task.id, node)}
      onMouseEnter={() => open.set(true)}
      onMouseLeave={() => open.set(false)}
    >
      <View
        role="button"
        hoverStyle={{ backgroundColor: props.selected ? C.selected : C.hover }}
        onPress={onSelectPress}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          paddingVertical: 8,
          paddingRight: 6,
          paddingLeft: props.depth > 0 ? 0 : 6,
          borderRadius: 6,
          gap: 6,
          backgroundColor: props.highlight
            ? C.accentSoft
            : props.selected
              ? C.selected
              : "transparent",
          opacity: dragId() === props.task.id ? 0.45 : props.task.completed ? 0.7 : 1,
        }}
      >
        {/* Collapse arrow for the subtask list, then the leading control. */}
        <If when={hasChildren(props.task.id)}>
          <View
            role="button"
            accessibilityLabel={collapsed() ? "展开子任务" : "收起子任务"}
            onPress={() => collapsed.update((v) => !v)}
            hoverStyle={{ backgroundColor: C.hover }}
            style={{
              width: 14,
              height: 14,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 4,
              marginTop: 2,
            }}
          >
            <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT, lineHeight: 14 }}>
              {collapsed() ? "▸" : "▾"}
            </Text>
          </View>
        </If>

        {/* Select-mode checkbox, drag handle, add-subtask "+", or the priority checkbox. */}
        {props.selectMode ? (
          <SelectCheckbox checked={props.selected ?? false} onPress={() => toggleSelected(props.task.id)} />
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            {props.draggable ? (
              <DragHandle
                taskId={props.task.id}
                visible={open()}
                onDragStart={() => {
                  dragId.set(props.task.id);
                  props.onDragStart?.(props.task.id);
                }}
                onDragMove={(y, x) => props.onDragMove?.(y, x)}
                onDragEnd={() => {
                  dragId.set(null);
                  props.onDragEnd?.();
                }}
              />
            ) : null}
            <If when={open() && canAddSub && !addingSub()}>
              <AddSubtaskButton
                onPress={() => {
                  addingSub.set(true);
                  subText.set("");
                }}
              />
            </If>
            {!props.draggable ? (
              <Checkbox
                checked={props.task.completed}
                priority={props.task.priority}
                size={compact ? 15 : 18}
                onPress={() => toggleTask(props.task.id)}
              />
            ) : null}
          </View>
        )}

        <View style={{ flex: 1, flexDirection: "column", gap: 3 }}>
          <Text
            style={{
              fontSize: compact ? 13 : 14,
              color: props.task.completed ? C.done : C.text,
              fontFamily: FONT,
              lineHeight: compact ? 19 : 20,
              textDecorationLine: props.task.completed ? "line-through" : "none",
            }}
          >
            {props.task.content}
          </Text>

          <If when={props.task.description.length > 0 && !compact}>
            <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>
              {props.task.description}
            </Text>
          </If>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <If when={props.task.due_date !== null}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <Icon glyph="⚑" size={10} color={dueColor()} />
                <Text
                  style={{
                    fontSize: 12,
                    color: dueColor(),
                    fontFamily: FONT,
                  }}
                >
                  {dueText()}
                </Text>
                <If when={props.task.recurrence !== null}>
                  <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>🔁</Text>
                </If>
              </View>
            </If>
            <If when={props.task.completed_at !== null && props.task.completed}>
              <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                已完成{props.task.due_date ? ` · 原定 ${formatDue(props.task.due_date)}` : ""}
              </Text>
            </If>
            <If when={props.task.priority < 4 && !compact}>
              <Text style={{ fontSize: 11, color: priorityColor(props.task.priority), fontFamily: FONT, fontWeight: 600 }}>
                {`P${props.task.priority}`}
              </Text>
            </If>
            <If when={props.task.labels.length > 0}>
              <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
                <Each of={props.task.labels} key="index">
                  {(label) => (
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1,
                        borderRadius: 4,
                        backgroundColor: C.hover,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                        {labelName(label())}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
            <If when={props.task.assignees.length > 0}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <Each of={props.task.assignees} key={(a) => a.id}>
                  {(assignee) => (
                    <View
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: 8,
                        backgroundColor: "#4073ff",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 9, color: "#ffffff", fontFamily: FONT, fontWeight: 700 }}>
                        {assignee().name.slice(0, 1)}
                      </Text>
                    </View>
                  )}
                </Each>
                <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                  {props.task.assignees.map((a) => a.name).join("、")}
                </Text>
              </View>
            </If>
            <If when={props.task.child_count > 0 && props.depth === 0}>
              <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
                {`⤷ ${subtaskProgress(props.task.id)}`}
              </Text>
            </If>
          </View>
        </View>

        {/* Hover actions, the way Todoist reveals them on a row. */}
        <If when={open() && !props.task.completed && !props.selectMode}>
          <View style={{ flexDirection: "row", gap: 2, alignItems: "center" }}>
            <MoveButton task={props.task} />
            <View
              role="button"
              accessibilityLabel="任务详情"
              onPress={() => selectTask(props.task.id)}
              hoverStyle={{ backgroundColor: C.hover }}
              style={{ padding: 4, borderRadius: 6 }}
            >
              <Icon glyph="⋯" size={14} />
            </View>
          </View>
        </If>
      </View>

      {/* Inline subtask input, opened by the "+" on the row above. */}
      <If when={addingSub()}>
        <Input
          value={subText()}
          autoFocus
          placeholder="添加子任务，回车保存"
          onChange={({ value }) => subText.set(value)}
          onSubmit={async () => {
            const content = subText().trim();
            if (!content) return;
            await createSubtask(props.task.id, content);
            subText.set("");
            addingSub.set(false);
            collapsed.set(false);
          }}
          style={{
            color: C.text,
            fontFamily: FONT,
            backgroundColor: C.surface,
            borderWidth: 1,
            borderColor: C.inputBorder,
            borderRadius: 6,
            fontSize: 13,
            paddingVertical: 5,
            paddingHorizontal: 8,
            marginTop: 2,
          }}
        />
      </If>

      {/* Nested subtasks, indented one level; hidden while collapsed. */}
      <If when={!collapsed()}>
        <If when={props.depth < MAX_DEPTH && childrenOf(props.task.id).length > 0}>
          <View style={{ flexDirection: "column", paddingLeft: 24 + props.depth * 24 }}>
            <Each of={childrenOf(props.task.id)} key={(t) => t.id}>
              {(child) => (
                <If when={!child().completed}>
                  <RowBody
                    task={child()}
                    depth={props.depth + 1}
                    draggable={props.draggable}
                    selectMode={props.selectMode}
                    selected={props.selectMode && selectedIds().has(child().id)}
                    registerRef={props.registerRef}
                    onDragStart={props.onDragStart}
                    onDragMove={props.onDragMove}
                    onDragEnd={props.onDragEnd}
                  />
                </If>
              )}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}

/** The little "+" that opens the inline subtask input; fades in on row hover. */
function AddSubtaskButton(props: { onPress: () => void }) {
  const hovering = signal(false);
  return (
    <View
      role="button"
      accessibilityLabel="添加子任务"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.hover }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        width: 16,
        height: 16,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 4,
        marginTop: 1,
      }}
    >
      <Text style={{ fontSize: 14, color: hovering() ? C.accent : C.muted, fontFamily: FONT, lineHeight: 14 }}>
        ＋
      </Text>
    </View>
  );
}

/** The little grip that starts a drag; fades in while the row is hovered. */
function DragHandle(props: {
  taskId: string;
  visible: boolean;
  onDragStart: () => void;
  onDragMove: (y: number, x: number) => void;
  onDragEnd: () => void;
}) {
  return (
    <View
      testID={`drag-handle-${props.taskId}`}
      onTouchStart={(e) => {
        e.stopPropagation();
        props.onDragStart();
      }}
      onTouchMove={(e) => {
        const t = e.touches[0] ?? e.changedTouches[0];
        if (t) props.onDragMove(t.pageY, t.pageX);
      }}
      onTouchEnd={(e) => {
        e.stopPropagation();
        props.onDragEnd();
      }}
      onTouchCancel={() => props.onDragEnd()}
      style={{
        width: 22,
        height: 22,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        marginTop: 1,
        opacity: props.visible ? 1 : 0,
      }}
    >
      <Text style={{ fontSize: 12, color: C.faint, fontFamily: FONT, lineHeight: 14 }}>⋮⋮</Text>
    </View>
  );
}

function SelectCheckbox(props: { checked: boolean; onPress: () => void }) {
  return (
    <View
      role="checkbox"
      accessibilityState={{ checked: props.checked }}
      accessibilityLabel={props.checked ? "取消选择" : "选择任务"}
      onPress={props.onPress}
      style={{
        width: 22,
        height: 22,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        marginTop: 1,
      }}
    >
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 4,
          borderWidth: 1.5,
          borderColor: props.checked ? C.accent : C.faint,
          backgroundColor: props.checked ? C.accent : C.hover,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If when={props.checked}>
          <Text style={{ fontSize: 11, color: "#ffffff", fontWeight: 700, lineHeight: 13 }}>✓</Text>
        </If>
      </View>
    </View>
  );
}

function MoveButton(props: { task: Task }) {
  const menu = signal(false);
  return (
    <View style={{ position: "relative" }}>
      <View
        role="button"
        accessibilityLabel="移动到项目"
        onPress={() => menu.update((v) => !v)}
        hoverStyle={{ backgroundColor: C.hover }}
        style={{ padding: 4, borderRadius: 6 }}
      >
        <Icon glyph="⇥" size={13} />
      </View>
      <If when={menu()}>
        <View
          style={{
            position: "absolute",
            top: 26,
            right: 0,
            zIndex: 20,
            width: 200,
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
          <Each of={projects().filter((p) => p.id !== props.task.project_id)} key={(p) => p.id}>
            {(project) => (
              <View
                role="button"
                hoverStyle={{ backgroundColor: C.hover }}
                onPress={() => {
                  moveTaskToProject(props.task.id, project().id);
                  menu.set(false);
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 7 }}
              >
                <Dot color={dotColor(project().color)} />
                <Text style={{ fontSize: 13, color: C.text, fontFamily: FONT }}>{project().name}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

function subtaskProgress(taskId: string): string {
  const kids = childrenOf(taskId);
  const done = kids.filter((k) => k.completed).length;
  return `${done}/${kids.length}`;
}

export function dotColor(name: string): string {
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
