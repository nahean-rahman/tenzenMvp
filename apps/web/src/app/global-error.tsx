"use client";
import "./globals.css";
import { ServerErrorView } from "@/components/shell/server-error";

/** WF-123 when the root layout itself fails: renders its own <html> and <body>. */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong | Tenzen.shop</title>
        <ServerErrorView digest={error.digest} reset={reset} />
      </body>
    </html>
  );
}
