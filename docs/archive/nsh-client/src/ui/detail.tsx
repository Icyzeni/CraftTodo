/** The task detail modal: everything about one task, edited in place. */

import { Picker, Scroll, computed, effect, openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { api } from "../api";
import { formatDue, shiftDays, todayString } from "../dates";
import {
  attachments,
  childrenOf,
  commentsOf,
  createComment,
  createTask,
  deleteAttachment,
  deleteComment,
  deleteTask,
  labels,
  loadAttachments,
  loadComments,
  membersOfProject,
  projects,
  selectTask,
  selectedTaskList,
  setAssignees,
  toggleTask,
  updateTask,
  uploadAttachment,
  users,
} from "../store";
import type { Task } from "../types";
import { PRIORITY_COLORS, PRIORITY_NAMES } from "../types";
import type { JSX } from "nsh";
import { Checkbox, Dot } from "./bits";
import { C, FONT } from "./palette";

export function DetailPanel() {
  // The Each re-evaluates `of` when the selection changes; the key makes
  // PanelBody remount when the selection moves to another task.
  return (
    <Each of={selectedTaskList()} key={(t) => t.id}>
      {(task) => <PanelBody task={task()} />}
    </Each>
  );
}

function PanelBody(props: { task: Task }) {
  const task = props.task;
  const addingSub = signal(false);
  const subText = signal("");
  const editingDue = signal(false);
  const dateDraft = signal(task.due_date ?? todayString());
  const customDue = signal(false);
  const commentText = signal("");
  const mentionQuery = computed(() => {
    const text = commentText();
    const at = text.lastIndexOf("@");
    return at >= 0 ? text.slice(at + 1) : "";
  });
  const mentionMatches = computed(() => {
    const q = mentionQuery().trim().toLowerCase();
    if (!q) return [];
    return users().filter((u) => u.name.toLowerCase().includes(q)).slice(0, 5);
  });

  // Load the task's comments whenever the selection changes.
  effect(() => {
    const id = task.id;
    void loadComments(id);
  });

  // Load the task's attachments whenever the selection changes.
  effect(() => {
    const id = task.id;
    void loadAttachments(id);
  });

  function insertMention(name: string) {
    const text = commentText();
    const at = text.lastIndexOf("@");
    commentText.set(text.slice(0, at + 1) + name + " ");
  }
  const repeatCustom = signal(false);
  const repeatN = signal(1);
  const repeatUnit = signal<"days" | "weeks" | "months">("days");
  const repeatEditing = signal(false);

  return (
    <View
      testID="detail-backdrop"
      onPress={() => selectTask(null)}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 50,
        backgroundColor: C.backdrop,
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <View
        testID="detail-panel"
        style={{
          width: "92%",
          maxWidth: 540,
          height: "86%",
          borderRadius: 12,
          backgroundColor: C.surfaceAlt,
          boxShadow: C.shadow,
          flexDirection: "column",
          position: "relative",
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>任务详情</Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <TextButton glyph="✕" label="关闭" onPress={() => selectTask(null)} />
            <TextButton
              glyph="🗑"
              label="删除任务"
              color={C.danger}
              onPress={() => {
                deleteTask(task.id);
                selectTask(null);
              }}
            />
          </View>
        </View>

        <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Checkbox
              checked={task.completed}
              priority={task.priority}
              onPress={() => toggleTask(task.id)}
            />
            <Input
              value={task.content}
              multiline
              onChange={({ value }) => {
                if (value.trim()) updateTask(task.id, { content: value });
              }}
              style={{
                flex: 1,
                fontSize: 16,
                fontWeight: 600,
                color: C.text,
                fontFamily: FONT,
                lineHeight: 22,
                paddingVertical: 2,
              }}
            />
          </View>

          <DetailRow icon="📅" label="日期">
            <View style={{ position: "relative" }}>
              <View
                role="button"
                accessibilityLabel="设置截止日期"
                onPress={() => editingDue.update((v) => !v)}
                hoverStyle={{ backgroundColor: C.hover }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: task.due_date ? C.accentSoft : C.inputBorder,
                  backgroundColor: task.due_date ? C.accentSoft : C.surface,
                }}
              >
                <Text style={{ fontSize: 12, fontFamily: FONT }}>📅</Text>
                <Text style={{ fontSize: 12, color: task.due_date ? C.accent : C.muted, fontFamily: FONT }}>
                  {formatDue(task.due_date) || "无日期"}
                  {task.due_time ? ` ${task.due_time}` : ""}
                </Text>
              </View>
              <If when={editingDue()}>
                <View
                  style={{
                    position: "absolute",
                    top: 36,
                    left: 0,
                    width: 190,
                    zIndex: 100,
                    borderRadius: 10,
                    backgroundColor: C.surface,
                    borderWidth: 1,
                    borderColor: C.border,
                    boxShadow: C.shadow,
                    paddingVertical: 4,
                  }}
                >
                  <PopoverRow
                    label="今天"
                    selected={task.due_date === todayString()}
                    onPress={() => {
                      updateTask(task.id, { due_date: todayString() });
                      editingDue.set(false);
                      customDue.set(false);
                    }}
                  />
                  <PopoverRow
                    label="明天"
                    selected={task.due_date === shiftDays(1)}
                    onPress={() => {
                      updateTask(task.id, { due_date: shiftDays(1) });
                      editingDue.set(false);
                      customDue.set(false);
                    }}
                  />
                  <PopoverRow
                    label="下周"
                    selected={task.due_date === shiftDays(7)}
                    onPress={() => {
                      updateTask(task.id, { due_date: shiftDays(7) });
                      editingDue.set(false);
                      customDue.set(false);
                    }}
                  />
                  <PopoverRow
                    label="清除日期"
                    selected={task.due_date === null}
                    onPress={() => {
                      updateTask(task.id, { due_date: null, due_time: null });
                      editingDue.set(false);
                      customDue.set(false);
                    }}
                  />
                  <PopoverRow
                    label="自定义日期"
                    selected={isCustomDate(task.due_date)}
                    onPress={() => customDue.update((v) => !v)}
                  />
                  <If when={customDue()}>
                    <View
                      style={{
                        flexDirection: "row",
                        gap: 6,
                        alignItems: "center",
                        paddingHorizontal: 10,
                        paddingBottom: 10,
                      }}
                    >
                      <Input
                        value={dateDraft()}
                        placeholder="2026-12-25"
                        onChange={({ value }) => dateDraft.set(value)}
                        onSubmit={() => {
                          const value = dateDraft().trim();
                          if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
                            updateTask(task.id, { due_date: value });
                            editingDue.set(false);
                            customDue.set(false);
                          }
                        }}
                        style={inputStyle({ width: 120, fontSize: 12.5, paddingHorizontal: 8, paddingVertical: 4 })}
                      />
                    </View>
                  </If>
                </View>
              </If>
            </View>
          </DetailRow>

          <DetailRow icon="🔁" label="重复">
            <View style={{ position: "relative" }}>
              <View
                role="button"
                accessibilityLabel="设置重复规则"
                onPress={() => repeatCustom.update((v) => !v)}
                hoverStyle={{ backgroundColor: C.hover }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: task.recurrence ? C.accentSoft : C.inputBorder,
                  backgroundColor: task.recurrence ? C.accentSoft : C.surface,
                }}
              >
                <Text style={{ fontSize: 12, fontFamily: FONT }}>🔁</Text>
                <Text style={{ fontSize: 12, color: task.recurrence ? C.accent : C.muted, fontFamily: FONT }}>
                  {task.recurrence ? describeRecurrence(task.recurrence) : "不重复"}
                </Text>
              </View>
              <If when={repeatCustom()}>
                <View
                  style={{
                    position: "absolute",
                    top: 36,
                    left: 0,
                    width: 200,
                    zIndex: 100,
                    borderRadius: 10,
                    backgroundColor: C.surface,
                    borderWidth: 1,
                    borderColor: C.border,
                    boxShadow: C.shadow,
                    paddingVertical: 4,
                  }}
                >
                  <PopoverRow
                    label="不重复"
                    selected={task.recurrence === null}
                    onPress={() => {
                      updateTask(task.id, { recurrence: null });
                      repeatCustom.set(false);
                      repeatEditing.set(false);
                    }}
                  />
                  <PopoverRow
                    label="每天"
                    selected={task.recurrence === "daily"}
                    onPress={() => {
                      updateTask(task.id, { recurrence: "daily" });
                      repeatCustom.set(false);
                      repeatEditing.set(false);
                    }}
                  />
                  <PopoverRow
                    label="每周"
                    selected={task.recurrence === "weekly"}
                    onPress={() => {
                      updateTask(task.id, { recurrence: "weekly" });
                      repeatCustom.set(false);
                      repeatEditing.set(false);
                    }}
                  />
                  <PopoverRow
                    label="每月"
                    selected={task.recurrence === "monthly"}
                    onPress={() => {
                      updateTask(task.id, { recurrence: "monthly" });
                      repeatCustom.set(false);
                      repeatEditing.set(false);
                    }}
                  />
                  <PopoverRow
                    label="自定义"
                    selected={isCustomRecurrence(task.recurrence)}
                    onPress={() => {
                      const m = /^every_(\d+)_(days|weeks|months)$/.exec(task.recurrence ?? "");
                      if (m) {
                        repeatN.set(Number(m[1]));
                        repeatUnit.set(m[2] as "days" | "weeks" | "months");
                      }
                      repeatEditing.set(true);
                    }}
                  />
                  <If when={repeatEditing()}>
                    <View
                      style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 6,
                        alignItems: "center",
                        paddingHorizontal: 10,
                        paddingBottom: 10,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: C.text, fontFamily: FONT }}>每</Text>
                      <Input
                        value={String(repeatN())}
                        keyboardType="number-pad"
                        onChange={({ value }) => {
                          const n = Number(value);
                          if (Number.isInteger(n) && n >= 1) repeatN.set(n);
                        }}
                        onSubmit={() => {
                          updateTask(task.id, { recurrence: `every_${repeatN()}_${repeatUnit()}` });
                          repeatCustom.set(false);
                          repeatEditing.set(false);
                        }}
                        style={inputStyle({
                          width: 44,
                          fontSize: 12.5,
                          textAlign: "center",
                          paddingHorizontal: 6,
                          paddingVertical: 4,
                        })}
                      />
                      <ChoicePill
                        label="天"
                        compact
                        selected={repeatUnit() === "days"}
                        onPress={() => repeatUnit.set("days")}
                      />
                      <ChoicePill
                        label="周"
                        compact
                        selected={repeatUnit() === "weeks"}
                        onPress={() => repeatUnit.set("weeks")}
                      />
                      <ChoicePill
                        label="月"
                        compact
                        selected={repeatUnit() === "months"}
                        onPress={() => repeatUnit.set("months")}
                      />
                      <ChoicePill
                        label="确定"
                        compact
                        selected={false}
                        onPress={() => {
                          updateTask(task.id, { recurrence: `every_${repeatN()}_${repeatUnit()}` });
                          repeatCustom.set(false);
                          repeatEditing.set(false);
                        }}
                      />
                    </View>
                  </If>
                </View>
              </If>
            </View>
          </DetailRow>

          <DetailRow icon="⚑" label="优先级">
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", flex: 1 }}>
              <Each of={[1, 2, 3, 4]} key="index">
                {(p) => (
                  <ChoicePill
                    label={PRIORITY_NAMES[p()] ?? `P${p()}`}
                    selected={task.priority === p()}
                    onPress={() => updateTask(task.id, { priority: p() })}
                    dot={PRIORITY_COLORS[p()]}
                  />
                )}
              </Each>
            </View>
          </DetailRow>

          <DetailRow icon="🏷" label="标签">
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", flex: 1 }}>
              <Each of={labels()} key={(l) => l.id}>
                {(label) => (
                  <ChoicePill
                    label={label().name}
                    selected={task.labels.includes(label().id)}
                    onPress={() => {
                      const on = task.labels.includes(label().id);
                      updateTask(task.id, {
                        labels: on
                          ? task.labels.filter((l) => l !== label().id)
                          : [...task.labels, label().id],
                      });
                    }}
                  />
                )}
              </Each>
            </View>
          </DetailRow>

          <DetailRow icon="📁" label="项目">
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", flex: 1 }}>
              <Each of={projects()} key={(p) => p.id}>
                {(project) => (
                  <ChoicePill
                    label={project().name}
                    selected={project().id === task.project_id}
                    onPress={() => updateTask(task.id, { project_id: project().id })}
                    dot={dotColor(project().color)}
                  />
                )}
              </Each>
            </View>
          </DetailRow>

          <DetailRow icon="👤" label="负责人">
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", flex: 1 }}>
              <Each of={membersOfProject(task.project_id)} key={(m) => m.user_id}>
                {(member) => {
                  const assigned = task.assignees.some((a) => a.id === member().user_id);
                  return (
                    <ChoicePill
                      label={member().name}
                      selected={assigned}
                      onPress={() => {
                        const ids = assigned
                          ? task.assignees.map((a) => a.id).filter((id) => id !== member().user_id)
                          : [...task.assignees.map((a) => a.id), member().user_id];
                        setAssignees(task.id, ids);
                      }}
                    />
                  );
                }}
              </Each>
              <If when={membersOfProject(task.project_id).length === 0}>
                <Text style={{ fontSize: 11.5, color: C.muted, fontFamily: FONT }}>
                  先共享项目，再指派负责人
                </Text>
              </If>
            </View>
          </DetailRow>

          <DetailRow icon="📝" label="描述">
            <Input
              value={task.description}
              placeholder="添加描述"
              multiline
              onChange={({ value }) => updateTask(task.id, { description: value })}
              style={inputStyle({
                flex: 1,
                fontSize: 13,
                lineHeight: 19,
                minHeight: 54,
                paddingVertical: 6,
                paddingHorizontal: 8,
              })}
            />
          </DetailRow>

          <DetailRow icon="🔻" label={`子任务 ${childrenOf(task.id).length}`}>
            <View style={{ flex: 1, flexDirection: "column", gap: 2 }}>
              <Each of={childrenOf(task.id)} key={(t) => t.id}>
                {(child) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingVertical: 3,
                    }}
                  >
                    <Checkbox
                      checked={child().completed}
                      priority={child().priority}
                      size={14}
                      onPress={() => toggleTask(child().id)}
                    />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 13,
                        color: child().completed ? C.muted : C.text,
                        fontFamily: FONT,
                        textDecorationLine: child().completed ? "line-through" : "none",
                      }}
                    >
                      {child().content}
                    </Text>
                    <View
                      role="button"
                      accessibilityLabel="删除子任务"
                      onPress={() => deleteTask(child().id)}
                      style={{ paddingHorizontal: 4 }}
                    >
                      <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>×</Text>
                    </View>
                  </View>
                )}
              </Each>

              <If when={addingSub()}>
                <Input
                  value={subText()}
                  autoFocus
                  placeholder="子任务，回车保存"
                  onChange={({ value }) => subText.set(value)}
                  onSubmit={async () => {
                    const content = subText().trim();
                    if (!content) return;
                    await createTask({
                      content,
                      project_id: task.project_id,
                      parent_id: task.id,
                    });
                    subText.set("");
                    addingSub.set(false);
                  }}
                  style={inputStyle({
                    fontSize: 13,
                    paddingVertical: 5,
                    paddingHorizontal: 8,
                    marginTop: 4,
                  })}
                />
              </If>
              <View
                role="button"
                onPress={() => addingSub.update((v) => !v)}
                hoverStyle={{ backgroundColor: C.hover }}
                style={{
                  paddingVertical: 6,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: C.inputBorder,
                  borderStyle: "dashed",
                  alignSelf: "flex-start",
                }}
              >
                <Text style={{ fontSize: 12.5, color: C.accent, fontFamily: FONT }}>＋ 添加子任务</Text>
              </View>
            </View>
          </DetailRow>

          <DetailRow icon="💬" label="评论">
            <View style={{ flex: 1, flexDirection: "column", gap: 8 }}>
              <Each of={commentsOf(task.id)} key={(c) => c.id}>
                {(comment) => (
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 8,
                      paddingVertical: 6,
                      paddingHorizontal: 8,
                      borderRadius: 8,
                      backgroundColor: C.surface,
                      borderWidth: 1,
                      borderColor: C.inputBorder,
                    }}
                  >
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 10,
                        backgroundColor: "#4073ff",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 11, color: "#ffffff", fontFamily: FONT, fontWeight: 600 }}>
                        {initialsOf(comment().user_name)}
                      </Text>
                    </View>
                    <View style={{ flex: 1, flexDirection: "column", gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontSize: 12.5, fontWeight: 600, color: C.text, fontFamily: FONT }}>
                          {comment().user_name}
                        </Text>
                        <Text style={{ fontSize: 10.5, color: C.muted, fontFamily: FONT }}>
                          {commentTime(comment().created_at)}
                        </Text>
                        <View style={{ flex: 1 }} />
                        <View
                          role="button"
                          accessibilityLabel="删除评论"
                          onPress={() => deleteComment(comment().id)}
                          style={{ paddingHorizontal: 4 }}
                        >
                          <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>×</Text>
                        </View>
                      </View>
                      <Text style={{ fontSize: 13, color: C.text, fontFamily: FONT, lineHeight: 19 }}>
                        {comment().content}
                      </Text>
                    </View>
                  </View>
                )}
              </Each>
              <If when={commentsOf(task.id).length === 0}>
                <Text style={{ fontSize: 11.5, color: C.muted, fontFamily: FONT, paddingVertical: 2 }}>
                  暂无评论
                </Text>
              </If>

              <Input
                value={commentText()}
                placeholder="写评论…（@ 提及成员）"
                onChange={({ value }) => commentText.set(value)}
                onSubmit={() => {
                  const content = commentText().trim();
                  if (!content) return;
                  createComment(task.id, content);
                  commentText.set("");
                }}
                style={inputStyle({
                  fontSize: 13,
                  paddingVertical: 6,
                  paddingHorizontal: 8,
                })}
              />

              {/* @mention: members matching the text after the last "@". */}
              <If when={mentionMatches().length > 0}>
                <View
                  style={{
                    flexDirection: "column",
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: C.inputBorder,
                    backgroundColor: C.surface,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      color: C.muted,
                      fontFamily: FONT,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                    }}
                  >
                    提及成员
                  </Text>
                  <Each of={mentionMatches()} key={(u) => u.id}>
                    {(user) => (
                      <View
                        role="button"
                        onPress={() => insertMention(user().name)}
                        hoverStyle={{ backgroundColor: C.hover }}
                        style={{ paddingHorizontal: 8, paddingVertical: 6 }}
                      >
                        <Text style={{ fontSize: 13, color: C.text, fontFamily: FONT }}>
                          @{user().name}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </DetailRow>

          <DetailRow icon="📎" label="附件">
            <View style={{ flex: 1, flexDirection: "column", gap: 6 }}>
              <Each of={attachments()} key={(a) => a.id}>
                {(att) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingVertical: 5,
                      paddingHorizontal: 8,
                      borderRadius: 7,
                      backgroundColor: C.surface,
                      borderWidth: 1,
                      borderColor: C.inputBorder,
                    }}
                  >
                    <Text style={{ fontSize: 14, fontFamily: FONT }}>📎</Text>
                    <View
                      role="button"
                      onPress={() => {
                        void openUrl(api.attachmentUrl(att().id));
                      }}
                      style={{ flex: 1 }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          color: C.text,
                          fontFamily: FONT,
                          flexShrink: 1,
                        }}
                      >
                        {att().filename}
                      </Text>
                      <Text style={{ fontSize: 10.5, color: C.muted, fontFamily: FONT }}>
                        {formatFileSize(att().size)}
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel="删除附件"
                      onPress={() => deleteAttachment(att().id)}
                      hoverStyle={{ backgroundColor: C.hover }}
                      style={{ paddingHorizontal: 4 }}
                    >
                      <Text style={{ fontSize: 12, color: C.muted, fontFamily: FONT }}>×</Text>
                    </View>
                  </View>
                )}
              </Each>

              <View
                role="button"
                onPress={() => pickFile((file) => uploadAttachment(task.id, file))}
                hoverStyle={{ backgroundColor: C.hover }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  paddingVertical: 8,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: C.inputBorder,
                  borderStyle: "dashed",
                  alignSelf: "flex-start",
                }}
              >
                <Text style={{ fontSize: 12.5, color: C.accent, fontFamily: FONT }}>
                  ＋ 上传文件
                </Text>
              </View>
            </View>
          </DetailRow>

          <View style={{ marginTop: 18, paddingTop: 12, borderTopWidth: 1, borderColor: C.border }}>
            <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
              {`创建于 ${task.created_at.replace("T", " ").replace("Z", "")}`}
            </Text>
          </View>
        </Scroll>

        {/* Closes whichever popover is open when clicking outside it. */}
        <If when={editingDue() || repeatCustom()}>
          <View
            role="button"
            accessibilityLabel="关闭弹层"
            onPress={() => {
              editingDue.set(false);
              customDue.set(false);
              repeatCustom.set(false);
              repeatEditing.set(false);
            }}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 90,
            }}
          />
        </If>
      </View>
    </View>
  );
}

