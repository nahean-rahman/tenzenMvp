// The /api/v1 route wrapper. Every handler goes through it, in this order (API_REFERENCE "Authorization"):
// request id → origin check (state-changing) → session + staff idle/2FA → role/permission → rate limit →
// schema validation → idempotency → handler (ownership checks inside, failing with 404) → error model.
import { randomUUID } from "node:crypto";
import { can, type PermissionKey } from "@tenzen/shared";
import type { z } from "zod";
import { track, type KeyActionEvent } from "../analytics";
import { trustedAppOrigins } from "../base-url";
import { IDLE_REMAINING_HEADER, idleRemainingSeconds, resolveSession, type SessionContext } from "../session";
import { ApiError, errorBody, forbidden, toApiError, unauthenticated, zodIssues, validationFailed } from "./errors";
import { abandonIdempotent, beginIdempotent, canonicalJson, completeIdempotent } from "./idempotency";
import { consumeRate, type RateClass } from "./rate-limit";
import { IMPERSONATION_READ_ONLY_MESSAGE, recordRefusedWrite } from "./write-gate";

export type AuthMode = "public" | "user" | "staff";

type RouteParams = Record<string, string | string[] | undefined>;
export interface NextRouteContext {
  params: Promise<RouteParams>;
}

export interface HandlerArgs<B, Q> {
  req: Request;
  requestId: string;
  /** Null only for `auth: "public"` routes called without a session. */
  session: SessionContext | null;
  params: Record<string, string>;
  body: B;
  query: Q;
  ip: string | null;
  userAgent: string | null;
}

export interface AuthedHandlerArgs<B, Q> extends HandlerArgs<B, Q> {
  session: SessionContext;
}

export interface RouteOptions<B, Q> {
  auth: AuthMode;
  /** Role check (collection level). A failure is 403. Resource ownership is checked in the handler (404). */
  permission?: PermissionKey;
  /** Extra ownership/precondition check before the handler; return false → 404. */
  ownership?: (args: AuthedHandlerArgs<B, Q>) => Promise<boolean> | boolean;
  body?: z.ZodType<B>;
  /** When true a missing/empty body is validated as `{}`. */
  optionalBody?: boolean;
  query?: z.ZodType<Q>;
  rateLimit?: RateClass;
  /** OpenAPI operationId; enables Idempotency-Key handling when `idempotency` is set. */
  operationId?: string;
  idempotency?: "optional" | "required";
  /** Staff without 2FA in this session may call it (ME-01 reports `two_factor_required` itself). */
  allowStaffWithout2fa?: boolean;
  /**
   * IMP-01..03 only: during an impersonation overlay the handler runs as the impersonating staff member (whose
   * context carries `impersonation`) and may write. Every other route sees the target user, read-only.
   */
  impersonationControl?: boolean;
  /**
   * BR-MKT-05: a key action. After the handler succeeds (2xx) the wrapper records this analytics event for the acting
   * user (server/analytics; a no-op unless PostHog is configured on staging, BR-MKT-03). Never for replays, errors or
   * impersonated sessions.
   */
  analyticsEvent?: KeyActionEvent;
}

function recordKeyAction(event: KeyActionEvent | undefined, session: SessionContext | null, status: number): void {
  if (!event || !session || session.impersonation || status < 200 || status >= 300) return;
  try {
    track(event, { distinctId: session.user.id, workspace: session.isStaff ? "staff" : session.activeWorkspace?.kind });
  } catch (e) {
    console.warn(`[analytics] ${event} skipped: ${e instanceof Error ? e.message : "error"}`);
  }
}

export type RouteResult = Response | { status?: number; body?: unknown; headers?: Record<string, string> };

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function requestIdFrom(req: Request): string {
  const incoming = req.headers.get("x-request-id");
  return incoming && REQUEST_ID_RE.test(incoming) ? incoming : `req_${randomUUID().replace(/-/g, "")}`;
}

export function clientIp(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim() || null;
  return req.headers.get("x-real-ip");
}

