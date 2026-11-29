// Better Auth server (ADR-001): email + password, 6-digit email OTP verification (WF-132), password reset,
// TOTP 2FA with backup codes (mandatory for staff, BR-AUTH-01), database rate limiting, Prisma adapter.
// Google sign-in is OFF (no social providers). Values from proposed rules (B-24) apply only while
// FF_AUTH_POLICY is on; the instance is rebuilt when that flag changes.
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { twoFactor } from "better-auth/plugins/two-factor";
import { writeAudit } from "@tenzen/db";
import {
  OTP_LENGTH,
  SESSION_MAX_AGE_SECONDS,
  TRUST_DEVICE_SECONDS,
  authPolicy,
  type AuthPolicy,
} from "@tenzen/shared";
import { getEnv, type Env } from "@/env";
import { primaryBaseUrl, trustedAppOrigins } from "./base-url";
import { now } from "./clock";
import { db } from "./db";
import { passwordResetEmail, sendEmail, verificationOtpEmail } from "./email";
import { isEnabled } from "./flags";

/** Paths on which a new session counts as "2FA passed in this session". */
const TWO_FACTOR_PATHS = new Set([
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/two-factor/verify-otp",
]);

const AUTH_RATE = { window: 60, max: 10 }; // API_REFERENCE rate class `auth`: 10 / min

/** Better Auth's own wrong-credentials error, reused so a refused staff sign-in looks identical (BR-AUTH-06). */
export const INVALID_CREDENTIALS = {
  code: "INVALID_EMAIL_OR_PASSWORD",
  message: "Invalid email or password",
} as const;

/**
 * Staff console sign-in (`portal: "staff"`, BR-AUTH-14): returns the id of an existing account that holds no staff
 * role, i.e. one the staff sign-in must refuse. Unknown emails return null (Better Auth answers those generically).
 */
export async function nonStaffAccountId(email: string): Promise<string | null> {
  const u = await db().user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, _count: { select: { staffRoles: true } } },
  });
  return u && u._count.staffRoles === 0 ? u.id : null;
}

function baseUrlConfig(env: Env) {
  const origins = trustedAppOrigins();
  if (env.APP_ENV === "development" || env.APP_ENV === "test") {
    // Dev/test: accept the request host on localhost (ports 3000 and 3100) with a fixed fallback.
    return {
      allowedHosts: ["localhost:*", "127.0.0.1:*", "localhost", "127.0.0.1"],
      protocol: "http" as const,
      fallback: env.APP_BASE_URL ?? "http://localhost:3000",
    };
  }
  if (env.APP_BASE_URL) return env.APP_BASE_URL;
  // Vercel previews/staging: branch URL and deployment URL are both valid hosts.
  return {
    allowedHosts: origins.map((o) => new URL(o).host),
    protocol: "https" as const,
    fallback: primaryBaseUrl(),
  };
}

