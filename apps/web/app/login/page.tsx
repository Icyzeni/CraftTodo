"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";

type Mode = "login" | "register";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const url = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(body || `请求失败 (${res.status})`);
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) localStorage.setItem("todoist_token", data.token);
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        background: "var(--bg)",
        padding: 24,
      }}
    >
      <form
        onSubmit={onSubmit}
        style={{
          width: "min(380px, 92vw)",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-xl)",
          padding: 32,
          display: "flex",
          flexDirection: "column",
          gap: 18,
          boxShadow: "var(--shadow-lg)",
        }}
      >
        {/* Brand */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <img
            src="/logo.svg"
            alt="CraftTodo"
            width={36}
            height={36}
            style={{ flexShrink: 0 }}
          />
          <div>
            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" }}>CraftTodo</div>
            <div className="text-muted" style={{ fontSize: 12 }}>任务管理</div>
          </div>
        </div>

        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>
          {mode === "login" ? "登录 CraftTodo" : "注册账号"}
        </h1>

        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--label)", fontWeight: 500 }}>邮箱</span>
          <input
            className="input"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--label)", fontWeight: 500 }}>密码</span>
          <input
            className="input"
            type="password"
            required
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </label>

        {error && (
          <p style={{ fontSize: 13, color: "var(--danger)", margin: 0, padding: "8px 12px", background: "var(--accent-soft)", borderRadius: "var(--radius-sm)" }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting}
          style={{
            opacity: submitting ? 0.6 : 1,
            padding: "10px 16px",
            fontSize: 14,
            fontWeight: 600,
            marginTop: 4,
          }}
        >
          {submitting ? "请稍候…" : mode === "login" ? "登录" : "注册"}
        </button>

        <button
          type="button"
          className="btn btn-ghost"
          style={{ justifyContent: "center", padding: "8px 16px" }}
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            setError(null);
          }}
        >
          {mode === "login" ? "没有账号？去注册" : "已有账号？去登录"}
        </button>
      </form>
    </div>
  );
}
