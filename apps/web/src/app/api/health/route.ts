import { NextResponse } from "next/server";
import { getDb } from "@tenzen/db";
import { getEnv } from "@/env";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Liveness + database check. Never includes secrets or connection details. */
export async function GET() {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local";
  let appEnv: string = process.env.APP_ENV ?? "development";
  try {
    const env = getEnv();
    appEnv = env.APP_ENV;
    await getDb(env.DATABASE_URL).$queryRaw`SELECT 1`;
    return NextResponse.json(
      { status: "ok", db: "ok", env: appEnv, commit },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json(
      { status: "error", db: "error", env: appEnv, commit },
      { status: 503, headers: NO_STORE },
    );
  }
}
