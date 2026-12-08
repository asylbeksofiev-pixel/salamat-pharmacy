import "@fontsource-variable/onest";
import "../globals.css";
import type { Metadata } from "next";
import { LowVisionInit } from "@/components/site/LowVisionInit";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Админ-панель SALAMAT", template: "%s — Админ-панель SALAMAT" },
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className="h-full" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className="sal-admin min-h-full bg-surface">
        <LowVisionInit />
        {children}
      </body>
    </html>
  );
}
