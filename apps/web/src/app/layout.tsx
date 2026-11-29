import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Tenzen.shop" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
