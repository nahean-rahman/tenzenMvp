// Tenzen wrapper around the Better Auth HTTP handler (/api/auth/*). It adds, without changing Better Auth's
// own response shape ({ code, message }):
// - deny by default: only the documented operations AUTH-01..11 (docs/api/openapi.yaml) reach Better Auth; any
//   other path answers 404 NOT_FOUND, a documented path with the wrong method 405 (security review H-2, B1, M-4),
// - a same-origin check on every POST (CSRF, L-3) in front of Better Auth's own origin check,
// - body validation with the shared Zod schemas (400 VALIDATION_ERROR),
// - the 5-failure sign-in lock (BR-AUTH-07; 15 min only while FF_AUTH_POLICY is on, otherwise until reset), with an
//   atomic counter (M-3), the lock + audit in one transaction (S3), a locked account answering exactly like a wrong
//   password (BR-AUTH-06, M-2) and one e-mail to the owner per lock, at most one per account per 24 h (S4, R2-06),
// - the 60 s verification-code resend cooldown keyed by e-mail whether or not an account exists (BR-AUTH-09, M-1);
//   every e-mail, verified or not, then goes through Better Auth (same per-IP rate limit and work, R2-01) and the
//   send callback in auth.ts drops the code for an already-verified account,
// - staff rules: 30-min idle timeout, 2FA-only restricted session, 2FA can never be disabled (BR-AUTH-01/02),
//   backup codes only after a confirmed TOTP, 5 in-session second-factor attempts (H-1),
// - staff console sign-in (`portal: "staff"`) refuses non-staff accounts with the generic error (BR-AUTH-14/06),
// - audit rows for sign-up, sign-in, sign-out, reset and 2FA changes (BR-GEN-07); audit failures are never swallowed,
// - AUTH-12..15 (M2, WF-029 / WF-055 security tab): change password, list my sessions (served from the database with
//   the session `token` removed), revoke one of my other sessions by id, and disable optional 2FA (refused for staff,
//   BR-AUTH-01); sessions Better Auth re-issues keep the caller's workspace and staff 2FA state,
// - X-Request-Id and Retry-After headers.
import { createHash, randomBytes } from "node:crypto";
import {
  AUTH_BODY_SCHEMAS,
  MAX_FAILED_SIGN_INS,
  OTP_RESEND_COOLDOWN_SECONDS,
  PASSWORD_EQUALS_EMAIL_MESSAGE,
  passwordEqualsEmail,
  changePasswordSchema,
  revokeSessionSchema,
  twoFactorDisableSchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { writeAudit, type AuditEntry } from "@tenzen/db";
import { getAuth, getAuthPolicy, hasVerifiedTotp, nonStaffAccountId, signUpContext, type Auth } from "./auth";
import { getEnv } from "@/env";
import { primaryBaseUrl } from "./base-url";
import { now, nowMs } from "./clock";
import { db } from "./db";
import { accountLockedEmail, sendEmail } from "./email";
import { consumeRate } from "./http/rate-limit";
import { clientIp, isSameOrigin, requestIdFrom } from "./http/route";
import { retryOnce } from "./retry";
import { resolveSession, type SessionContext } from "./session";
import { signUpRefusal } from "./signup-gate";

/** "Locked until the password is reset" (BR-AUTH-07 without an approved duration). */
export const LOCKED_UNTIL_RESET = new Date("9999-12-31T00:00:00Z");

/** Wrong second-factor codes allowed inside one session before it is ended (H-1). */
export const MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS = 5;

type Method = "GET" | "POST";

/**
 * The /api/auth operations Tenzen serves (AUTH-01..11 in docs/api/openapi.yaml, plus the e-mailed reset link of
 * AUTH-07). Everything else Better Auth would serve (update-user, change-password, sessions, email-OTP sign-in and
 * reset, OTP 2FA, backup-code regeneration, disable 2FA, …) is not part of the contract yet and answers 404.
 */
const ROUTES: { match: string | RegExp; method: Method }[] = [
  { match: "/sign-up/email", method: "POST" }, // AUTH-01
  { match: "/sign-in/email", method: "POST" }, // AUTH-02
  { match: "/sign-out", method: "POST" }, // AUTH-03
  { match: "/get-session", method: "GET" }, // AUTH-04
  { match: "/email-otp/send-verification-otp", method: "POST" }, // AUTH-05
  { match: "/email-otp/verify-email", method: "POST" }, // AUTH-06
  { match: "/request-password-reset", method: "POST" }, // AUTH-07
  { match: /^\/reset-password\/[A-Za-z0-9_-]+$/, method: "GET" }, // AUTH-07 e-mailed link → redirectTo
  { match: "/reset-password", method: "POST" }, // AUTH-08
  { match: "/two-factor/enable", method: "POST" }, // AUTH-09
  { match: "/two-factor/verify-totp", method: "POST" }, // AUTH-10
  { match: "/two-factor/verify-backup-code", method: "POST" }, // AUTH-11
  { match: "/change-password", method: "POST" }, // AUTH-12 (M2)
  { match: "/list-sessions", method: "GET" }, // AUTH-13 (M2, served by the wrapper without tokens)
  { match: "/revoke-session", method: "POST" }, // AUTH-14 (M2, by session id)
  { match: "/two-factor/disable", method: "POST" }, // AUTH-15 (M2, buyers and suppliers only)
];

/** Bodies of the M2 account-security operations (AUTH-12, AUTH-14, AUTH-15), validated like AUTH_BODY_SCHEMAS. */
const M2_AUTH_BODY_SCHEMAS: Record<string, z.ZodType> = {
  "/change-password": changePasswordSchema,
  "/revoke-session": revokeSessionSchema,
  "/two-factor/disable": twoFactorDisableSchema,
};

/** AUTH-12..15 act on the caller's own account and need a session. */
const ACCOUNT_SECURITY_PATHS = new Set(["/change-password", "/list-sessions", "/revoke-session", "/two-factor/disable"]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function routeFor(path: string, method: string): { ok: true } | { ok: false; status: 404 } | { ok: false; status: 405; allow: string } {
  const known = ROUTES.filter((r) => (typeof r.match === "string" ? r.match === path : r.match.test(path)));
  if (known.length === 0) return { ok: false, status: 404 };
  if (known.some((r) => r.method === method)) return { ok: true };
  return { ok: false, status: 405, allow: [...new Set(known.map((r) => r.method))].join(", ") };
}

/** Paths a staff session without 2FA may call (enrolment / verification only). */
const STAFF_PRE_2FA_PATHS = new Set([
  "/get-session",
  "/sign-out",
  "/two-factor/enable",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
]);

/** Paths that never act on an existing session. */
const SESSIONLESS_PATHS = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/email-otp/send-verification-otp",
  "/email-otp/verify-email",
  "/request-password-reset",
  "/reset-password",
]);

