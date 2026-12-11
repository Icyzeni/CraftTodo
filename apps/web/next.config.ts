import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 桌面端（Tauri）静态导出：产物输出到 out/，由 tauri.conf.json 的
  // frontendDist 打包。浏览器 dev 模式仍可用 rewrites 对接本地 axum 后端。
  output: "export",
  /* config options here */
  // The Rust backend (Axum) runs on 127.0.0.1:8787; the browser talks to
  // same-origin /api/* which Next rewrites to it — no CORS hassle, no
  // hardcoded base URL in the client.
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:8787/api/:path*",
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
