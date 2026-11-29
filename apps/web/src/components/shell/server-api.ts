import { headers } from "next/headers";
import { getEnv } from "@/env";
import type { ApiResult } from "./types";

/**
 * Marks our own server-side self-calls. A self-call that misses a route renders the not-found page; that page must
 * not load shell data again (it would recurse), so the shells skip data loading when this header is present.
 */
export const INTERNAL_HEADER = "x-tz-internal";

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Origin for self-calls. Never derived from an arbitrary Host header (SSRF): APP_BASE_URL when configured,
 * otherwise only a loopback host (local dev / e2e).
 */
async function origin(): Promise<string | null> {
  const configured = getEnv().APP_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  const host = (await headers()).get("host") ?? "";
  return LOOPBACK.test(host) ? `http://${host}` : null;
}

interface Options {
  /** Seconds the response may be reused (public resources only). */
  revalidate?: number;
}

/** GET a public JSON resource of our own API from a server component. Never throws. */
export async function apiGet<T>(path: string, opts: Options = {}): Promise<ApiResult<T>> {
  try {
    if (await isInternal()) return { ok: false, status: 508 };
    const base = await origin();
    if (!base) return { ok: false, status: 0 };
    const init: RequestInit & { next?: { revalidate: number } } = {
      headers: { accept: "application/json", [INTERNAL_HEADER]: "1" },
      signal: AbortSignal.timeout(8000),
    };
    const bypass = (await headers()).get("x-vercel-protection-bypass");
    if (bypass) (init.headers as Record<string, string>)["x-vercel-protection-bypass"] = bypass;
    if (opts.revalidate) init.next = { revalidate: opts.revalidate };
    else init.cache = "no-store";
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

async function isInternal(): Promise<boolean> {
  return (await headers()).get(INTERNAL_HEADER) === "1";
}
