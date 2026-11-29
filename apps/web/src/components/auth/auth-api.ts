"use client";
// Browser calls for the auth screens: Better Auth endpoints under /api/auth (AUTH-01..11, wrapped by the Tenzen
// handler that adds VALIDATION_ERROR, ACCOUNT_SUSPENDED, RESEND_COOLDOWN, TWO_FACTOR_REQUIRED,
// TWO_FACTOR_NOT_ENROLLED, TWO_FACTOR_ATTEMPTS_EXCEEDED, SESSION_IDLE_TIMEOUT and `twoFactorEnrollmentRequired`;
// a locked account answers like a wrong password, BR-AUTH-06), plus ME-01 and ONB-01 under /api/v1.
// Same-origin, cookie session. Never throws: callers render their error states from the result.
import type { BuyerOnboardingInput, Workspace } from "@tenzen/shared";

export interface FieldIssue {
  path: string;
  message: string;
  code?: string;
}

export type AuthFailure = {
  ok: false;
  /** 0 = network failure. */
  status: number;
  /** Better Auth / Tenzen auth code (e.g. INVALID_EMAIL_OR_PASSWORD) or the /api/v1 error code. */
  code: string | null;
  /** /api/v1 `details.reason`. */
  reason: string | null;
  message: string | null;
  issues: FieldIssue[];
  retryAfterSeconds: number | null;
  requestId: string | null;
};

export type AuthResult<T> = { ok: true; data: T } | AuthFailure;

type Body = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<AuthResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: null,
      reason: null,
      message: null,
      issues: [],
      retryAfterSeconds: null,
      requestId: null,
    };
  }
  let json: Body | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Body) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? {}) as T };

  // Better Auth shape: { code, message, issues?, retryAfterSeconds? }. /api/v1 shape: { error: { code, message, details } }.
  const v1 = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Body;
  } | null;
  const details = (v1?.details ?? json ?? {}) as Body;
  const rawIssues = (details.issues ?? []) as FieldIssue[];
  const retryHeader = Number(res.headers.get("retry-after"));
  const retry =
    typeof details.retryAfterSeconds === "number"
      ? details.retryAfterSeconds
      : Number.isFinite(retryHeader) && retryHeader > 0
        ? retryHeader
        : null;
  return {
    ok: false,
    status: res.status,
    code: (v1?.code ?? (typeof json?.code === "string" ? json.code : null)) || null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: (v1?.message ?? (typeof json?.message === "string" ? json.message : null)) || null,
    issues: Array.isArray(rawIssues) ? rawIssues : [],
    retryAfterSeconds: retry,
    requestId: v1?.requestId ?? res.headers.get("x-request-id"),
  };
}

export interface SignInResponse {
  redirect?: boolean;
  token?: string | null;
  user?: { id: string; email: string; name: string };
  /** The account has TOTP enabled: a second step is needed (no session yet). */
  twoFactorRedirect?: boolean;
  /** Staff without TOTP: a restricted session that may only enrol (WF-057). */
  twoFactorEnrollmentRequired?: boolean;
}

/** AUTH-03 */
export const signInEmail = (body: {
  email: string;
  password: string;
  rememberMe?: boolean;
  /** Staff console sign-in: the server refuses accounts without a staff role (generic 401). */
  portal?: "staff";
}) =>
  request<SignInResponse>("/api/auth/sign-in/email", { body });

/** AUTH-01 */
export const signUpEmail = (body: {
  email: string;
  password: string;
  name: string;
  accountType: "buyer" | "supplier";
  country?: string;
  phone?: string;
  acceptTerms: true;
}) =>
  request<{ token: string | null; user: { id: string; email: string } }>(
    "/api/auth/sign-up/email",
    { body },
  );

/** AUTH-02 (send) */
export const sendVerificationOtp = (email: string) =>
  request<{ success: boolean }>("/api/auth/email-otp/send-verification-otp", {
    body: { email, type: "email-verification" },
  });

/** AUTH-02 (verify; signs the user in on success) */
export const verifyEmailOtp = (email: string, otp: string) =>
  request<{ status: boolean; token?: string | null }>("/api/auth/email-otp/verify-email", {
    body: { email, otp },
  });

