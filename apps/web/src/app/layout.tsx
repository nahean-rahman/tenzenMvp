import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Tenzen.shop" };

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