export function createAuth(policy: AuthPolicy, env: Env = getEnv()) {
  return betterAuth({
    appName: "Tenzen.shop",
    baseURL: baseUrlConfig(env),
    basePath: "/api/auth",
    secret: env.AUTH_SECRET,
    trustedOrigins: trustedAppOrigins(),
    database: prismaAdapter(db(), { provider: "postgresql" }),
    telemetry: { enabled: false },
    logger: { level: env.APP_ENV === "test" ? "error" : "warn" },

    user: {
      additionalFields: {
        accountType: { type: "string", fieldName: "signupAccountType", required: false, input: true },
        country: { type: "string", fieldName: "signupCountry", required: false, input: true },
        phone: { type: "string", required: false, input: true },
        termsAcceptedAt: { type: "date", required: false, input: false, returned: false },
      },
    },
    session: {
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: 24 * 60 * 60,
      additionalFields: {
        activeWorkspace: { type: "string", required: false, input: false },
        twoFactorVerified: { type: "boolean", required: false, defaultValue: false, input: false },
        lastActiveAt: { type: "date", required: false, input: false },
      },
    },
    account: { accountLinking: { enabled: false } },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: policy.passwordMinLength,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: policy.resetLinkExpiresInSeconds,
      async sendResetPassword({ user, url }) {
        await sendEmail({
          to: user.email,
          ...passwordResetEmail({
            name: user.name,
            url,
            minutes: Math.round(policy.resetLinkExpiresInSeconds / 60),
          }),
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      async afterEmailVerification(user) {
        // User status machine: pending_email -> active (verify_email). Suspended users stay suspended.
        await db().$transaction(async (tx) => {
          const before = await tx.user.findUnique({ where: { id: user.id }, select: { status: true } });
          if (before?.status === "pending_email") {
            await tx.user.update({ where: { id: user.id }, data: { status: "active" } });
          }
          await writeAudit(tx, {
            actor: { id: user.id, role: "self" },
            action: "user.email_verified",
            entityType: "User",
            entityId: user.id,
            before: { emailVerified: false, status: before?.status },
            after: {
              emailVerified: true,
              status: before?.status === "pending_email" ? "active" : before?.status,
            },
          });
        });
      },
    },

    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rateLimit",
      window: 60,
      max: 300,
      customRules: {
        "/sign-in/*": AUTH_RATE,
        "/sign-up/*": AUTH_RATE,
        "/email-otp/*": AUTH_RATE,
        "/request-password-reset": AUTH_RATE,
        "/reset-password": AUTH_RATE,
        "/reset-password/*": AUTH_RATE,
        "/two-factor/*": AUTH_RATE,
        "/get-session": { window: 60, max: 120 },
      },
    },

    hooks: {
      // Runs after Better Auth's rate limiter and before the password check, so a non-staff account signing in on
      // /admin/sign-in or /support/sign-in never gets a session or a two-factor challenge. The answer is the same
      // generic 401 an unknown email gets (BR-AUTH-06); the wrapper writes the staff.sign_in.refused audit row.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const body = (ctx.body ?? {}) as { email?: unknown; password?: unknown; portal?: unknown };
        if (body.portal !== "staff" || typeof body.email !== "string") return;
        if (!(await nonStaffAccountId(body.email))) return;
        // Same work as Better Auth's unknown-user branch, so response timing does not tell the cases apart.
        if (typeof body.password === "string") await ctx.context.password.hash(body.password);
        throw new APIError("UNAUTHORIZED", { ...INVALID_CREDENTIALS });
      }),
    },

    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: ["x-forwarded-for", "x-real-ip"] },
    },

    databaseHooks: {
      user: {
        create: {
          async before(user, ctx) {
            if (ctx?.path === "/sign-up/email") {
              return { data: { ...user, termsAcceptedAt: now() } };
            }
          },
        },
      },
      session: {
        create: {
          async before(session, ctx) {
            const u = await db().user.findUnique({
              where: { id: session.userId },
              select: { status: true, twoFactorEnabled: true, deletedAt: true },
            });
            if (!u || u.deletedAt || u.status === "suspended" || u.status === "deactivated") {
              // BR-AUTH-13: no session for suspended or deactivated users.
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_SUSPENDED",
                message: "This account is suspended. Contact support.",
              });
            }
            const path = ctx?.path ?? "";
            const twoFactorVerified =
              TWO_FACTOR_PATHS.has(path) || (path === "/sign-in/email" && u.twoFactorEnabled);
            return { data: { ...session, twoFactorVerified, lastActiveAt: now() } };
          },
        },
      },
    },

    plugins: [
      emailOTP({
        otpLength: OTP_LENGTH,
        expiresIn: policy.otpExpiresInSeconds,
        overrideDefaultEmailVerification: true,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== "email-verification") return; // only verification codes are used in V1
          await sendEmail({
            to: email,
            ...verificationOtpEmail({ otp, minutes: Math.round(policy.otpExpiresInSeconds / 60) }),
          });
        },
      }),
      twoFactor({
        issuer: "Tenzen.shop",
        trustDeviceMaxAge: TRUST_DEVICE_SECONDS,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const g = globalThis as unknown as { __tenzenAuth?: { key: string; auth: Auth } };

/** The Better Auth instance for the current FF_AUTH_POLICY value. */
export async function getAuth(): Promise<Auth> {
  const ff = await isEnabled("FF_AUTH_POLICY");
  const key = `${ff}`;
  if (g.__tenzenAuth?.key !== key) g.__tenzenAuth = { key, auth: createAuth(authPolicy(ff)) };
  return g.__tenzenAuth.auth;
}

export async function getAuthPolicy(): Promise<AuthPolicy> {
  return authPolicy(await isEnabled("FF_AUTH_POLICY"));
}

/** Tests: rebuild the instance on next use (e.g. after changing env). */
export function resetAuth(): void {
  delete g.__tenzenAuth;
}