/** AUTH-05 */
export const requestPasswordReset = (email: string, redirectTo: string) =>
  request<{ status: boolean }>("/api/auth/request-password-reset", { body: { email, redirectTo } });

/** AUTH-06 */
export const resetPassword = (newPassword: string, token: string) =>
  request<{ status: boolean }>("/api/auth/reset-password", { body: { newPassword, token } });

/** AUTH-08: starts TOTP enrolment; returns the otpauth URI and single-use backup codes. */
export const enableTwoFactor = (password: string) =>
  request<{ totpURI: string; backupCodes: string[] }>("/api/auth/two-factor/enable", {
    body: { password },
  });

/** AUTH-09/10 */
export const verifyTotp = (code: string, trustDevice: boolean) =>
  request<{ token?: string }>("/api/auth/two-factor/verify-totp", { body: { code, trustDevice } });

/** AUTH-11 */
export const verifyBackupCode = (code: string, trustDevice: boolean) =>
  request<{ token?: string }>("/api/auth/two-factor/verify-backup-code", {
    body: { code, trustDevice },
  });

/** AUTH-04 */
export const signOut = () => request<{ success: boolean }>("/api/auth/sign-out", { body: {} });

export interface MeSummary {
  user: { id: string; email: string; name: string; emailVerified: boolean };
  staff: {
    roles: string[];
    twoFactorEnrolled: boolean;
    twoFactorVerifiedThisSession: boolean;
  } | null;
  workspaces: Workspace[];
  activeWorkspace: string | null;
}

/** ME-01 */
export const getMe = () => request<MeSummary>("/api/v1/me");

/** ONB-01 */
export const createBuyerOnboarding = (body: BuyerOnboardingInput) =>
  request<{ company: { id: string; name: string }; workspace: Workspace }>(
    "/api/v1/onboarding/buyer",
    {
      body,
    },
  );

/** Plain-language text for an auth failure. Never blames the user (BR-AUTH-06, spec 10). */
export function describeAuthFailure(f: AuthFailure): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 429 && f.code !== "RESEND_COOLDOWN") {
    return `Too many attempts in a short time. Wait ${f.retryAfterSeconds ?? 60} seconds and try again.`;
  }
  switch (f.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "INVALID_PASSWORD":
    case "INVALID_EMAIL":
      return "That email and password combination didn't match our records. Check both and try again, or reset your password.";
    case "ACCOUNT_LOCKED":
      return "Sign-in is paused for this account after several unsuccessful attempts. Try again later or reset your password.";
    case "ACCOUNT_SUSPENDED":
      return "This account is suspended. Contact support to restore access.";
    case "EMAIL_NOT_VERIFIED":
      return "Verify your email address before signing in. We can send you a new code.";
    case "TWO_FACTOR_ATTEMPTS_EXCEEDED":
      return "Too many incorrect codes. Sign in again to continue.";
    case "TWO_FACTOR_NOT_ENROLLED":
      return "Backup codes work only after two-factor authentication is set up. Enter the code from your authenticator app.";
    case "SESSION_IDLE_TIMEOUT":
      return "Your session timed out after 30 minutes of inactivity. Sign in again to continue.";
    case "INVALID_CODE":
    case "INVALID_TWO_FACTOR_CODE":
    case "INVALID_OTP":
    case "OTP_EXPIRED":
    case "INVALID_BACKUP_CODE":
      return "That code didn't work. Check it and try again.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many attempts with this code. Request a new one.";
    case "VALIDATION_ERROR":
    case "VALIDATION_FAILED":
      return "Check the highlighted fields.";
    default:
      if (f.status >= 500) {
        return `Something went wrong on our side. Try again in a moment${f.requestId ? ` (reference ${f.requestId})` : ""}.`;
      }
      return f.message ?? "We couldn't complete that. Try again.";
  }
}

/** Maps server issue paths (e.g. `company.name`, `email`) to field errors. */
export function issuesToErrors(issues: readonly FieldIssue[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) if (i.path && !out[i.path]) out[i.path] = i.message;
  return out;
}
