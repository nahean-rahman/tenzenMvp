// HLTH-01: liveness + database check. No auth, no caching, never includes secrets or connection details.
import { getEnv } from "@/env";
import { now } from "@/server/clock";
import { db } from "@/server/db";
import { requestIdFrom } from "@/server/http/route";

export const dynamic = "force-dynamic";

export async function GET(req?: Request) {
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local";
  const requestId = req ? requestIdFrom(req) : undefined;
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
    ...(requestId ? { "X-Request-Id": requestId } : {}),
  };
  let ok = false;
  try {
    getEnv();
    await db().$queryRaw`SELECT 1`;
    ok = true;
  } catch {
    ok = false;
  }
  return new Response(
    JSON.stringify({ status: ok ? "ok" : "degraded", db: ok ? "ok" : "error", version, time: now().toISOString() }),
    { status: ok ? 200 : 503, headers },
  );
}
