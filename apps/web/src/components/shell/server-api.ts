import { cookies, headers } from "next/headers";
import type { ApiResult } from "./types";

/** Absolute origin of the current request (self-calls to /api/v1 from server components). */
async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3100";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
  const proto = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${proto}://${host}`;
}

interface Options {
  /** Forward the visitor's cookies (session). Never set for public, cacheable resources. */
  withSession?: boolean;
  /** Seconds the response may be reused (public resources only). */
  revalidate?: number;
}

/** GET a JSON resource of our own API from a server component. Never throws. */
export async function apiGet<T>(path: string, opts: Options = {}): Promise<ApiResult<T>> {
  try {
    const base = await origin();
    const init: RequestInit & { next?: { revalidate: number } } = {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    };
    if (opts.withSession) {
      const jar = await cookies();
      const cookie = jar.toString();
      const h = await headers();
      const bypass = h.get("x-vercel-protection-bypass");
      init.headers = {
        accept: "application/json",
        ...(cookie ? { cookie } : {}),
        ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
      };
      init.cache = "no-store";
    } else if (opts.revalidate) {
      init.next = { revalidate: opts.revalidate };
    } else {
      init.cache = "no-store";
    }
    const res = await fetch(`${base}${path}`, init);
    if (res.ok) return { ok: true, data: (await res.json()) as T };
    let reason: string | undefined;
    let requestId: string | undefined;
    try {
      const body = (await res.json()) as {
        error?: { details?: { reason?: string }; requestId?: string };
      };
      reason = body.error?.details?.reason;
      requestId = body.error?.requestId;
    } catch {
      /* non-JSON error body */
    }
    return {
      ok: false,
      status: res.status,
      ...(reason ? { reason } : {}),
      ...(requestId ? { requestId } : {}),
    };
  } catch {
    return { ok: false, status: 0 };
  }
}
