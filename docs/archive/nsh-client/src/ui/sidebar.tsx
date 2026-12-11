/** The left rail: smart views, labels, projects, filters. */

import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { api, clearToken } from "../api";
import { disconnect } from "../ws";
import {
  authed,
  createFilter,
  createLabel,
  createProject,
  deleteFilter,
  deleteProject,
  filters,
  inviteMember,
  labels,
  membersOfProject,
  projects,
  recolorProject,
  removeMember,
  renameProject,
  sections,
  sharedProjectId,
  tasks,
  users,
  view,
} from "../store";
import { PROJECT_COLORS, PROJECT_COLOR_NAMES } from "../types";
import type { JSX } from "nsh";
import { C, dark, FONT, toggleDarkMode } from "./palette";
import { Dot, Icon } from "./bits";
import { dotColor } from "./task-row";

function countFor(viewKind: string, id?: string): number {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return tasks().filter((t) => {
    if (t.completed) return false;
    if (viewKind === "today") return t.due_date !== null && t.due_date <= today;
    if (viewKind === "inbox") return t.project_id === id;
    if (viewKind === "project") return t.project_id === id;
    if (viewKind === "label") return t.labels.includes(id ?? "");
    return false;
  }).length;
}

function active(kind: string, id?: string): boolean {
  const v = view();
  if (v.kind !== kind) return false;
  if (kind === "project") return (v as { id: string }).id === id;
  if (kind === "label") return (v as { name: string }).name === id;
  if (kind === "filter") return (v as { id: string }).id === id;
  return true;
}

