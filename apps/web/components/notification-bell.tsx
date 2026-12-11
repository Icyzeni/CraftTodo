"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { Notification } from "@/lib/types";

/** Unified in-app notification bell: invitations, assignments, mentions. */
/** The invitation record id lives in the notification's data JSON, not on n.id. */
function invitationIdOf(n: Notification): string | null {
  try {
    const data = n.data ? JSON.parse(n.data) : {};
    return typeof data.invitation_id === "string" ? data.invitation_id : null;
  } catch {
    return null;
  }
}

export default function NotificationBell() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!localStorage.getItem("todoist_token")) return;
    let active = true;
    api
      .notifications()
      .then((list) => {
        if (active) setNotifications(list);
      })
      .catch(() => {});
    const timer = setInterval(() => {
      api.notifications().then((list) => active && setNotifications(list)).catch(() => {});
    }, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const unread = notifications.filter((n) => !n.read).length;

  async function handleAccept(invitationId: string) {
    try {
      const res = await api.acceptInvitation(invitationId);
      setNotifications((prev) =>
        prev.filter((n) => invitationIdOf(n) !== invitationId),
      );
      router.push(`/teams/detail?id=${res.team.id}`);
      api.notifications().then((list) => setNotifications(list)).catch(() => {});
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "接受邀请失败");
    }
  }

  async function handleDecline(invitationId: string) {
    try {
      await api.declineInvitation(invitationId);
      setNotifications((prev) =>
        prev.filter((n) => invitationIdOf(n) !== invitationId),
      );
      api.notifications().then((list) => setNotifications(list)).catch(() => {});
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "拒绝邀请失败");
    }
  }

  async function handleOpenTask(n: Notification) {
    try {
      const data = n.data ? JSON.parse(n.data) : {};
      if (data.task_id) {
        await api.markNotificationRead(n.id);
        setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      }
    } catch {
      // ignore parse errors
    }
  }

  async function handleMarkAllRead() {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  }

  function renderNotification(n: Notification) {
    let data: Record<string, unknown> = {};
    try {
      data = n.data ? JSON.parse(n.data) : {};
    } catch {
      // ignore
    }

    if (n.ntype === "invitation") {
      return (
        <div
          key={n.id}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderTop: "1px solid var(--border)",
            background: n.read ? "transparent" : "var(--accent-soft)",
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{n.title}</div>
            <div className="text-muted" style={{ fontSize: 12 }}>
              {n.body}
            </div>
          </div>
          <button
            className="btn btn-primary btn-sm"
            style={{ padding: "4px 14px" }}
            onClick={() => handleAccept(data.invitation_id as string)}
          >
            接受
          </button>
          <button
            className="btn btn-ghost btn-sm"
            style={{ padding: "4px 14px" }}
            onClick={() => handleDecline(data.invitation_id as string)}
          >
            拒绝
          </button>
        </div>
      );
    }

    // assignment or mention
    const icon = n.ntype === "assignment" ? "📋" : "💬";
    return (
      <div
        key={n.id}
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
          padding: "12px 14px",
          borderTop: "1px solid var(--border)",
          background: n.read ? "transparent" : "var(--accent-soft)",
          cursor: "pointer",
          transition: "background-color var(--transition)",
        }}
        onClick={() => handleOpenTask(n)}
        onMouseEnter={(e) => { if (!n.read) e.currentTarget.style.background = "var(--hover)"; }}
        onMouseLeave={(e) => { if (!n.read) e.currentTarget.style.background = "var(--accent-soft)"; }}
      >
        <span style={{ fontSize: 18, flexShrink: 0, marginTop: 1 }}>{icon}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{n.title}</div>
          <div className="text-muted" style={{ fontSize: 12 }}>
            {n.body}
          </div>
        </div>
        <span className="text-muted" style={{ fontSize: 11, flexShrink: 0, marginTop: 2 }}>
          {new Date(n.created_at).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })}
        </span>
      </div>
    );
  }

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="站内通知"
        title={unread > 0 ? `${unread} 条未读通知` : "暂无通知"}
        style={{
          position: "relative",
          background: "transparent",
          border: "none",
          cursor: "pointer",
          padding: "8px",
          fontSize: 18,
          lineHeight: 1,
          color: "var(--label)",
          borderRadius: "var(--radius-sm)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          transition: "all var(--transition)",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; e.currentTarget.style.background = "var(--hover)"; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--label)"; e.currentTarget.style.background = "transparent"; }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && (
          <span
            style={{
              position: "absolute",
              top: 2,
              right: 2,
              minWidth: 16,
              height: 16,
              padding: "0 4px",
              borderRadius: 999,
              background: "var(--danger)",
              color: "#fff",
              fontSize: 10,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
            }}
          >
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            width: 340,
            maxHeight: 480,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-lg)",
            boxShadow: "var(--shadow-lg)",
            zIndex: 50,
            overflow: "hidden",
            animation: "slideDown 0.15s ease",
          }}
        >
          <div
            style={{
              padding: "12px 16px",
              fontSize: 14,
              fontWeight: 600,
              borderBottom: "1px solid var(--border)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            通知
            {unread > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: "2px 10px", fontSize: 11 }}
                onClick={() => handleMarkAllRead()}
              >
                全部已读
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <div
              style={{
                padding: "32px 16px",
                textAlign: "center",
                color: "var(--muted)",
                fontSize: 13,
              }}
            >
              暂无通知
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", maxHeight: 380, overflowY: "auto" }} className="scroll-thin">
              {notifications.map(renderNotification)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
