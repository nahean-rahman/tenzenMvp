// Tenzen wrapper around the Better Auth HTTP handler (/api/auth/*). It adds, without changing Better Auth's
// own response shape ({ code, message }):
// - body validation with the shared Zod schemas (400 VALIDATION_ERROR),
// - the 5-failure sign-in lock (BR-AUTH-07; 15 min only while FF_AUTH_POLICY is on, otherwise until reset),
// - the 60 s verification-code resend cooldown (BR-AUTH-09),
// - staff rules: 30-min idle timeout, 2FA-only restricted session, 2FA can never be disabled (BR-AUTH-01/02),
// - staff console sign-in (`portal: "staff"`) refuses non-staff accounts with the generic error (BR-AUTH-14/06),
// - audit rows for sign-up, sign-in, sign-out, reset and 2FA changes (BR-GEN-07),
// - X-Request-Id and Retry-After headers.
import { AUTH_BODY_SCHEMAS, MAX_FAILED_SIGN_INS, OTP_RESEND_COOLDOWN_SECONDS } from "@tenzen/shared";
import { writeAudit, type AuditEntry } from "@tenzen/db";
import { getAuth, getAuthPolicy, nonStaffAccountId } from "./auth";
import { now } from "./clock";
import { db } from "./db";
import { clientIp, requestIdFrom } from "./http/route";
import { resolveSession, type SessionContext } from "./session";

/** "Locked until the password is reset" (BR-AUTH-07 without an approved duration). */
export const LOCKED_UNTIL_RESET = new Date("9999-12-31T00:00:00Z");

/** Paths a staff session without 2FA may call (enrolment / verification only). */
const STAFF_PRE_2FA_PATHS = new Set([
  "/get-session",
  "/sign-out",
  "/two-factor/enable",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/two-factor/get-totp-uri",
]);

/** Paths that never act on an existing session. */
const SESSIONLESS_PATHS = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/email-otp/send-verification-otp",
  "/email-otp/verify-email",
  "/request-password-reset",
  "/reset-password",
  "/ok",
  "/error",
]);

