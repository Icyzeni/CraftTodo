import type { Metadata, Viewport } from "next";
import { AppProvider } from "@/lib/store";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#C93B2D",
};

export const metadata: Metadata = {
  title: "CraftTodo — 任务管理",
  description: "CraftTodo 是一款简洁高效的任务管理工具，支持项目、团队、看板与统计视图。",
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.json",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full">
      <body className="min-h-full flex flex-col">
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