const SECOND_FACTOR_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code"]);

// ---- Counters in rate_limits (atomic upserts; keys never contain an e-mail address) ---------------------------

const emailHash = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
/** Failed sign-ins for an e-mail without an account (same work as for an existing one, M-2). */
export const signInFailureKey = (email: string) => `tz:signin-fail:${emailHash(email)}`;
/** Verification-code resend cooldown, per normalized e-mail whether or not an account exists (M-1). */
export const otpResendKey = (email: string) => `tz:otp-resend:${emailHash(email)}`;
const twoFactorAttemptsKey = (sessionId: string) => `tz:2fa-session:${sessionId}`;
/** Account-locked e-mail cap, per account (R2-06). */
export const lockEmailKey = (userId: string) => `tz:lock-mail:${userId}`;
/** At most one account-locked e-mail per account in this window (security review R2-06). */
export const LOCK_EMAIL_WINDOW_SECONDS = 24 * 60 * 60;

async function bumpCounter(key: string): Promise<number> {
  const t = nowMs();
  const rows = await db().$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${key}, 1, ${t})
    ON CONFLICT (key) DO UPDATE SET count = rate_limits.count + 1, last_request = ${t}
    RETURNING count`;
  return rows[0]?.count ?? 1;
}

/**
 * Claims the one slot of `key` per `windowSeconds` (atomic); returns null when claimed, otherwise the seconds left
 * until the slot opens again.
 */
async function claimSlot(key: string, windowSeconds: number): Promise<number | null> {
  const t = nowMs();
  const windowStart = t - windowSeconds * 1000;
  const rows = await db().$queryRaw<{ count: number; last_request: bigint }[]>`
    INSERT INTO rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${key}, 1, ${t})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.last_request <= ${windowStart} THEN 1 ELSE rate_limits.count + 1 END,
      last_request = CASE WHEN rate_limits.last_request <= ${windowStart} THEN ${t} ELSE rate_limits.last_request END
    RETURNING count, last_request`;
  const row = rows[0];
  if (!row || row.count <= 1) return null;
  const elapsed = (t - Number(row.last_request)) / 1000;
  return Math.max(1, Math.ceil(windowSeconds - elapsed));
}

/** Claims the resend slot for an e-mail; returns the seconds to wait when it is still cooling down. */
const claimResendSlot = (email: string) => claimSlot(otpResendKey(email), OTP_RESEND_COOLDOWN_SECONDS);

// ---- Responses ---------------------------------------------------------------------------------------------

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

/** Same request with a different JSON body (headers kept, length recomputed). */
function withJsonBody(req: Request, body: Record<string, unknown>): Request {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  return new Request(req.url, { method: req.method, headers, body: JSON.stringify(body) });
}

function withHeaders(res: Response, requestId: string, extraCookies: string[] = []): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Request-Id", requestId);
  for (const c of extraCookies) headers.append("Set-Cookie", c);
  const retry = headers.get("X-Retry-After");
  if (res.status === 429 && retry && !headers.has("Retry-After")) headers.set("Retry-After", retry);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Names of the cookies the request carries. */
function cookieNames(req: Request): Set<string> {
  const out = new Set<string>();
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    const name = (eq < 0 ? part : part.slice(0, eq)).trim();
    if (name) out.add(name);
  }
  return out;
}

/** Set-Cookie lines that clear the Better Auth session cookies (the session row itself is deleted separately). */
async function expiredSessionCookies(auth: Auth): Promise<string[]> {
  const ctx = await auth.$context;
  const out: string[] = [];
  for (const c of [ctx.authCookies.sessionToken, ctx.authCookies.sessionData]) {
    const secure = c.attributes.secure ? "; Secure" : "";
    out.push(`${c.name}=; Max-Age=0; Path=${c.attributes.path ?? "/"}; HttpOnly; SameSite=Lax${secure}`);
  }
  return out;
}

/** The session token in a Set-Cookie of this response (Better Auth signs it as `<token>.<signature>`), if any. */
async function sessionTokenSetBy(res: Response, auth: Auth): Promise<string | null> {
  const name = (await auth.$context).authCookies.sessionToken.name;
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const eq = pair!.indexOf("=");
    if (pair!.slice(0, eq).trim() !== name) continue;
    const value = decodeURIComponent(pair!.slice(eq + 1).trim());
    return value.split(".")[0] || null;
  }
  return null;
}

/** The "Forgot password" page for this account (staff go back to their console sign-in afterwards). */
async function forgotPasswordUrl(userId: string): Promise<string> {
  const roles = (await db().staffRoleAssignment.findMany({ where: { userId }, select: { role: true } })).map((r) => r.role);
  const portal = roles.length === 0 ? null : roles.every((r) => r === "support") ? "support" : "admin";
  return `${primaryBaseUrl()}/auth/forgot${portal ? `?portal=${portal}` : ""}`;
}

export async function handleAuthRequest(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req);
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/auth/, "") || "/";
  const ip = clientIp(req);
  const userAgent = req.headers.get("user-agent");
  const meta = { ip, userAgent };
  const audit = (entry: Omit<AuditEntry, "ip" | "userAgent">) => writeAudit(db(), { ...entry, ...meta });

  // 0. Deny by default, then same-origin for state changes.
  const route = routeFor(path, req.method);
  if (!route.ok) {
    return withHeaders(
      route.status === 404
        ? authError(404, "NOT_FOUND", "Not found.")
        : authError(405, "METHOD_NOT_ALLOWED", "Method not allowed.", undefined, { Allow: route.allow }),
      requestId,
    );
  }
  if (req.method === "POST" && req.headers.has("origin") && !isSameOrigin(req)) {
    return withHeaders(authError(403, "INVALID_ORIGIN", "Cross-origin requests are not allowed."), requestId);
  }

  // 1. Validate documented bodies with the shared schemas.
  const body = await readJson(req);
  const schema = req.method === "POST" ? (AUTH_BODY_SCHEMAS[path] ?? M2_AUTH_BODY_SCHEMAS[path]) : undefined;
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
  // D-33 soft launch: invite-only self-registration, enforced on the server before any account is created.
  if (path === "/sign-up/email" && signUpRefusal(body?.email, getEnv())) {
    return withHeaders(
      authError(
        403,
        "SIGNUP_INVITE_ONLY",
        "Tenzen is open by invitation during launch. Ask your Tenzen contact for an invitation.",
      ),
      requestId,
    );
  }
  const policy = await getAuthPolicy();
  if (path === "/sign-up/email" && typeof body?.password === "string" && body.password.length < policy.passwordMinLength) {
    return withHeaders(
      authError(400, "PASSWORD_TOO_SHORT", `Use at least ${policy.passwordMinLength} characters.`),
      requestId,
    );
  }
  // BR-AUTH-12 (FF_AUTH_POLICY): the password must not be the e-mail. Sign-up compares with the e-mail in the same
  // body, so the answer reveals nothing about other accounts; AUTH-08 and AUTH-12 check below once the account is known.
  const passwordIsEmail = () =>
    authError(400, "PASSWORD_EQUALS_EMAIL", PASSWORD_EQUALS_EMAIL_MESSAGE, {
      issues: [{ path: path === "/sign-up/email" ? "password" : "newPassword", code: "password_equals_email", message: PASSWORD_EQUALS_EMAIL_MESSAGE }],
    });
  if (
    policy.passwordNotEmail &&
    path === "/sign-up/email" &&
    typeof body?.password === "string" &&
    typeof body.email === "string" &&
    passwordEqualsEmail(body.password, body.email)
  ) {
    return withHeaders(passwordIsEmail(), requestId);
  }

  const auth = await getAuth();

  // 2. Session rules for requests that act on an existing session.
  let pre: SessionContext | null = null;
  if (!SESSIONLESS_PATHS.has(path)) {
    const res = await resolveSession(req.headers);
    // An impersonation overlay (IMP-01) describes the target; Better Auth calls always act for the staff member.
    pre = res.ctx?.impersonation?.staff ?? res.ctx;
    if (!pre && res.reason === "session_idle_timeout" && path !== "/get-session" && path !== "/sign-out") {
      return withHeaders(
        authError(401, "SESSION_IDLE_TIMEOUT", "Your session timed out after 30 minutes of inactivity."),
        requestId,
      );
    }
    if (pre?.isStaff && !pre.twoFactorSatisfied && !STAFF_PRE_2FA_PATHS.has(path)) {
      return withHeaders(
        authError(403, "TWO_FACTOR_REQUIRED", "Complete two-factor authentication to continue."),
        requestId,
      );
    }
    if (ACCOUNT_SECURITY_PATHS.has(path)) {
      if (!pre) return withHeaders(authError(401, "UNAUTHORIZED", "Sign in to continue."), requestId);
      // A read-only "view as" overlay (BR-IMP-02) never changes the staff member's own credentials or sessions.
      if (res.ctx?.impersonation && req.method === "POST") {
        return withHeaders(authError(403, "IMPERSONATION_READ_ONLY", "You are viewing as another user. This session is read-only."), requestId);
      }
      const early = await accountSecurityPreflight(path, pre, body, meta);
      if (early) return withHeaders(early, requestId);
      if (
        policy.passwordNotEmail &&
        path === "/change-password" &&
        typeof body?.newPassword === "string" &&
        passwordEqualsEmail(body.newPassword, pre.user.email)
      ) {
        return withHeaders(passwordIsEmail(), requestId);
      }
    }
  }

  // 2b. Second factor inside a session (enrolment or re-verification), H-1.
  let attemptKey: string | null = null;
  let attempt = 0;
  if (pre && SECOND_FACTOR_PATHS.has(path)) {
    if (path === "/two-factor/verify-backup-code" && !(await hasVerifiedTotp(pre.user.id))) {
      // Backup codes from an unconfirmed /two-factor/enable must never stand in for TOTP enrolment.
      return withHeaders(
        authError(
          403,
          "TWO_FACTOR_NOT_ENROLLED",
          "Backup codes work only after two-factor authentication is set up. Enter the code from your authenticator app.",
        ),
        requestId,
      );
    }
    attemptKey = twoFactorAttemptsKey(pre.session.id);
    attempt = await bumpCounter(attemptKey);
    if (attempt > MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS) {
      return withHeaders(await endSessionForAttempts(pre, meta, requestId), requestId, await expiredSessionCookies(auth));
    }
  }

  // 2c. A second-factor call with neither a live session nor a sign-in challenge cookie can only fail; Better Auth
  // would answer 401 INVALID_TWO_FACTOR_COOKIE. Answer it here so such calls (e.g. parallel attempts whose session
  // was just ended by the attempt limit) never use up the per-IP rate limit and turn into 429s.
  if (!pre && SECOND_FACTOR_PATHS.has(path)) {
    const challenge = (await auth.$context).createAuthCookie("two_factor").name;
    if (!cookieNames(req).has(challenge)) {
      return withHeaders(authError(401, "INVALID_TWO_FACTOR_COOKIE", "Invalid two factor cookie"), requestId);
    }
  }

  // 3. Pre-checks that need the target account.
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : null;
  const target =
    email && (path === "/sign-in/email" || path === "/request-password-reset")
      ? await db().user.findUnique({
          where: { email },
          select: { id: true, name: true, email: true, emailVerified: true, lockedUntil: true, twoFactorEnabled: true },
        })
      : null;
  // Staff console sign-in by an account without a staff role: Better Auth's before hook refuses it (no session, no
  // 2FA challenge). Here it only skips the lock handling, so the answer stays generic (BR-AUTH-06).
  const refusedStaffSignIn =
    path === "/sign-in/email" && body?.portal === "staff" && email ? await nonStaffAccountId(email) : null;

  let forwarded = req;
  let blockedByLock = false;
  if (path === "/sign-in/email" && !refusedStaffSignIn && target?.lockedUntil && target.lockedUntil > now()) {
    // Locked (BR-AUTH-07): Better Auth checks a random password that cannot match, so the answer, its headers and
    // its timing are exactly those of a wrong password (BR-AUTH-06). The real password is never checked.
    blockedByLock = true;
    forwarded = withJsonBody(req, { ...body, password: randomBytes(32).toString("base64url") });
  }
  if (path === "/sign-in/email" && body && policy.browserSessionWithoutRememberMe && body.rememberMe !== true) {
    // BR-AUTH-12 (FF_AUTH_POLICY): no remember-me (unticked or omitted) means a browser session of at most 24 h.
    // Better Auth then sets the session cookie without Max-Age, keeps the session at 24 h and never extends it.
    const sent = forwarded === req ? body : ((await readJson(forwarded)) ?? body);
    forwarded = withJsonBody(req, { ...sent, rememberMe: false });
  }

  if (path === "/email-otp/send-verification-otp" && email) {
    const wait = await claimResendSlot(email);
    if (wait !== null) {
      return withHeaders(
        authError(429, "RESEND_COOLDOWN", `Wait ${wait} seconds before requesting a new code.`, { retryAfterSeconds: wait }, {
          "Retry-After": String(wait),
        }),
        requestId,
      );
    }
    // No shortcut for already-verified accounts (R2-01): they go through Better Auth like every other e-mail, so
    // the per-IP rate limit and the work done are the same; sendVerificationOTP in auth.ts drops their code.
  }

  let signUp: { accountType: "buyer" | "supplier"; country: string | null } | null = null;
  if (path === "/sign-up/email" && body) {
    // accountType / country are input:false in Better Auth; the user-create hook takes them from signUpContext.
    signUp = { accountType: body.accountType as "buyer" | "supplier", country: (body.country as string | undefined) ?? null };
    const rest = { ...body };
    delete rest.accountType;
    delete rest.country;
    forwarded = withJsonBody(req, rest);
  }

  let resetUserId: string | null = null;
  if (path === "/reset-password" && typeof body?.token === "string") {
    const v = await db().verification.findFirst({
      where: { identifier: `reset-password:${body.token}` },
      select: { value: true },
    });
    resetUserId = v?.value ?? null;
    if (policy.passwordNotEmail && resetUserId && typeof body.newPassword === "string") {
      // Only a valid, unexpired-or-not token reaches this check, and its holder was sent the link at that e-mail.
      const u = await db().user.findUnique({ where: { id: resetUserId }, select: { email: true } });
      if (u && passwordEqualsEmail(body.newPassword, u.email)) return withHeaders(passwordIsEmail(), requestId);
    }
  }

  // AUTH-14: AUTH-13 never hands out tokens, so the wrapper resolves the (already checked) id to its token.
  let revokedSessionId: string | null = null;
  if (path === "/revoke-session" && pre && typeof body?.sessionId === "string") {
    const target = await db().session.findFirst({ where: { id: body.sessionId, userId: pre.user.id }, select: { id: true, token: true } });
    if (!target) return withHeaders(authError(404, "SESSION_NOT_FOUND", "Session not found."), requestId);
    revokedSessionId = target.id;
    forwarded = withJsonBody(req, { token: target.token });
  }

  // 4. Better Auth.
  let res = signUp ? await signUpContext.run(signUp, () => auth.handler(forwarded)) : await auth.handler(forwarded);

  // 5. Bookkeeping after the fact. Audit writes are awaited and never swallowed (S3).
  const ok = res.status >= 200 && res.status < 300;
  const out = ok ? await jsonOf(res) : null;
  const outUser = (out?.user ?? null) as { id?: string } | null;
  const extraCookies: string[] = [];

  switch (path) {
    case "/sign-up/email":
      if (ok && email) {
        // New and already-registered e-mails alike: the resend cooldown starts now (M-1).
        await claimResendSlot(email);
        // A duplicate email also gets 200 with a synthetic user (anti-enumeration, no code sent): only a user that
        // really exists gets the audit row.
        if (outUser?.id && (await db().user.count({ where: { id: outUser.id } })) > 0) {
          await audit({
            actor: { id: outUser.id, role: "self" },
            action: "user.signed_up",
            entityType: "User",
            entityId: outUser.id,
            after: { accountType: signUp?.accountType, country: signUp?.country ?? null, emailVerified: false },
          });
        }
      }
      break;
    case "/sign-in/email": {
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
      if (blockedByLock && target) {
        await audit({
          actor: { id: null, role: "guest" },
          action: "auth.sign_in_blocked_locked",
          entityType: "User",
          entityId: target.id,
        });
        break;
      }
      if (res.status === 401) {
        if (!target) {
          if (email) await bumpCounter(signInFailureKey(email));
          break;
        }
        const lockedNow = await recordFailedSignIn(target.id, policy.lockSeconds, meta);
        // Once per lock, at most once per account per 24 h (S4, R2-06): the owner learns why sign-in stopped working
        // and how to get back in. The audit row is written for every lock regardless.
        if (lockedNow && (await claimSlot(lockEmailKey(target.id), LOCK_EMAIL_WINDOW_SECONDS)) === null) {
          try {
            await sendEmail({
              to: target.email,
              ...accountLockedEmail({ name: target.name, url: await forgotPasswordUrl(target.id) }),
            });
          } catch (e) {
            console.error(`[${requestId}] account-locked e-mail failed`, e instanceof Error ? e.name : "error");
          }
        }
      } else if (ok && target) {
        const twoFactorRedirect = out?.twoFactorRedirect === true;
        await db().$transaction(async (tx) => {
          await tx.user.update({
            where: { id: target.id },
            data: {
              failedLoginCount: 0,
              lockedUntil: null,
              ...(twoFactorRedirect ? {} : { lastLoginAt: now() }),
            },
          });
          await writeAudit(tx, {
            actor: { id: target.id, role: "self" },
            action: twoFactorRedirect ? "auth.two_factor_challenged" : "auth.signed_in",
            entityType: "User",
            entityId: target.id,
            metadata: { method: "password" },
            ...meta,
          });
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
        const userId = resetUserId;
        await db().$transaction(async (tx) => {
          const before = await tx.user.findUnique({ where: { id: userId }, select: { lockedUntil: true } });
          await tx.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil: null } });
          await writeAudit(tx, {
            actor: { id: userId, role: "self" },
            action: "auth.password_reset",
            entityType: "User",
            entityId: userId,
            metadata: { sessionsRevoked: true, lockCleared: !!before?.lockedUntil },
            ...meta,
          });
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
    case "/two-factor/verify-backup-code": {
      const method = path.endsWith("backup-code") ? "backup_code" : "totp";
      if (!ok) {
        if (pre && attemptKey && attempt >= MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS) {
          res = await endSessionForAttempts(pre, meta, requestId);
          extraCookies.push(...(await expiredSessionCookies(auth)));
        }
        break;
      }
      const userId = pre?.user.id ?? outUser?.id ?? null;
      if (!userId) break;
      if (attemptKey) await db().rateLimit.deleteMany({ where: { key: attemptKey } });
      // The flag follows the database: TOTP confirmed and 2FA enabled now (never just "this path succeeded").
      const enrolledNow = await hasVerifiedTotp(userId);
      const enrolment = !!pre && !pre.user.twoFactorEnabled && enrolledNow;
      // TOTP enrolment replaces the session (Better Auth creates a new one before it marks the secret verified), so
      // the flag goes on the session this response hands out, else on the current one.
      const sessionToken = pre ? await sessionTokenSetBy(res, auth) : null;
      await db().$transaction(async (tx) => {
        if (pre) {
          await tx.session.updateMany({
            where: sessionToken ? { token: sessionToken, userId } : { id: pre.session.id },
            data: { twoFactorVerified: enrolledNow },
          });
        } else {
          await tx.user.update({ where: { id: userId }, data: { lastLoginAt: now() } });
        }
        await writeAudit(tx, {
          actor: { id: userId, role: "self" },
          action: enrolment ? "user.two_factor_enabled" : pre ? "auth.two_factor_verified" : "auth.signed_in",
          entityType: "User",
          entityId: userId,
          metadata: { method },
          ...(enrolment ? { before: { twoFactorEnabled: false }, after: { twoFactorEnabled: true } } : {}),
          ...meta,
        });
      });
      break;
    }
    case "/change-password":
      if (ok && pre) {
        const revokedOtherSessions = body?.revokeOtherSessions === true;
        // Better Auth replaces every session when revoking the others; the new one keeps this session's state.
        if (revokedOtherSessions) await carrySessionState(pre, await sessionTokenSetBy(res, auth));
        await audit({
          actor: { id: pre.user.id, role: pre.isStaff ? "staff" : "self" },
          action: "user.password_changed",
          entityType: "User",
          entityId: pre.user.id,
          metadata: { revokedOtherSessions },
        });
      }
      break;
    case "/revoke-session":
      if (ok && pre && revokedSessionId) {
        await audit({
          actor: { id: pre.user.id, role: pre.isStaff ? "staff" : "self" },
          action: "session.revoked",
          entityType: "Session",
          entityId: revokedSessionId,
          metadata: { revokedBy: "owner" },
        });
      }
      break;
    case "/two-factor/disable":
      if (ok && pre) {
        // Better Auth re-issues the session with the new user data; keep the active workspace.
        await carrySessionState(pre, await sessionTokenSetBy(res, auth));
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

  return withHeaders(res, requestId, extraCookies);
}

/**
 * Checks for AUTH-13..15 that answer before Better Auth runs. AUTH-13 is answered here entirely: the caller's
 * unexpired sessions, newest first, without the `token` field (session tokens never reach the browser).
 */
async function accountSecurityPreflight(
  path: string,
  pre: SessionContext,
  body: Record<string, unknown> | null,
  meta: { ip: string | null; userAgent: string | null },
): Promise<Response | null> {
  switch (path) {
    case "/list-sessions": {
      const decision = await consumeRate("read", `u:${pre.user.id}`);
      if (decision && !decision.allowed) {
        return authError(429, "TOO_MANY_REQUESTS", "Too many requests. Try again shortly.", undefined, {
          "Retry-After": String(decision.resetSeconds),
        });
      }
      const rows = await db().session.findMany({
        where: { userId: pre.user.id, expiresAt: { gt: now() } },
        select: { id: true, createdAt: true, updatedAt: true, expiresAt: true, ipAddress: true, userAgent: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      const out = rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        current: r.id === pre.session.id,
      }));
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    case "/revoke-session": {
      const id = typeof body?.sessionId === "string" ? body.sessionId : "";
      if (id === pre.session.id) {
        return authError(400, "CANNOT_REVOKE_CURRENT_SESSION", "This is the session you are using. Sign out instead.");
      }
      const target = UUID_RE.test(id)
        ? await db().session.findFirst({ where: { id, userId: pre.user.id, expiresAt: { gt: now() } }, select: { id: true } })
        : null;
      if (!target) return authError(404, "SESSION_NOT_FOUND", "Session not found.");
      return null;
    }
    case "/two-factor/disable": {
      // BR-AUTH-01: staff 2FA is mandatory, also for staff who hold a company membership. Refused before the password
      // is checked.
      if (pre.isStaff) {
        await writeAudit(db(), {
          actor: { id: pre.user.id, role: "staff" },
          action: "user.two_factor_disable_refused",
          entityType: "User",
          entityId: pre.user.id,
          metadata: { reason: "staff_two_factor_required" },
          ...meta,
        });
        return authError(403, "TWO_FACTOR_REQUIRED_FOR_STAFF", "Two-factor authentication is mandatory for staff accounts.");
      }
      const u = await db().user.findUnique({ where: { id: pre.user.id }, select: { twoFactorEnabled: true } });
      if (!u?.twoFactorEnabled) return authError(400, "TWO_FACTOR_NOT_ENABLED", "Two-factor authentication is not turned on.");
      return null;
    }
    default:
      return null;
  }
}

/** Copies the active workspace and the staff 2FA state of `pre`'s session onto the session Better Auth just issued. */
async function carrySessionState(pre: SessionContext, newToken: string | null): Promise<void> {
  if (!newToken) return;
  await db().session.updateMany({
    where: { token: newToken, userId: pre.user.id },
    data: {
      activeWorkspace: pre.session.activeWorkspace,
      twoFactorVerified: pre.session.twoFactorVerified,
      lastActiveAt: now(),
    },
  });
}

/**
 * One failed password for an existing account (BR-AUTH-07): atomic increment, lock decided from the returned value,
 * lock + audit row in the same transaction. Returns true only for the request that set the lock.
 */
async function recordFailedSignIn(
  userId: string,
  lockSeconds: number | null,
  meta: { ip: string | null; userAgent: string | null },
): Promise<boolean> {
  return db().$transaction(async (tx) => {
    // B-24 / BR-AUTH-07 (D-31): a timed lock that has run out starts a fresh count of 5 attempts. Without this the
    // count stayed at 5 after expiry and the next single wrong password locked the account again, which is stricter
    // than the approved rule and makes it easier to keep someone else locked out. The until-reset lock (flag off)
    // never expires here, so it is unaffected.
    await tx.user.updateMany({
      where: { id: userId, lockedUntil: { lte: now() } },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    const { failedLoginCount: count } = await tx.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    let locked = false;
    if (count >= MAX_FAILED_SIGN_INS) {
      const at = now();
      const lockedUntil = lockSeconds === null ? LOCKED_UNTIL_RESET : new Date(at.getTime() + lockSeconds * 1000);
      // Only the request that moves the account from unlocked to locked sets the lock (and sends the one e-mail).
      const set = await tx.user.updateMany({
        where: { id: userId, OR: [{ lockedUntil: null }, { lockedUntil: { lte: at } }] },
        data: { lockedUntil },
      });
      locked = set.count === 1;
    }
    await writeAudit(tx, {
      actor: { id: null, role: "guest" },
      action: locked ? "auth.account_locked" : "auth.sign_in_failed",
      entityType: "User",
      entityId: userId,
      metadata: { failedLoginCount: count },
      ...meta,
    });
    return locked;
  });
}

/** A UUIDv7 (RFC 9562) for rows inserted with raw SQL, matching the `@default(uuid(7))` ids Prisma writes. */
function uuidV7(): string {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Too many wrong second-factor codes in one session: end the session, audit it, answer 401 (H-1).
 *
 * Parallel attempts all land here at once, so this never opens an interactive transaction (which can time out
 * waiting for a pooled connection and surface as a 500). The session delete and its audit row are ONE statement:
 * only the request that actually deletes the session writes the row, both commit together, and every other request
 * (session already gone) gets the same 401. A failed statement is retried once (security M5 re-check L-1, reviewer
 * N2); each failure is logged with the request id. If the retry fails too, the answer is still 401: the attempt
 * counter stays above the limit, so the session can make no further attempts.
 */
async function endSessionForAttempts(
  pre: SessionContext,
  meta: { ip: string | null; userAgent: string | null },
  requestId: string,
): Promise<Response> {
  // The session's attempt counter is deliberately kept: requests still in flight for this session must keep
  // seeing a count above the limit. Clearing it let them start a fresh count and reach Better Auth, whose per-IP
  // rate limit then answered 429 instead of 401. The row names a session that no longer exists.
  const metadata = JSON.stringify({ attempts: MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS, sessionId: pre.session.id });
  await retryOnce(
    () => db().$executeRaw`
      WITH ended AS (DELETE FROM sessions WHERE id = ${pre.session.id}::uuid RETURNING id)
      INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, metadata, ip, user_agent)
      SELECT ${uuidV7()}::uuid, ${pre.user.id}::uuid, ${pre.isStaff ? "staff" : "self"},
             'auth.two_factor_attempts_exceeded', 'User', ${pre.user.id}::uuid, ${metadata}::jsonb,
             ${meta.ip}, ${meta.userAgent}
      FROM ended`,
    (err, attempt) =>
      console.error(
        `[${requestId}] ending the session after too many 2FA attempts failed (attempt ${attempt} of 2)`,
        err instanceof Error ? err.name : "error",
      ),
  );
  return authError(401, "TWO_FACTOR_ATTEMPTS_EXCEEDED", "Too many incorrect codes. Sign in again to continue.");
}