export function Sidebar() {
  const inboxId = () => projects().find((p) => p.is_inbox)?.id;
  const creating = signal(false);
  const newName = signal("");
  const newColor = signal("charcoal");
  const labelCreating = signal(false);
  const newLabel = signal("");
  const filterCreating = signal(false);
  const newFilterName = signal("");
  const newFilterQuery = signal("");

  return (
    <View
      style={{
        width: 266,
        flexShrink: 0,
        height: "100%",
        backgroundColor: C.sidebar,
        borderRightWidth: 1,
        borderColor: C.border,
        paddingTop: 12,
        flexDirection: "column",
      }}
    >
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 10, paddingBottom: 24, gap: 2 }}>
        <NavItem
          glyph="📥"
          label="收件箱"
          color="#246fe0"
          count={countFor("inbox", inboxId())}
          selected={active("inbox")}
          onPress={() => view.set({ kind: "inbox" })}
        />
        <NavItem
          glyph="☀"
          label="今天"
          color="#058527"
          count={countFor("today")}
          selected={active("today")}
          onPress={() => view.set({ kind: "today" })}
        />
        <NavItem
          glyph="📅"
          label="即将到来"
          color="#692fc2"
          selected={active("upcoming")}
          onPress={() => view.set({ kind: "upcoming" })}
        />
        <NavItem
          glyph="📆"
          label="日历"
          color="#058527"
          selected={active("calendar")}
          onPress={() => view.set({ kind: "calendar" })}
        />
        <NavItem
          glyph="☑"
          label="全部任务"
          color={C.muted}
          selected={active("all")}
          onPress={() => view.set({ kind: "all" })}
        />
        <NavItem
          glyph="📋"
          label="看板"
          color="#4073ff"
          selected={active("kanban")}
          onPress={() => view.set({ kind: "kanban" })}
        />
        <NavItem
          glyph="📊"
          label="统计"
          color="#dc4c3e"
          selected={active("stats")}
          onPress={() => view.set({ kind: "stats" })}
        />

        <SectionHeader label="标签" onAdd={() => labelCreating.update((v) => !v)} />
        <If when={labelCreating()}>
          <View style={{ paddingHorizontal: 8, paddingBottom: 6 }}>
            <Input
              value={newLabel()}
              placeholder="标签名，回车保存"
              autoFocus
              onChange={({ value }) => newLabel.set(value)}
              onSubmit={async () => {
                const name = newLabel().trim();
                if (name) {
                  await createLabel(name, "grey");
                  newLabel.set("");
                  labelCreating.set(false);
                }
              }}
              style={{
                fontSize: 13,
                color: dark() ? "#f2f2f7" : "#202020",
                backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
                borderWidth: 1,
                borderColor: dark() ? "#3a3a3c" : "#e0e0e0",
                borderRadius: 6,
                paddingHorizontal: 8,
                paddingVertical: 5,
                fontFamily: FONT,
              }}
            />
          </View>
        </If>
        <Each of={labels()} key={(l) => l.id}>
          {(label) => (
            <NavItem
              glyph="⌗"
              label={label().name}
              color="#a8a8a8"
              count={countFor("label", label().id)}
              selected={active("label", label().name)}
              onPress={() => view.set({ kind: "label", name: label().name })}
            />
          )}
        </Each>

        <SectionHeader label="过滤器" onAdd={() => filterCreating.update((v) => !v)} />
        <If when={filterCreating()}>
          <View style={{ paddingHorizontal: 8, paddingBottom: 6 }}>
            <Input
              value={newFilterName()}
              placeholder="过滤器名称"
              autoFocus
              onChange={({ value }) => newFilterName.set(value)}
              style={{
                fontSize: 13,
                color: dark() ? "#f2f2f7" : "#202020",
                backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
                borderWidth: 1,
                borderColor: dark() ? "#3a3a3c" : "#e0e0e0",
                borderRadius: 6,
                paddingHorizontal: 8,
                paddingVertical: 5,
                fontFamily: FONT,
              }}
            />
            <Input
              value={newFilterQuery()}
              placeholder="如 p1 & due:tomorrow @工作"
              onChange={({ value }) => newFilterQuery.set(value)}
              onSubmit={() => {
                const name = newFilterName().trim();
                const query = newFilterQuery().trim();
                if (name && query) {
                  const filter = createFilter(name, query);
                  if (filter) view.set({ kind: "filter", id: filter.id });
                  newFilterName.set("");
                  newFilterQuery.set("");
                  filterCreating.set(false);
                }
              }}
              style={{
                marginTop: 6,
                fontSize: 12.5,
                color: dark() ? "#8e8e93" : "#666666",
                backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
                borderWidth: 1,
                borderColor: dark() ? "#3a3a3c" : "#e0e0e0",
                borderRadius: 6,
                paddingHorizontal: 8,
                paddingVertical: 5,
                fontFamily: FONT,
              }}
            />
          </View>
        </If>
        <Each of={filters()} key={(f) => f.id}>
          {(filter) => (
            <View
              role="button"
              hoverStyle={{ backgroundColor: C.sidebarHover }}
              onPress={() => view.set({ kind: "filter", id: filter().id })}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 9,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: active("filter", filter().id) ? C.selected : "transparent",
              }}
            >
              <Icon glyph="@" size={12} color={C.muted} />
              <View style={{ flex: 1, flexDirection: "column", gap: 1 }}>
                <Text
                  style={{
                    fontSize: 13,
                    color: C.text,
                    fontFamily: FONT,
                    fontWeight: active("filter", filter().id) ? 600 : 400,
                  }}
                >
                  {filter().name}
                </Text>
                <Text
                  style={{
                    fontSize: 10.5,
                    color: C.muted,
                    fontFamily: FONT,
                    numberOfLines: 1,
                  }}
                >
                  {filter().query}
                </Text>
              </View>
              <View
                role="button"
                accessibilityLabel="删除过滤器"
                onPress={() => deleteFilter(filter().id)}
                hoverStyle={{ backgroundColor: C.sidebarHover }}
                style={{ paddingHorizontal: 4, borderRadius: 4 }}
              >
                <Icon glyph="×" size={12} />
              </View>
            </View>
          )}
        </Each>

        <SectionHeader label="项目" onAdd={() => creating.update((v) => !v)} />
        <If when={creating()}>
          <View
            style={{
              margin: 4,
              padding: 10,
              backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
              borderRadius: 8,
              borderWidth: 1,
              borderColor: dark() ? "#3a3a3c" : "#e6e6e6",
              gap: 8,
            }}
          >
            <Input
              value={newName()}
              placeholder="项目名称"
              autoFocus
              onChange={({ value }) => newName.set(value)}
              onSubmit={async () => {
                const name = newName().trim();
                if (name) {
                  await createProject(name, newColor());
                  newName.set("");
                  creating.set(false);
                }
              }}
              style={{
                fontSize: 13,
                color: dark() ? "#f2f2f7" : "#202020",
                fontFamily: FONT,
                paddingVertical: 3,
              }}
            />
            <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
              <Each of={PROJECT_COLOR_NAMES} key="index">
                {(name) => (
                  <View
                    role="button"
                    onPress={() => newColor.set(name())}
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 9,
                      backgroundColor: PROJECT_COLORS[name()],
                      borderWidth: newColor() === name() ? 2 : 0,
                      borderColor: "#202020",
                    }}
                  />
                )}
              </Each>
            </View>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <MiniButton label="取消" onPress={() => creating.set(false)} />
              <MiniButton
                label="添加"
                primary
                onPress={async () => {
                  const name = newName().trim();
                  if (name) {
                    await createProject(name, newColor());
                    newName.set("");
                    creating.set(false);
                  }
                }}
              />
            </View>
          </View>
        </If>
        <Each of={projects().filter((p) => !p.is_inbox)} key={(p) => p.id}>
          {(project) => <ProjectItem projectId={project().id} />}
        </Each>
      </Scroll>

      {/* Footer: the theme switch and sign-out. */}
      <View
        style={{
          paddingHorizontal: 10,
          paddingTop: 8,
          paddingBottom: 10,
          borderTopWidth: 1,
          borderColor: C.border,
          gap: 2,
        }}
      >
        <View
          role="button"
          accessibilityLabel={dark() ? "切换到浅色模式" : "切换到深色模式"}
          onPress={() => toggleDarkMode()}
          hoverStyle={{ backgroundColor: C.sidebarHover }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 9,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 6,
          }}
        >
          <Text style={{ fontSize: 14, fontFamily: FONT }}>{dark() ? "☀" : "☾"}</Text>
          <Text style={{ fontSize: 13.5, color: C.text, fontFamily: FONT }}>
            {dark() ? "浅色模式" : "深色模式"}
          </Text>
        </View>
        <View
          role="button"
          accessibilityLabel="退出登录"
          onPress={() => logout()}
          hoverStyle={{ backgroundColor: C.sidebarHover }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 9,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 6,
          }}
        >
          <Text style={{ fontSize: 14, fontFamily: FONT }}>⏻</Text>
          <Text style={{ fontSize: 13.5, color: C.text, fontFamily: FONT }}>
            退出
          </Text>
        </View>
      </View>
    </View>
  );
}

