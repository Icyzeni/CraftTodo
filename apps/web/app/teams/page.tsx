"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Team, TeamInvitation } from "@/lib/types";
import RoleBadge from "@/components/role-badge";

export default function TeamsPage() {
  const router = useRouter();
  const [teams, setTeams] = useState<Team[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [creatingTeam, setCreatingTeam] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("todoist_token")) {
      router.replace("/login");
      return;
    }
    let active = true;
    Promise.all([api.teams(), api.myInvitations()])
      .then(([t, inv]) => {
        if (!active) return;
        setTeams(t);
        setInvitations(inv.filter((i) => i.status === "pending"));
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
  }, [router]);

  async function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    setCreatingTeam(true);
    try {
      await api.createTeam(name);
      setNewName("");
      setCreating(false);
      const t = await api.teams();
      setTeams(t);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "创建团队失败");
    } finally {
      setCreatingTeam(false);
    }
  }

  async function handleAccept(inv: TeamInvitation) {
    try {
      await api.acceptInvitation(inv.id);
      const [t, invs] = await Promise.all([api.teams(), api.myInvitations()]);
      setTeams(t);
      setInvitations(invs.filter((i) => i.status === "pending"));
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "接受邀请失败");
    }
  }

  async function handleDecline(inv: TeamInvitation) {
    try {
      await api.declineInvitation(inv.id);
      setInvitations((prev) => prev.filter((i) => i.id !== inv.id));
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "拒绝邀请失败");
    }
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
        <Link href="/" className="btn btn-ghost" style={{ fontSize: 15 }}>
          ← 返回
        </Link>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>团队</h1>
        <button
          className="btn btn-primary"
          style={{ marginLeft: "auto" }}
          onClick={() => setCreating(true)}
        >
          创建团队
        </button>
      </header>

      <div className="scroll-thin" style={{ flex: 1, padding: "16px 24px" }}>
        {loading ? (
          <p className="text-muted">加载中…</p>
        ) : error ? (
          <p style={{ color: "var(--danger)", fontSize: 13 }}>{error}</p>
        ) : (
          <>
            {/* Pending invitations addressed to me */}
            {invitations.length > 0 && (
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
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {inv.team_name}
                          <span className="text-muted" style={{ fontWeight: 400 }}>
                            {" "}
                            · {inv.inviter_name} 邀请你加入
                          </span>
                        </div>
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          {new Date(inv.created_at).toLocaleString("zh-CN")}
                        </div>
                      </div>
                      <button
                        className="btn btn-primary"
                        onClick={() => void handleAccept(inv)}
                      >
                        接受
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => void handleDecline(inv)}
                      >
                        拒绝
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* My teams */}
            <section>
              <h2
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--label)",
                  margin: "0 0 8px",
                }}
              >
                我加入的团队
              </h2>
              {teams.length === 0 ? (
                <p className="text-muted" style={{ fontSize: 13 }}>
                  还没有团队，点击右上角「创建团队」开始。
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
                  {teams.map((team) => (
                    <Link
                      key={team.id}
                      href={`/teams/detail?id=${team.id}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "10px 8px",
                        borderRadius: 6,
                        textDecoration: "none",
                        color: "var(--text)",
                      }}
                      className="team-row"
                    >
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                        {team.name}
                      </span>
                      <RoleBadge role={team.role} label={team.role ?? "member"} />
                      <span className="text-muted" style={{ fontSize: 12 }}>
                        {new Date(team.created_at).toLocaleDateString("zh-CN")}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Create team modal */}
      {creating && (
        <div
          className="modal-backdrop"
          onClick={() => setCreating(false)}
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: "min(400px, 92vw)" }}
          >
            <div
              className="flex items-center gap-2 px-4 py-3 border-b border-app"
            >
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
                创建团队
              </h2>
              <button
                className="btn btn-ghost"
                onClick={() => setCreating(false)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                padding: 16,
              }}
            >
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 13, color: "var(--label)" }}>
                  团队名称
                </span>
                <input
                  className="input"
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreate();
                  }}
                  placeholder="例如：产品组"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  className="btn btn-ghost"
                  onClick={() => setCreating(false)}
                >
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => void handleCreate()}
                  disabled={creatingTeam || !newName.trim()}
                  style={{
                    opacity: creatingTeam || !newName.trim() ? 0.6 : 1,
                  }}
                >
                  {creatingTeam ? "创建中…" : "创建"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
