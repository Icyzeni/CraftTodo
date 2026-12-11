"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import type { AdminOverview, AdminUser } from "@/lib/types";

export default function AdminPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, us] = await Promise.all([api.adminOverview(), api.adminUsers()]);
      setOverview(ov);
      setUsers(us);
    } catch {
      setOverview(null);
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const cards: { label: string; value: number | null; accent?: boolean }[] = [
    { label: "总用户", value: overview?.users ?? null },
    { label: "项目", value: overview?.projects ?? null },
    { label: "任务", value: overview?.tasks ?? null },
    { label: "已完成", value: overview?.completed_tasks ?? null, accent: true },
    { label: "标签", value: overview?.labels ?? null },
    { label: "评论", value: overview?.comments ?? null },
    { label: "成员", value: overview?.memberships ?? null },
  ];

  return (
    <div className="min-h-screen bg-app">
      {/* Top bar */}
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-app bg-surface px-6 py-3">
        <h1 className="text-base font-semibold">管理后台</h1>
        <Link href="/" className="btn btn-ghost">
          ← 返回首页
        </Link>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {/* Overview cards */}
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
          {cards.map((c) => (
            <div
              key={c.label}
              className="rounded-xl border border-app bg-surface p-5"
            >
              <div
                className={`text-2xl font-bold leading-tight ${
                  c.accent ? "text-accent" : ""
                }`}
              >
                {loading || c.value === null ? "—" : c.value}
              </div>
              <div className="mt-1 text-[13px] text-muted">{c.label}</div>
            </div>
          ))}
        </section>

        {/* User management */}
        <section className="mt-6 rounded-xl border border-app bg-surface p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">用户管理</h2>
            <button
              type="button"
              onClick={load}
              className="btn btn-primary"
              disabled={loading}
            >
              数据刷新
            </button>
          </div>

          {loading ? (
            <div className="py-10 text-center text-[13px] text-muted">
              加载中…
            </div>
          ) : users.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted">
              暂无注册用户
            </div>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-app text-left text-muted">
                  <th className="py-2 pr-4 font-medium">姓名</th>
                  <th className="py-2 pr-4 font-medium">邮箱</th>
                  <th className="py-2 pr-4 font-medium">注册时间</th>
                  <th className="py-2 pr-4 text-right font-medium">项目数</th>
                  <th className="py-2 pr-4 text-right font-medium">指派任务</th>
                  <th className="py-2 pr-4 text-right font-medium">已完成</th>
                  <th className="py-2 text-right font-medium">评论</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-app">
                    <td className="py-2 pr-4">{u.name}</td>
                    <td className="py-2 pr-4 text-muted">{u.email}</td>
                    <td className="py-2 pr-4 text-muted">
                      {u.created_at?.slice(0, 10) ?? "—"}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {u.project_count}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {u.assigned_count}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {u.assigned_completed}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {u.comment_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