/** Signs out: forgets the token, drops the socket, returns to the sign-in screen. */
function logout() {
  authed.set(false);
  clearToken();
  disconnect();
}

function roleLabel(role: string): string {
  if (role === "owner") return "所有者";
  if (role === "admin") return "管理员";
  return "成员";
}

/** One project row: inline rename, color popover, section add, two-step delete. */
function ProjectItem(props: { projectId: string }) {
  const project = () => projects().find((p) => p.id === props.projectId);
  const hovered = signal(false);
  const editing = signal(false);
  const editName = signal("");
  const colorOpen = signal(false);
  const confirmDelete = signal(false);
  const addingSection = signal(false);
  const sectionName = signal("");
  const count = () => countFor("project", props.projectId);

  return (
    <View style={{ flexDirection: "column" }}>
      <View
        testID={`project-item-${props.projectId}`}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => {
          hovered.set(false);
          confirmDelete.set(false);
        }}
        role="button"
        hoverStyle={{ backgroundColor: C.sidebarHover }}
        onPress={() => view.set({ kind: "project", id: props.projectId })}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 6,
          backgroundColor: active("project", props.projectId) ? C.selected : "transparent",
        }}
      >
        <Dot color={dotColor(project()?.color ?? "grey")} size={10} />
        <If when={editing()}>
          <Input
            value={editName()}
            autoFocus
            onChange={({ value }) => editName.set(value)}
            onKeyDown={({ key }) => {
              if (key === "Escape") editing.set(false);
            }}
            onSubmit={() => {
              const name = editName().trim();
              if (name) void renameProject(props.projectId, name);
              editing.set(false);
            }}
            style={{
              flex: 1,
              fontSize: 13,
              color: dark() ? "#f2f2f7" : "#202020",
              paddingVertical: 3,
              fontFamily: FONT,
            }}
          />
        </If>
        <If when={!editing()}>
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              color: C.text,
              fontFamily: FONT,
              fontWeight: active("project", props.projectId) ? 600 : 400,
            }}
          >
            {project()?.name ?? ""}
          </Text>
        </If>
        <If when={count() > 0}>
          <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
            {String(count())}
          </Text>
        </If>
        <If when={!editing() && hovered()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <IconBtn
              glyph="✎"
              accessibilityLabel="重命名项目"
              onPress={() => {
                editName.set(project()?.name ?? "");
                editing.set(true);
              }}
            />
            <IconBtn
              glyph="◍"
              accessibilityLabel="更换项目颜色"
              onPress={() => colorOpen.update((v) => !v)}
            />
            <IconBtn
              glyph="＋"
              accessibilityLabel="添加分段"
              onPress={() => addingSection.update((v) => !v)}
            />
            <IconBtn
              glyph="👥"
              accessibilityLabel="共享项目"
              onPress={() =>
                sharedProjectId.update((v) => (v === props.projectId ? null : props.projectId))
              }
            />
            <View
              role="button"
              accessibilityLabel={confirmDelete() ? "确认删除项目" : "删除项目"}
              onPress={() => {
                if (!confirmDelete()) {
                  confirmDelete.set(true);
                  return;
                }
                confirmDelete.set(false);
                void deleteProject(props.projectId);
              }}
              hoverStyle={{ backgroundColor: dark() ? "#3a3a3c" : "#e6e6e6" }}
              style={{ paddingHorizontal: 4, borderRadius: 4 }}
            >
              <If when={confirmDelete()}>
                <Text style={{ fontSize: 10, color: "#dc4c3e", fontFamily: FONT, fontWeight: 600 }}>
                  确认?
                </Text>
              </If>
              <If when={!confirmDelete()}>
                <Icon glyph="🗑" size={12} />
              </If>
            </View>
          </View>
        </If>
      </View>

      <If when={colorOpen()}>
        <View
          style={{
            margin: 4,
            padding: 8,
            backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
            borderRadius: 8,
            borderWidth: 1,
            borderColor: dark() ? "#3a3a3c" : "#e6e6e6",
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Each of={PROJECT_COLOR_NAMES} key={(name) => name}>
            {(name) => (
              <View
                role="button"
                accessibilityLabel={`颜色 ${name()}`}
                onPress={() => {
                  void recolorProject(props.projectId, name());
                  colorOpen.set(false);
                }}
                hoverStyle={{ opacity: 0.75 }}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: PROJECT_COLORS[name()],
                  borderWidth: project()?.color === name() ? 2 : 0,
                  borderColor: "#ffffff",
                }}
              />
            )}
          </Each>
        </View>
      </If>

      <Each of={sections().filter((s) => s.project_id === props.projectId)} key={(s) => s.id}>
        {(section) => <SectionItem sectionId={section().id} />}
      </Each>

      <If when={addingSection()}>
        <View style={{ paddingHorizontal: 22, paddingVertical: 4 }}>
          <Input
            value={sectionName()}
            placeholder="分段名称，回车保存"
            autoFocus
            onChange={({ value }) => sectionName.set(value)}
            onSubmit={() => {
              const name = sectionName().trim();
              if (name) void api.createSection(props.projectId, name);
              sectionName.set("");
              addingSection.set(false);
            }}
            style={{
              fontSize: 12.5,
              color: dark() ? "#f2f2f7" : "#202020",
              backgroundColor: dark() ? "#1c1c1e" : "#ffffff",
              borderWidth: 1,
              borderColor: dark() ? "#3a3a3c" : "#e0e0e0",
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 5,
              fontFamily: FONT,
            }}
          />
        </View>
      </If>

      <If when={sharedProjectId() === props.projectId}>
        <View
          style={{
            marginLeft: 8,
            marginRight: 8,
            marginBottom: 6,
            padding: 8,
            backgroundColor: dark() ? "#1c1c1e" : "#f6f6f6",
            borderRadius: 8,
            borderWidth: 1,
            borderColor: dark() ? "#3a3a3c" : "#e6e6e6",
          }}
        >
          <Text style={{ fontSize: 11.5, color: dark() ? "#8e8e93" : "#8a8a8a", fontFamily: FONT, fontWeight: 600, marginBottom: 4 }}>
            共享成员
          </Text>
          <Each of={membersOfProject(props.projectId)} key={(m) => m.user_id}>
            {(member) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingVertical: 3,
                }}
              >
                <Text style={{ flex: 1, fontSize: 12.5, color: dark() ? "#f2f2f7" : "#202020", fontFamily: FONT }}>
                  {member().name}
                </Text>
                <Text style={{ fontSize: 10.5, color: dark() ? "#8e8e93" : "#a8a8a8", fontFamily: FONT }}>
                  {roleLabel(member().role)}
                </Text>
                <View
                  role="button"
                  accessibilityLabel="移除成员"
                  onPress={() => removeMember(props.projectId, member().user_id)}
                  hoverStyle={{ backgroundColor: dark() ? "#3a3a3c" : "#e6e6e6" }}
                  style={{ paddingHorizontal: 4 }}
                >
                  <Text style={{ fontSize: 12, color: dark() ? "#8e8e93" : "#a8a8a8", fontFamily: FONT }}>×</Text>
                </View>
              </View>
            )}
          </Each>
          <Text style={{ fontSize: 10.5, color: dark() ? "#8e8e93" : "#a8a8a8", fontFamily: FONT, marginTop: 6 }}>
            可邀请：
          </Text>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
            <Each
              of={users().filter(
                (u) =>
                  !membersOfProject(props.projectId).some(
                    (m) => m.user_id === u.id,
                  ),
              )}
              key={(u) => u.id}
            >
              {(user) => (
                <View
                  role="button"
                  onPress={() => inviteMember(props.projectId, user().id, "member")}
                  hoverStyle={{ backgroundColor: dark() ? "#3a3a3c" : "#eef0f2" }}
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: dark() ? "#3a3a3c" : "#e0e0e0",
                  }}
                >
                  <Text style={{ fontSize: 11.5, color: dark() ? "#f2f2f7" : "#4073ff", fontFamily: FONT }}>
                    ＋ {user().name}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}

