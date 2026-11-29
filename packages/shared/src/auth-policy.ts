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
} as const;

/** B-24 proposed values (FF_AUTH_POLICY on). */
export const PROPOSED_AUTH_POLICY = {
  passwordMinLength: 10,
  otpExpiresInSeconds: 15 * 60,
  resetLinkExpiresInSeconds: 60 * 60,
  lockSeconds: 15 * 60 as number | null,
} as const;

export type AuthPolicy = {
  passwordMinLength: number;
  otpExpiresInSeconds: number;
  resetLinkExpiresInSeconds: number;
  lockSeconds: number | null;
};

export function authPolicy(ffAuthPolicy: boolean): AuthPolicy {
  return ffAuthPolicy ? { ...PROPOSED_AUTH_POLICY } : { ...LIBRARY_DEFAULTS };
}

/** Machine reasons used in 401/403 `details.reason` (OpenAPI Error.details.reason). */
export const AUTH_REASONS = {
  sessionIdleTimeout: "session_idle_timeout",
  twoFactorRequired: "two_factor_required",
  emailNotVerified: "email_not_verified",
  impersonationReadOnly: "impersonation_read_only",
} as const;
