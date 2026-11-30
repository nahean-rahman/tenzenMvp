// Wrapper for /api/test-support/* (TSUP-01..05, T1-01; NON-PRODUCTION). The guard runs first and every refusal is the
// standard 404 (never 401/403), so the surface is not discoverable. No session, no Origin check (server-to-server
// calls from the Playwright runner); write-class rate limit per IP; JSON validation with the shared schemas.
import type { z } from "zod";
import { ApiError, notFound, toApiError, validationFailed, zodIssues } from "./errors";
import { clientIp, jsonError, jsonResponse, requestIdFrom } from "./route";
import { consumeRate } from "./rate-limit";
import { testSupportAllowed } from "../services/test-support";

interface Ctx<B, Q> {
  body: B;
  query: Q;
  meta: { ip: string | null; userAgent: string | null };
}

export function testSupportRoute<B = undefined, Q = undefined>(
  handler: (c: Ctx<B, Q>) => Promise<{ status?: number; body: unknown }>,
  opts: { body?: z.ZodType<B>; query?: z.ZodType<Q> } = {},
): (req: Request) => Promise<Response> {
  return async (req) => {
    const requestId = requestIdFrom(req);
    try {
      if (!testSupportAllowed(req.headers)) throw notFound("Resource");
      const ip = clientIp(req);
      const rate = await consumeRate("write", `test-support:${ip ?? "unknown"}`);
      if (rate && !rate.allowed) {
        throw new ApiError("RATE_LIMITED", "Too many requests.", { retryAfterSeconds: rate.resetSeconds }, { "Retry-After": String(rate.resetSeconds) });
      }
      const parse = <T>(schema: z.ZodType<T> | undefined, value: unknown): T => {
        if (!schema) return undefined as T;
        const r = schema.safeParse(value);
        if (!r.success) throw validationFailed(zodIssues(r.error));
        return r.data;
      };
      const query = parse(opts.query, Object.fromEntries(new URL(req.url).searchParams));
      let raw: unknown;
      if (opts.body) {
        const text = await req.text();
        try {
          raw = text.trim() ? JSON.parse(text) : undefined;
        } catch {
          throw validationFailed([{ path: "", code: "invalid_json", message: "Request body is not valid JSON." }]);
        }
      }
      const body = parse(opts.body, raw);
      const out = await handler({ body, query, meta: { ip, userAgent: req.headers.get("user-agent") } });
      return jsonResponse(out.body, out.status ?? 200, requestId);
    } catch (e) {
      const err = toApiError(e);
      if (err.code === "INTERNAL_ERROR") console.error(`[${requestId}] test-support`, e);
      return jsonError(err, requestId);
    }
  };
}
