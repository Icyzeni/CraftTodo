import { Suspense } from "react";
import TeamDetailClient from "@/components/team-detail-client";

/** 团队详情（静态导出兼容）：动态路由无法枚举运行时团队 id，
 * 改用静态路由 + query 参数。useSearchParams 需 Suspense 边界才能静态预渲染。 */
export default function TeamDetailPage() {
  return (
    <Suspense fallback={<p className="text-muted">加载中…</p>}>
      <TeamDetailClient />
    </Suspense>
  );
}
