"use client";

import { useMemo } from "react";
import { useApp } from "@/lib/store";
import { todayYmd, daysFromToday } from "@/lib/dates";

function StatCard({ label, value, sub, accent }: { label: string; value: string | number; sub?: string; accent?: boolean }) {
  return (
    <div
      className="card"
      style={{
        padding: "16px 18px",
        minWidth: 140,
        flex: 1,
        position: "relative",
        overflow: "hidden",
      }}
    >
      {accent && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 3,
            background: "var(--accent)",
          }}
        />
      )}
      <div className="section-label" style={{ marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em" }}>
        {value}
      </div>
      {sub && <div className="text-muted" style={{ fontSize: 11, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

export default function Stats() {
  const { tasks, projects } = useApp();

  const stats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.completed).length;
    const today = todayYmd();
    const todayDone = tasks.filter(
      (t) => t.completed && t.completed_at && t.completed_at.slice(0, 10) === today,
    ).length;
    const weekDone = tasks.filter((t) => {
      if (!t.completed || !t.completed_at) return false;
      const delta = daysFromToday(t.completed_at.slice(0, 10));
      return delta !== null && delta >= 0 && delta <= 6;
    }).length;

    // Last 7 days completion counts (oldest → today).
    const perDay: { date: string; count: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
      const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const count = tasks.filter(
        (t) => t.completed && t.completed_at && t.completed_at.slice(0, 10) === date,
      ).length;
      perDay.push({ date, count });
    }
    const maxDay = Math.max(1, ...perDay.map((d) => d.count));

    const byProject = projects
      .filter((p) => !p.is_inbox)
      .map((p) => ({
        name: p.name,
        total: tasks.filter((t) => t.project_id === p.id).length,
        done: tasks.filter((t) => t.project_id === p.id && t.completed).length,
      }))
      .filter((p) => p.total > 0)
      .sort((a, b) => b.total - a.total);
    const maxProject = Math.max(1, ...byProject.map((p) => p.total));

    const rate = total === 0 ? 0 : Math.round((completed / total) * 100);
    return { total, completed, todayDone, weekDone, rate, perDay, maxDay, byProject, maxProject };
  }, [tasks, projects]);

  const weekday = (date: string) => {
    const d = new Date(`${date}T00:00:00`);
    return ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 16 }}>
      {/* Summary cards */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <StatCard label="总任务" value={stats.total} />
        <StatCard label="已完成" value={stats.completed} sub={`完成率 ${stats.rate}%`} accent />
        <StatCard label="今日完成" value={stats.todayDone} />
        <StatCard label="本周完成" value={stats.weekDone} sub="最近 7 天" />
      </div>

      {/* 7-day trend chart */}
      <div className="card" style={{ padding: 18 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 3, height: 16, background: "var(--accent)", borderRadius: 2 }} />
          最近 7 天完成趋势
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", height: 140 }}>
          {stats.perDay.map((d) => (
            <div
              key={d.date}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                height: "100%",
                justifyContent: "flex-end",
              }}
            >
              <div
                style={{
                  width: "60%",
                  maxWidth: 32,
                  height: Math.max(4, (d.count / stats.maxDay) * 90),
                  borderRadius: "6px 6px 2px 2px",
                  background: d.count > 0 ? "var(--accent)" : "var(--border)",
                  transition: "height 0.3s ease, background var(--transition)",
                  boxShadow: d.count > 0 ? "0 2px 8px rgba(220,76,62,0.25)" : "none",
                }}
                title={`${d.date}: ${d.count} 个`}
              />
              <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>
                {weekday(d.date)}
              </span>
              <span style={{ fontSize: 11, color: d.count > 0 ? "var(--text)" : "var(--faint)", fontWeight: 600 }}>
                {d.count}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Project distribution */}
      <div className="card" style={{ padding: 18 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 3, height: 16, background: "var(--accent)", borderRadius: 2 }} />
          项目分布
        </div>
        {stats.byProject.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "12px 0" }}>暂无项目任务</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {stats.byProject.map((p) => (
              <div key={p.name} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ width: 80, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                  {p.name}
                </span>
                <div
                  style={{
                    flex: 1,
                    height: 16,
                    borderRadius: 8,
                    background: "var(--hover)",
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  <div
                    style={{
                      width: `${(p.total / stats.maxProject) * 100}%`,
                      height: "100%",
                      background: "var(--accent)",
                      borderRadius: 8,
                      transition: "width 0.3s ease",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "flex-end",
                      paddingRight: 6,
                    }}
                  >
                    <span style={{ fontSize: 10, color: "#fff", fontWeight: 600 }}>
                      {p.done}/{p.total}
                    </span>
                  </div>
                </div>
                <span style={{ fontSize: 12, color: "var(--muted)", width: 48, textAlign: "right" }}>
                  {p.done}/{p.total}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
