// Authentication and session policy values (BR-AUTH-01…14, B-24, API_REFERENCE "Authentication").
// Approved values are enforced always; values from proposed rules (B-24) apply only while FF_AUTH_POLICY is on.

/** BR-AUTH-02 (approved): staff sessions end after 30 minutes without activity. */
export const STAFF_IDLE_TIMEOUT_SECONDS = 30 * 60;
/** BR-AUTH-03 (approved): buyer/supplier sessions with remember-me last 7 days. */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
/** BR-AUTH-04 (approved): "Trust this device for 30 days". */
export const TRUST_DEVICE_SECONDS = 30 * 24 * 60 * 60;
/** BR-AUTH-07 (approved): lock after 5 failed sign-in attempts. */
export const MAX_FAILED_SIGN_INS = 5;
/** BR-AUTH-09 (approved): verification code resend cooldown. */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
/** WF-132: 6-digit email verification code. */
export const OTP_LENGTH = 6;

/** Library defaults used while FF_AUTH_POLICY is off (B-24 workaround). */
export const LIBRARY_DEFAULTS = {
  passwordMinLength: 8,
  otpExpiresInSeconds: 5 * 60,
  resetLinkExpiresInSeconds: 60 * 60,
  /** BR-AUTH-07 lock without an approved duration: locked until the password is reset. */
  lockSeconds: null as number | null,
  passwordNotEmail: false,
  strengthMeter: false,
  browserSessionWithoutRememberMe: false,
} as const;

/** B-24 proposed values (FF_AUTH_POLICY on). */
export const PROPOSED_AUTH_POLICY = {
  passwordMinLength: 10,
  otpExpiresInSeconds: 15 * 60,
  resetLinkExpiresInSeconds: 60 * 60,
  lockSeconds: 15 * 60 as number | null,
  /** BR-AUTH-12: the password must not equal the account e-mail (sign-up, reset, change, invitation). */
  passwordNotEmail: true,
  /** BR-AUTH-12: a strength meter under every new-password field (WF-131 / WF-132, WF-029 security). */
  strengthMeter: true,
  /**
   * BR-AUTH-12: without remember-me (an omitted `rememberMe` counts as "no") the session cookie has no Max-Age (it
   * ends with the browser) and the server session lasts at most NON_REMEMBERED_SESSION_SECONDS.
   */
  browserSessionWithoutRememberMe: true,
} as const;

/** BR-AUTH-12: longest life of a session signed in without remember-me (Better Auth's "don't remember" length). */
export const NON_REMEMBERED_SESSION_SECONDS = 24 * 60 * 60;

export type AuthPolicy = {
  passwordMinLength: number;
  otpExpiresInSeconds: number;
  resetLinkExpiresInSeconds: number;
  lockSeconds: number | null;
  passwordNotEmail: boolean;
  strengthMeter: boolean;
  browserSessionWithoutRememberMe: boolean;
};

export function authPolicy(ffAuthPolicy: boolean): AuthPolicy {
  return ffAuthPolicy ? { ...PROPOSED_AUTH_POLICY } : { ...LIBRARY_DEFAULTS };
}

/** BR-AUTH-12: the password is the account e-mail (compared trimmed and case-insensitively). */
export function passwordEqualsEmail(password: string, email: string | null | undefined): boolean {
  if (!email) return false;
  return password.trim().toLowerCase() === email.trim().toLowerCase();
}

export const PASSWORD_EQUALS_EMAIL_MESSAGE = "Choose a password that is different from your email.";

export type PasswordStrengthLevel = 0 | 1 | 2 | 3 | 4;
export const PASSWORD_STRENGTH_LABELS = ["Too short", "Weak", "Fair", "Good", "Strong"] as const;
export type PasswordStrengthLabel = (typeof PASSWORD_STRENGTH_LABELS)[number];

/**
 * BR-AUTH-12 strength meter (advice only; the enforced rules are the minimum length and "not the e-mail"):
 * 0 = shorter than the minimum or equal to the e-mail, then one point each for length ≥ min + 4, mixed case, a digit
 * and a symbol, capped at 4, and at most 1 when the password is one repeated character or contains the e-mail's
 * local part.
 */
export function passwordStrength(
  password: string,
  opts: { minLength: number; email?: string | null },
): { level: PasswordStrengthLevel; label: PasswordStrengthLabel } {
  const at = (level: PasswordStrengthLevel) => ({ level, label: PASSWORD_STRENGTH_LABELS[level] });
  if (password.length < opts.minLength || passwordEqualsEmail(password, opts.email)) return at(0);
  let points = 1;
  if (password.length >= opts.minLength + 4) points++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points++;
  if (/[0-9]/.test(password)) points++;
  if (/[^A-Za-z0-9]/.test(password)) points++;
  const local = opts.email?.trim().toLowerCase().split("@")[0] ?? "";
  const weakPattern = /^(.)\1*$/.test(password) || (local.length >= 3 && password.toLowerCase().includes(local));
  if (weakPattern) points = 1;
  return at(Math.min(points, 4) as PasswordStrengthLevel);
}

/** Machine reasons used in 401/403 `details.reason` (OpenAPI Error.details.reason). */
export const AUTH_REASONS = {
  sessionIdleTimeout: "session_idle_timeout",
  twoFactorRequired: "two_factor_required",
  emailNotVerified: "email_not_verified",
  impersonationReadOnly: "impersonation_read_only",
} as const;
