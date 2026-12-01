import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { SITE_NAME, pageRobots } from "@/server/seo/metadata";
import "./globals.css";

/**
 * ADR-007 §5: the default robots meta follows isNoindex() (`noindex, nofollow` on staging; pages built with
 * server/seo/metadata.ts apply the same override). No `metadataBase`: every canonical, Open Graph and JSON-LD URL is
 * already absolute on primaryBaseUrl() (server/seo/metadata.ts absoluteUrl), and a metadataBase makes Next rewrite the
 * homepage canonical `https://host/` to `https://host`, which would no longer match the sitemap entry.
 */
export function generateMetadata(): Metadata {
  const robots = pageRobots("index");
  return {
    title: SITE_NAME,
    ...(robots ? { robots } : {}),
  };
}

// Security R2-02 (T1-20): every page is rendered per request so Next.js can put the proxy's per-request CSP nonce on
// its scripts. A statically prerendered page would carry no nonce and be blocked by the nonce-based script-src.
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