/** One section row with a hover-revealed delete button. */
function SectionItem(props: { sectionId: string }) {
  const section = () => sections().find((s) => s.id === props.sectionId);
  const hovered = signal(false);
  const count = () =>
    tasks().filter((t) => !t.completed && t.section_id === props.sectionId).length;

  return (
    <View
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="button"
      hoverStyle={{ backgroundColor: dark() ? "#3a3a3c" : "#f0f0f0" }}
      onPress={() =>
        view.set({ kind: "project", id: section()?.project_id ?? "" })
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 22,
        paddingVertical: 5,
        borderRadius: 6,
      }}
    >
      <Text
        style={{
          flex: 1,
          fontSize: 12.5,
          color: dark() ? "#c7c7cc" : "#555555",
          fontFamily: FONT,
        }}
      >
        {section()?.name ?? ""}
      </Text>
      <If when={hovered()}>
        <View
          role="button"
          accessibilityLabel="删除分段"
          onPress={() => void api.deleteSection(props.sectionId)}
          hoverStyle={{ backgroundColor: dark() ? "#3a3a3c" : "#e6e6e6" }}
          style={{ paddingHorizontal: 4, borderRadius: 4 }}
        >
          <Icon glyph="✕" size={12} />
        </View>
      </If>
      <Text style={{ fontSize: 11, color: dark() ? "#8e8e93" : "#a8a8a8", fontFamily: FONT }}>
        {String(count())}
      </Text>
    </View>
  );
}

