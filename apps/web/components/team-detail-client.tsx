"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import type { Team, TeamInvitation, TeamMember, TeamRole, User } from "@/lib/types";
import RoleBadge from "@/components/role-badge";

interface TeamDetail {
  team: Team;
  members: TeamMember[];
  invitations: TeamInvitation[];
}

export default function TeamDetailPage({
}: {
}) {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteQuery, setInviteQuery] = useState("");
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    if (!id) {
      setLoading(false);
      setError("缺少团队 id");
      return;
    }
    if (!localStorage.getItem("todoist_token")) {
      window.location.replace("/login");
      return;
    }
    let active = true;
    Promise.all([api.team(id), api.me()])
      .then(([d, user]) => {
        if (!active) return;
        setDetail(d);
        setMe(user);
        setNewName(d.team.name);
        setError(null);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  // Debounced user search for in-app inviting.
  useEffect(() => {
    const q = inviteQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      let active = true;
      api
        .searchUsers(q)
        .then((list) => {
          if (active) setSearchResults(list);
        })
        .catch(() => {
          if (active) setSearchResults([]);
        });
      return () => {
        active = false;
      };
    }, 300);
    return () => window.clearTimeout(timer);
  }, [inviteQuery]);

  const team = detail?.team ?? null;
  const members = detail?.members ?? [];
  const invitations = (detail?.invitations ?? []).filter(
    (i) => i.status === "pending",
  );
  const myMember = members.find((m) => me && m.user_id === me.id) ?? null;
  const isOwner = !!team && !!me && team.owner_id === me.id;
  const canManage = isOwner || myMember?.role === "admin";

  async function refresh() {
    const d = await api.team(id);
    setDetail(d);
  }

  async function handleSendInvite() {
    const email = inviteEmail.trim();
    if (!email || !team) return;
    setSendingInvite(true);
    try {
      await api.createInvitation(team.id, email);
      setInviteEmail("");
      setInviting(false);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "邀请失败");
    } finally {
      setSendingInvite(false);
    }
  }

  async function handleCancelInvite(inv: TeamInvitation) {
    if (!team) return;
    try {
      await api.cancelInvitation(team.id, inv.id);
      await refresh();
    } catch (err) {
      // Backend without the DELETE endpoint: fall back to decline.
      try {
        await api.declineInvitation(inv.id);
        await refresh();
      } catch {
        window.alert(err instanceof Error ? err.message : "取消邀请失败");
      }
    }
  }

  async function handleRemoveMember(member: TeamMember) {
    if (!team) return;
    if (!window.confirm(`确定将 ${member.name} 移出团队？`)) return;
    try {
      await api.removeTeamMember(team.id, member.user_id);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "移除成员失败");
    }
  }

  async function handleChangeRole(member: TeamMember, role: TeamRole) {
    if (!team || role === member.role) return;
    try {
      await api.updateTeamMemberRole(team.id, member.user_id, role);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "修改角色失败");
    }
  }

  async function handleRename() {
    const name = newName.trim();
    if (!team || !name || name === team.name) {
      setRenaming(false);
      return;
    }
    try {
      await api.updateTeam(team.id, name);
      setRenaming(false);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "改名失败");
    }
  }

  async function handleDeleteTeam() {
    if (!team) return;
    if (!window.confirm(`确定删除团队「${team.name}」？此操作不可恢复。`)) return;
    try {
      await api.deleteTeam(team.id);
      window.location.href = "/teams";
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "删除团队失败");
    }
  }

  if (loading) {
    return (
      <div style={{ height: "100vh", background: "var(--bg)" }}>
        <p className="text-muted">加载中…</p>
      </div>
    );
  }
  if (error || !team) {
    return (
      <div style={{ height: "100vh", background: "var(--bg)" }}>
        <p style={{ color: "var(--danger)", fontSize: 13 }}>{error ?? "团队不存在"}</p>
        <Link href="/teams" className="btn" style={{ marginTop: 12 }}>
          ← 返回团队列表
        </Link>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        background: "var(--bg)",
      }}
    >
      <header
        style={{
          padding: "16px 24px",
          borderBottom: "1px solid var(--border)",
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexShrink: 0,
        }}
      >
        <Link href="/teams" className="btn btn-ghost" style={{ fontSize: 15 }}>
          ← 团队
        </Link>
        {renaming ? (
          <input
            className="input"
            style={{ maxWidth: 280 }}
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleRename();
              if (e.key === "Escape") setRenaming(false);
            }}
            onBlur={() => void handleRename()}
          />
        ) : (
          <h1
            style={{ fontSize: 18, fontWeight: 600, margin: 0, cursor: "default" }}
            title={isOwner ? "点击改名" : undefined}
            onClick={() => isOwner && setRenaming(true)}
          >
            {team.name}
          </h1>
        )}
        {canManage && (
          <button className="btn btn-ghost" onClick={() => setInviting(true)}>
            邀请成员
          </button>
        )}
        {isOwner && (
          <button
            className="btn"
            style={{ color: "var(--danger)" }}
            onClick={() => void handleDeleteTeam()}
          >
            删除团队
          </button>
        )}
      </header>

      <div className="scroll-thin" style={{ flex: 1, padding: "16px 24px" }}>
        {/* Pending invitations sent by the team */}
        <section style={{ marginBottom: 24 }}>
          <h2
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--label)",
              margin: "0 0 8px",
            }}
          >
            待处理邀请
          </h2>
          {invitations.length === 0 ? (
            <p className="text-muted" style={{ fontSize: 13 }}>
              暂无待处理邀请
            </p>
          ) : (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "6px 10px",
              }}
            >
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 0",
                    borderTop:
                      inv === invitations[0]
                        ? "none"
                        : "1px solid var(--border)",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13 }}>
                      {inv.invitee_email}
                    </span>
                    <span className="text-muted" style={{ fontSize: 12 }}>
                      {" "}
                      · 等待接受
                    </span>
                  </div>
                  {canManage && (
                    <button
                      className="btn btn-ghost"
                      onClick={() => void handleCancelInvite(inv)}
                    >
                      取消
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Members */}
        <section>
          <h2
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--label)",
              margin: "0 0 8px",
            }}
          >
            成员（{members.length}）
          </h2>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "6px 10px",
            }}
          >
            {members.map((member) => (
              <div
                key={member.user_id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 0",
                  borderTop:
                    member === members[0]
                      ? "none"
                      : "1px solid var(--border)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    {member.name}
                    {me && member.user_id === me.id && (
                      <span className="text-muted" style={{ fontWeight: 400 }}>
                        {" "}
                        （你）
                      </span>
                    )}
                  </div>
                  <div className="text-muted" style={{ fontSize: 12 }}>
                    {member.email}
                    {" · "}
                    {new Date(member.joined_at).toLocaleDateString("zh-CN")}
                  </div>
                </div>
                <RoleBadge role={member.role} />
                {isOwner && member.role !== "owner" ? (
                  <select
                    className="input"
                    style={{ width: 92, padding: "4px 8px" }}
                    value={member.role}
                    onChange={(e) =>
                      void handleChangeRole(
                        member,
                        e.target.value as TeamRole,
                      )
                    }
                  >
                    <option value="admin">管理员</option>
                    <option value="member">成员</option>
                  </select>
                ) : null}
                {canManage && member.role !== "owner" && me?.id !== member.user_id ? (
                  <button
                    className="btn btn-ghost"
                    style={{ color: "var(--danger)" }}
                    onClick={() => void handleRemoveMember(member)}
                    aria-label={`移除 ${member.name}`}
                  >
                    移除
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Invite member modal */}
      {inviting && (
        <div className="modal-backdrop" onClick={() => setInviting(false)}>
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: "min(400px, 92vw)" }}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-app">
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
                邀请成员加入「{team.name}」
              </h2>
              <button
                className="btn btn-ghost"
                onClick={() => setInviting(false)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div
              style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 13, color: "var(--label)" }}>
                  搜索站内用户（已注册）
                </span>
                <input
                  className="input"
                  autoFocus
                  value={inviteQuery}
                  onChange={(e) => {
                    setInviteQuery(e.target.value);
                    setInviteEmail("");
                  }}
                  placeholder="输入姓名或邮箱搜索…"
                />
                {searchResults.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      maxHeight: 180,
                      overflowY: "auto",
                      background: "var(--surface)",
                    }}
                  >
                    {searchResults
                      .filter(
                        (u) =>
                          !members.some((m) => m.user_id === u.id) &&
                          !invitations.some((i) => i.invitee_email === u.email),
                      )
                      .map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setInviteEmail(u.email ?? "");
                            setInviteQuery("");
                            setSearchResults([]);
                          }}
                          style={{
                            textAlign: "left",
                            padding: "8px 12px",
                            fontSize: 13,
                            borderTop: "1px solid var(--border)",
                            cursor: "pointer",
                            background: "transparent",
                            border: "none",
                            color: "var(--text)",
                          }}
                        >
                          {u.name}
                          {u.email && (
                            <span className="text-muted"> · {u.email}</span>
                          )}
                        </button>
                      ))}
                    {searchResults
                      .filter(
                        (u) =>
                          members.some((m) => m.user_id === u.id) ||
                          invitations.some((i) => i.invitee_email === u.email),
                      )
                      .length ===
                      searchResults.length &&
                    searchResults.length > 0 && (
                      <div
                        className="text-muted"
                        style={{ fontSize: 12, padding: "6px 12px" }}
                      >
                        匹配的用户已在团队中
                      </div>
                    )}
                  </div>
                )}
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 13, color: "var(--label)" }}>
                  或输入未注册成员的邮箱
                </span>
                <input
                  className="input"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSendInvite();
                  }}
                  placeholder="newmember@example.com"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  className="btn btn-ghost"
                  onClick={() => setInviting(false)}
                >
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => void handleSendInvite()}
                  disabled={sendingInvite || !inviteEmail.trim()}
                  style={{ opacity: sendingInvite || !inviteEmail.trim() ? 0.6 : 1 }}
                >
                  {sendingInvite ? "发送中…" : "发送邀请"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