/** Same-origin check for state-changing requests (CSRF, API_REFERENCE "CSRF"). */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set<string>([new URL(req.url).origin]);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) {
    const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
    allowed.add(`${proto}://${host}`);
  }
  for (const o of trustedAppOrigins()) allowed.add(o);
  return allowed.has(origin);
}

export function jsonError(err: ApiError, requestId: string): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Request-Id": requestId,
    ...(err.headers ?? {}),
  };
  return new Response(JSON.stringify(errorBody(err, requestId)), { status: err.status, headers });
}

export function jsonResponse(
  body: unknown,
  status: number,
  requestId: string,
  headers: Record<string, string> = {},
): Response {
  if (status === 204) return new Response(null, { status, headers: { "X-Request-Id": requestId, ...headers } });
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
      ...headers,
    },
  });
}

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw validationFailed([{ path: "", code: "invalid_json", message: "Request body is not valid JSON." }]);
  }
}

/**
 * Query string → object for schema validation. A key given once is a string; a repeated key (OpenAPI `style: form,
 * explode: true` arrays, M2 catalog filters) is an array of its values, which a scalar schema rejects with 422.
 */
export function searchParamsObject(sp: URLSearchParams): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(sp.keys())) {
    const all = sp.getAll(key);
    out[key] = all.length === 1 ? all[0]! : all;
  }
  return out;
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw validationFailed(zodIssues(r.error));
  return r.data;
}