/** One field row of the modal: icon + label + control, divided from the next. */
function DetailRow(props: { icon: string; label: string; children?: JSX.Element }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 10,
        borderTopWidth: 1,
        borderColor: C.border,
      }}
    >
      <Text style={{ fontSize: 14, fontFamily: FONT }}>{props.icon}</Text>
      <Text style={{ fontSize: 12, color: C.label, fontFamily: FONT }}>{props.label}</Text>
      {props.children}
    </View>
  );
}

/** Shared chrome for every text input in the modal. */
function inputStyle(extra: Record<string, number | string>) {
  return {
    color: C.text,
    fontFamily: FONT,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.inputBorder,
    borderRadius: 6,
    ...extra,
  };
}

/** "daily" → 每天, "every_3_days" → 每 3 天, … */
function describeRecurrence(rule: string): string {
  if (rule === "daily") return "每天";
  if (rule === "weekly") return "每周";
  if (rule === "monthly") return "每月";
  const m = /^every_(\d+)_(days|weeks|months)$/.exec(rule);
  if (m) {
    const unit = m[2] === "days" ? "天" : m[2] === "weeks" ? "周" : "月";
    return `每 ${m[1]} ${unit}`;
  }
  return rule;
}

/** A due date that is set but not one of the quick options. */
function isCustomDate(value: string | null): boolean {
  return (
    value !== null &&
    value !== todayString() &&
    value !== shiftDays(1) &&
    value !== shiftDays(7)
  );
}