function authError(status: number, code: string, message: string, extra?: object, headers?: HeadersInit) {
  return new Response(JSON.stringify({ code, message, ...extra }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (req.method !== "POST") return null;
  try {
    const v: unknown = await req.clone().json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function jsonOf(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await res.clone().json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function withHeaders(res: Response, requestId: string): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Request-Id", requestId);
  const retry = headers.get("X-Retry-After");
  if (res.status === 429 && retry && !headers.has("Retry-After")) headers.set("Retry-After", retry);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export async function handleAuthRequest(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req);
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/auth/, "") || "/";
  const ip = clientIp(req);
  const userAgent = req.headers.get("user-agent");
  const audit = (entry: Omit<AuditEntry, "ip" | "userAgent">) =>
    writeAudit(db(), { ...entry, ip, userAgent }).catch((e: unknown) => {
      console.error(`[${requestId}] audit write failed`, e);
    });

  // 1. Validate documented bodies with the shared schemas.
  const body = await readJson(req);
  const schema = req.method === "POST" ? AUTH_BODY_SCHEMAS[path] : undefined;
  if (schema) {
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) {
      return withHeaders(
        authError(400, "VALIDATION_ERROR", "Check the highlighted fields.", {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message })),
        }),
        requestId,
      );
    }
  }
  const policy = await getAuthPolicy();
  if (path === "/sign-up/email" && typeof body?.password === "string" && body.password.length < policy.passwordMinLength) {
    return withHeaders(
      authError(400, "PASSWORD_TOO_SHORT", `Use at least ${policy.passwordMinLength} characters.`),
      requestId,
    );
  }

  // 2. Session rules for requests that act on an existing session.
  let pre: SessionContext | null = null;
  if (!SESSIONLESS_PATHS.has(path)) {
    const res = await resolveSession(req.headers);
    pre = res.ctx;
    if (!pre && res.reason === "session_idle_timeout" && path !== "/get-session" && path !== "/sign-out") {
      return withHeaders(
        authError(401, "SESSION_IDLE_TIMEOUT", "Your session timed out after 30 minutes of inactivity."),
        requestId,
      );
    }
    if (pre?.isStaff) {
      if (path === "/two-factor/disable") {
        return withHeaders(
          authError(403, "STAFF_TWO_FACTOR_REQUIRED", "Two-factor authentication is mandatory for staff accounts."),
          requestId,
        );
      }
      if (!pre.twoFactorSatisfied && !STAFF_PRE_2FA_PATHS.has(path)) {
        return withHeaders(
          authError(403, "TWO_FACTOR_REQUIRED", "Complete two-factor authentication to continue."),
          requestId,
        );
      }
    }
  }

  // 3. Pre-checks that need the target account.
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : null;
  const target =
    email && (path === "/sign-in/email" || path === "/request-password-reset")
      ? await db().user.findUnique({
          where: { email },
          select: { id: true, lockedUntil: true, failedLoginCount: true, twoFactorEnabled: true },
        })
      : null;
  // Staff console sign-in by an account without a staff role: Better Auth's before hook refuses it (no session, no
  // 2FA challenge). Here it only skips the lock reply, so the answer stays generic (BR-AUTH-06).
  const refusedStaffSignIn =
    path === "/sign-in/email" && body?.portal === "staff" && email ? await nonStaffAccountId(email) : null;
  if (path === "/sign-in/email" && !refusedStaffSignIn && target?.lockedUntil && target.lockedUntil > now()) {
    await audit({
      actor: { id: null, role: "guest" },
      action: "auth.sign_in_blocked_locked",
      entityType: "User",
      entityId: target.id,
    });
    return withHeaders(
      authError(403, "ACCOUNT_LOCKED", "Too many failed attempts. Try again later or reset your password."),
      requestId,
    );
  }
  if (path === "/email-otp/send-verification-otp" && email) {
    const recent = await db().verification.findFirst({
      where: { identifier: `email-verification-otp-${email}` },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const elapsed = recent ? (now().getTime() - recent.createdAt.getTime()) / 1000 : Infinity;
    if (elapsed < OTP_RESEND_COOLDOWN_SECONDS) {
      const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsed);
      return withHeaders(
        authError(429, "RESEND_COOLDOWN", `Wait ${wait} seconds before requesting a new code.`, { retryAfterSeconds: wait }, {
          "Retry-After": String(wait),
        }),
        requestId,
      );
    }
  }
  let resetUserId: string | null = null;
  if (path === "/reset-password" && typeof body?.token === "string") {
    const v = await db().verification.findFirst({
      where: { identifier: `reset-password:${body.token}` },
      select: { value: true },
    });
    resetUserId = v?.value ?? null;
  }

  // 4. Better Auth.
  const auth = await getAuth();
  let res = await auth.handler(req);

  // 5. Bookkeeping after the fact.
  const ok = res.status >= 200 && res.status < 300;
  const out = ok ? await jsonOf(res) : null;
  const outUser = (out?.user ?? null) as { id?: string } | null;

  switch (path) {
    case "/sign-up/email":
      // A duplicate email also gets 200 with a synthetic user (anti-enumeration, no code sent): only a user that
      // really exists gets the audit row.
      if (ok && outUser?.id && (await db().user.count({ where: { id: outUser.id } })) > 0) {
        await audit({
          actor: { id: outUser.id, role: "self" },
          action: "user.signed_up",
          entityType: "User",
          entityId: outUser.id,
          after: { accountType: body?.accountType, country: body?.country ?? null, emailVerified: false },
        });
      }
      break;
    case "/sign-in/email": {
      if (!target) break;
      if (refusedStaffSignIn) {
        // No password was checked, so the attempt does not count towards the BR-AUTH-07 lock.
        if (res.status === 401) {
          await audit({
            actor: { id: null, role: "guest" },
            action: "staff.sign_in.refused",
            entityType: "User",
            entityId: refusedStaffSignIn,
            metadata: { portal: "staff", reason: "no_staff_role" },
          });
        }
        break;
      }
      if (res.status === 401) {
        const count = target.failedLoginCount + 1;
        const lock = count >= MAX_FAILED_SIGN_INS;
        const lockedUntil = lock
          ? policy.lockSeconds === null
            ? LOCKED_UNTIL_RESET
            : new Date(now().getTime() + policy.lockSeconds * 1000)
          : null;
        await db().user.update({
          where: { id: target.id },
          data: { failedLoginCount: count, ...(lock ? { lockedUntil } : {}) },
        });
        await audit({
          actor: { id: null, role: "guest" },
          action: lock ? "auth.account_locked" : "auth.sign_in_failed",
          entityType: "User",
          entityId: target.id,
          metadata: { failedLoginCount: count },
        });
      } else if (ok) {
        const twoFactorRedirect = out?.twoFactorRedirect === true;
        await db().user.update({
          where: { id: target.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: null,
            ...(twoFactorRedirect ? {} : { lastLoginAt: now() }),
          },
        });
        await audit({
          actor: { id: target.id, role: "self" },
          action: twoFactorRedirect ? "auth.two_factor_challenged" : "auth.signed_in",
          entityType: "User",
          entityId: target.id,
          metadata: { method: "password" },
        });
        if (!twoFactorRedirect && !target.twoFactorEnabled) {
          const staff = await db().staffRoleAssignment.count({ where: { userId: target.id } });
          if (staff > 0 && out) {
            // Staff without TOTP get a restricted session: tell the client to go to enrolment (WF-057).
            const headers = new Headers(res.headers);
            headers.delete("content-length");
            res = new Response(JSON.stringify({ ...out, twoFactorEnrollmentRequired: true }), {
              status: res.status,
              headers,
            });
          }
        }
      }
      break;
    }
    case "/sign-out":
      if (ok && pre) {
        await audit({
          actor: { id: pre.user.id, role: pre.isStaff ? "staff" : "self" },
          action: "auth.signed_out",
          entityType: "Session",
          entityId: pre.session.id,
        });
      }
      break;
    case "/request-password-reset":
      if (ok && target) {
        await audit({
          actor: { id: null, role: "guest" },
          action: "auth.password_reset_requested",
          entityType: "User",
          entityId: target.id,
        });
      }
      break;
    case "/reset-password":
      if (ok && resetUserId) {
        await db().user.update({ where: { id: resetUserId }, data: { failedLoginCount: 0, lockedUntil: null } });
        await audit({
          actor: { id: resetUserId, role: "self" },
          action: "auth.password_reset",
          entityType: "User",
          entityId: resetUserId,
          metadata: { sessionsRevoked: true },
        });
      }
      break;
    case "/two-factor/enable":
      if (ok && pre) {
        await audit({
          actor: { id: pre.user.id, role: pre.isStaff ? "staff" : "self" },
          action: "user.two_factor_enrolment_started",
          entityType: "User",
          entityId: pre.user.id,
        });
      }
      break;
    case "/two-factor/verify-totp":
    case "/two-factor/verify-backup-code":
      if (ok) {
        const userId = pre?.user.id ?? outUser?.id ?? null;
        if (!userId) break;
        if (pre) {
          // Re-verification inside an existing session also counts as "2FA passed in this session".
          await db().session.updateMany({ where: { id: pre.session.id }, data: { twoFactorVerified: true } });
        }
        const enrolled = pre && !pre.user.twoFactorEnabled;
        if (!pre) await db().user.update({ where: { id: userId }, data: { lastLoginAt: now() } });
        await audit({
          actor: { id: userId, role: "self" },
          action: enrolled ? "user.two_factor_enabled" : pre ? "auth.two_factor_verified" : "auth.signed_in",
          entityType: "User",
          entityId: userId,
          metadata: { method: path.endsWith("backup-code") ? "backup_code" : "totp" },
          ...(enrolled ? { before: { twoFactorEnabled: false }, after: { twoFactorEnabled: true } } : {}),
        });
      }
      break;
    case "/two-factor/disable":
      if (ok && pre) {
        await audit({
          actor: { id: pre.user.id, role: "self" },
          action: "user.two_factor_disabled",
          entityType: "User",
          entityId: pre.user.id,
          before: { twoFactorEnabled: true },
          after: { twoFactorEnabled: false },
        });
      }
      break;
    default:
      break;
  }

  return withHeaders(res, requestId);
}