/** Wraps an /api/v1 handler with the shared auth, validation and error model. */
export function route<B = undefined, Q = undefined>(
  handler: (args: AuthedHandlerArgs<B, Q>) => Promise<RouteResult> | RouteResult,
  opts: RouteOptions<B, Q> & { auth: "user" | "staff" },
): (req: Request, ctx?: NextRouteContext) => Promise<Response>;
export function route<B = undefined, Q = undefined>(
  handler: (args: HandlerArgs<B, Q>) => Promise<RouteResult> | RouteResult,
  opts: RouteOptions<B, Q> & { auth: "public" },
): (req: Request, ctx?: NextRouteContext) => Promise<Response>;
export function route<B, Q>(
  handler: (args: AuthedHandlerArgs<B, Q>) => Promise<RouteResult> | RouteResult,
  opts: RouteOptions<B, Q>,
) {
  return async (req: Request, ctx?: NextRouteContext): Promise<Response> => {
    const requestId = requestIdFrom(req);
    let idempotencyId: string | null = null;
    try {
      if (MUTATING.has(req.method) && !isSameOrigin(req)) {
        throw forbidden("origin_mismatch", "Cross-origin requests are not allowed.");
      }

      let session: SessionContext | null = null;
      if (opts.auth !== "public") {
        const res = await resolveSession(req.headers);
        if (!res.ctx) {
          throw unauthenticated(
            res.reason,
            res.reason === "session_idle_timeout"
              ? "Your session timed out after 30 minutes of inactivity. Sign in again."
              : res.reason === "account_suspended"
                ? "This account is suspended. Contact support."
                : "Sign in to continue.",
          );
        }
        session = res.ctx;
        if (session.impersonation) {
          if (opts.impersonationControl) {
            session = { ...session.impersonation.staff, impersonation: session.impersonation };
          } else if (MUTATING.has(req.method)) {
            // BR-IMP-02: a view-as session is read-only; only IMP-03 (End session) may write. ADR-011 item 10: the
            // attempt is always audit-logged (`impersonation.write_refused`, no body).
            await recordRefusedWrite(session, req, { ip: clientIp(req), userAgent: req.headers.get("user-agent") });
            throw forbidden("impersonation_read_only", IMPERSONATION_READ_ONLY_MESSAGE);
          }
        }
        if (session.isStaff && !session.twoFactorSatisfied && !opts.allowStaffWithout2fa) {
          throw new ApiError("FORBIDDEN", "Complete two-factor authentication to continue.", {
            reason: "two_factor_required",
            twoFactorEnrolled: session.user.twoFactorEnabled,
          });
        }
        if (opts.auth === "staff" && !session.isStaff) throw forbidden("staff_only");
        if (opts.permission && !can(session.principal, opts.permission)) throw forbidden("missing_permission");
      }

      // Staff: seconds left in the 30-minute idle window after this request refreshed it (BR-AUTH-02). The client
      // times its warning modal from this header (spec 06 §1); the server stays authoritative.
      const idle = session ? idleRemainingSeconds(session.impersonation?.staff ?? session) : null;
      const sessionHeaders: Record<string, string> = idle === null ? {} : { [IDLE_REMAINING_HEADER]: String(idle) };

      const ip = clientIp(req);
      const rate = opts.rateLimit ?? (MUTATING.has(req.method) ? "write" : opts.auth === "public" ? "public-read" : "read");
      const rateUser = session?.impersonation?.staff.user.id ?? session?.user.id;
      const decision = await consumeRate(rate, rateUser ? `u:${rateUser}` : `ip:${ip ?? "unknown"}`);
      if (decision && !decision.allowed) {
        throw new ApiError(
          "RATE_LIMITED",
          "Too many requests. Try again shortly.",
          { retryAfterSeconds: decision.resetSeconds },
          {
            "Retry-After": String(decision.resetSeconds),
            "RateLimit-Limit": String(decision.limit),
            "RateLimit-Remaining": "0",
            "RateLimit-Reset": String(decision.resetSeconds),
          },
        );
      }

      const url = new URL(req.url);
      // Next 16 passes `ctx.params` as undefined for routes without dynamic segments.
      const rawParams = (ctx ? await ctx.params : undefined) ?? {};
      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawParams)) if (typeof v === "string") params[k] = v;

      const query = (opts.query ? parseWith(opts.query, searchParamsObject(url.searchParams)) : undefined) as Q;
      let body = undefined as B;
      let rawBody: unknown;
      if (opts.body) {
        rawBody = await readJson(req);
        body = parseWith(opts.body, rawBody === undefined && opts.optionalBody ? {} : rawBody);
      }

      const args: AuthedHandlerArgs<B, Q> = {
        req,
        requestId,
        session: session as SessionContext,
        params,
        body,
        query,
        ip,
        userAgent: req.headers.get("user-agent"),
      };

      if (opts.ownership && !(await opts.ownership(args))) throw new ApiError("NOT_FOUND", "Resource not found.");

      if (opts.idempotency && session) {
        const begin = await beginIdempotent(
          session.impersonation?.staff.user.id ?? session.user.id,
          opts.operationId ?? `${req.method} ${url.pathname}`,
          req.headers.get("idempotency-key"),
          rawBody ?? body,
          opts.idempotency === "required",
          // M3 L-1: the key is bound to this target (route + resource ids, acting user). Not the active workspace: a
          // request may change it (ONB-01 creates the company), and its retry must still replay.
          canonicalJson({ method: req.method, path: url.pathname, user: session.user.id }),
        );
        if (begin.kind === "replay") {
          return jsonResponse(begin.body, begin.status, requestId, {
            "Idempotent-Replayed": "true",
            ...sessionHeaders,
          });
        }
        if (begin.kind === "started") idempotencyId = begin.id;
      }

      const result = await handler(args);
      if (result instanceof Response) {
        try {
          result.headers.set("X-Request-Id", requestId);
          for (const [k, v] of Object.entries(sessionHeaders)) result.headers.set(k, v);
        } catch {
          // immutable headers (e.g. Response.redirect); the id is still in server logs
        }
        if (idempotencyId) await abandonIdempotent(idempotencyId);
        recordKeyAction(opts.analyticsEvent, session, result.status);
        return result;
      }
      const status = result.status ?? 200;
      if (idempotencyId) await completeIdempotent(idempotencyId, status, result.body ?? null);
      recordKeyAction(opts.analyticsEvent, session, status);
      return jsonResponse(result.body ?? null, status, requestId, { ...result.headers, ...sessionHeaders });
    } catch (err) {
      if (idempotencyId) await abandonIdempotent(idempotencyId).catch(() => undefined);
      const apiErr = toApiError(err);
      if (apiErr.code === "INTERNAL_ERROR") {
        // Never leak details to the client; keep a server log line with the request id.
        console.error(`[${requestId}]`, err);
      }
      return jsonError(apiErr, requestId);
    }
  };
}
