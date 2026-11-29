"use client";
// Browser client for /api/auth/* (Better Auth 1.7.25). Same origin, so no baseURL is needed.
// Responses use Better Auth's { code, message } error shape; Tenzen adds VALIDATION_ERROR (with `issues`),
// ACCOUNT_SUSPENDED, RESEND_COOLDOWN, TWO_FACTOR_REQUIRED, TWO_FACTOR_NOT_ENROLLED, TWO_FACTOR_ATTEMPTS_EXCEEDED
// and SESSION_IDLE_TIMEOUT codes (NOT_FOUND / 405 outside AUTH-01..11), and
// `twoFactorEnrollmentRequired: true` on a staff sign-in that still needs TOTP enrolment (WF-057).
import { createAuthClient } from "better-auth/react";
import { emailOTPClient, twoFactorClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [emailOTPClient(), twoFactorClient()],
});

export const { signIn, signUp, signOut, useSession, getSession, emailOtp, twoFactor } = authClient;
