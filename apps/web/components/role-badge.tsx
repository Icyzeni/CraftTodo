"use client";

import type { TeamRole } from "@/lib/types";

/** Role pill: owner = gold/amber, admin = blue, member = grey. */
export default function RoleBadge({
  role,
  label,
}: {
  role: TeamRole | string | undefined;
  label?: string;
}) {
  if (!role) return null;
  const text = label ?? role;
  const style: React.CSSProperties = {
    borderRadius: 9999,
    padding: "1px 8px",
    fontSize: 12,
    lineHeight: "18px",
    fontWeight: 600,
    flexShrink: 0,
  };
  if (role === "owner") {
    return (
      <span
        style={{ ...style, color: "var(--gold)", background: "var(--accent-soft)" }}
      >
        {text}
      </span>
    );
  }
  if (role === "admin") {
    return (
      <span
        style={{
          ...style,
          color: "#4073ff",
          background: "rgba(64, 115, 255, 0.12)",
        }}
      >
        {text}
      </span>
    );
  }
  return (
    <span
      style={{ ...style, color: "var(--muted)", background: "var(--hover)" }}
    >
      {text}
    </span>
  );
}