/** A tiny square action button revealed on hover. */
function IconBtn(props: {
  glyph: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.sidebarHover }}
      style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center", borderRadius: 4 }}
    >
      <Icon glyph={props.glyph} size={12} />
    </View>
  );
}

function NavItem(props: {
  glyph: string;
  label: string;
  color: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
  trailing?: JSX.Element;
}) {
  return (
    <View
      role="button"
      hoverStyle={{ backgroundColor: C.sidebarHover }}
      onPress={props.onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: props.selected ? C.selected : "transparent",
      }}
    >
      <Icon glyph={props.glyph} color={props.selected ? C.accent : C.muted} size={14} />
      <Text
        style={{
          flex: 1,
          fontSize: 13,
          fontFamily: FONT,
          color: props.selected ? C.accent : C.text,
          fontWeight: props.selected ? 600 : 400,
        }}
      >
        {props.label}
      </Text>
      <If when={(props.count ?? 0) > 0}>
        <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT }}>
          {String(props.count ?? 0)}
        </Text>
      </If>
      {props.trailing}
    </View>
  );
}

function SectionHeader(props: { label: string; onAdd: () => void }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 10,
        paddingTop: 18,
        paddingBottom: 4,
      }}
    >
      <Text style={{ fontSize: 11, color: C.muted, fontFamily: FONT, fontWeight: 500, letterSpacing: 0.5 }}>
        {props.label}
      </Text>
      <View
        role="button"
        accessibilityLabel={`添加${props.label}`}
        onPress={props.onAdd}
        hoverStyle={{ backgroundColor: C.sidebarHover }}
        style={{ paddingHorizontal: 5, borderRadius: 4 }}
      >
        <Text style={{ fontSize: 14, color: C.muted, fontFamily: FONT }}>＋</Text>
      </View>
    </View>
  );
}

export function MiniButton(props: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.85 }}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: props.primary ? C.accent : dark() ? "#3a3a3c" : "#f0f0f0",
      }}
    >
      <Text
        style={{
          fontSize: 12.5,
          fontFamily: FONT,
          color: props.primary ? "#ffffff" : dark() ? "#f2f2f7" : "#555555",
          fontWeight: 500,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}