/** "every_3_days" and friends — a recurrence expressed as N units. */
function isCustomRecurrence(rule: string | null): boolean {
  return /^every_\d+_(days|weeks|months)$/.test(rule ?? "");
}

/** A small capsule toggle (priority, labels, projects, members). */
function ChoicePill(props: {
  label: string;
  selected: boolean;
  onPress: () => void;
  dot?: string;
  compact?: boolean;
}) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.selected ? C.accentSoft : C.hover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: props.compact ? 6 : 8,
        paddingVertical: props.compact ? 2 : 3,
        borderRadius: 5,
        backgroundColor: props.selected ? C.accentSoft : "transparent",
      }}
    >
      <If when={props.dot !== undefined}>
        <Dot color={props.dot ?? C.muted} size={7} />
      </If>
      <Text
        style={{
          fontSize: props.compact ? 11.5 : 12,
          color: props.selected ? C.accent : C.muted,
          fontFamily: FONT,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** One selectable row inside a popover: hover highlight, ✓ + accent when picked. */
function PopoverRow(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.hover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 6,
      }}
    >
      <Text style={{ fontSize: 12, color: props.selected ? C.accent : C.text, fontFamily: FONT }}>
        {props.selected ? "✓ " : ""}{props.label}
      </Text>
    </View>
  );
}

/** A text-only button (header close / delete). */
function TextButton(props: {
  glyph: string;
  label: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.hover }}
      style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6 }}
    >
      <Text style={{ fontSize: 12.5, color: props.color ?? C.label, fontFamily: FONT }}>
        {props.glyph} {props.label}
      </Text>
    </View>
  );
}

function dotColor(name: string): string {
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

/** First character of a display name, for a comment's avatar circle. */
function initialsOf(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

/** `12-05 14:30` for a comment's RFC3339 timestamp. */
function commentTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Human-readable file size: 123 B / 45.6 KB / 1.2 MB. */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Opens the OS file picker and hands the chosen file to `onFile`. */
function pickFile(onFile: (file: File) => void): void {
  void Picker.pickFiles().then((files) => {
    const file = files[0]?.file;
    if (file) onFile(file);
  });
}
