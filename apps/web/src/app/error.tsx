"use client";
import { ServerErrorView } from "@/components/shell/server-error";

/** WF-123: error boundary for every route below the root layout. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ServerErrorView digest={error.digest} reset={reset} />;
}
