import { z } from "zod";

/**
 * Server environment, validated with Zod. Fails fast on invalid or (for staging/production)
 * missing values. Import only from server code. Values are never logged.
 */

// Fixed, NON-SECRET values that exist only so local dev/test works without extra setup.
// They are rejected outside development/test. There is no database fallback (ADR-013, D-30 cloud-first): development
// reads DATABASE_URL from the Vercel Development environment (`pnpm env:pull` -> Neon `tenzen-dev`), and tests get a
// throwaway database from scripts/with-db.mjs.
export const DEV_ONLY_AUTH_SECRET = "dev-only-auth-secret-not-for-staging-or-production-0000";
export const DEV_ONLY_CRON_SECRET = "dev-only-cron-secret-not-for-staging-or-production-0000";
export const DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY = "dev-only-bank-details-key-not-for-staging-or-production-00";

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
const optional = z.string().min(1).optional();

const rawSchema = z.object({
  APP_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  DATABASE_URL: optional,
  DATABASE_URL_UNPOOLED: optional,
  AUTH_SECRET: optional,
  CRON_SECRET: optional,
  BANK_DETAILS_ENCRYPTION_KEY: optional,
  ROBOTS_NOINDEX: bool.optional(),
  // SEO-17 / D-19: true only once the founder has approved the /legal/* texts. Default false in every environment.
  LEGAL_TEXT_APPROVED: bool.optional(),
  MARKETING_MODE: z.enum(["off", "test", "live"]).default("off"),
  // Comma-separated extra https origins trusted for auth and CSRF (e.g. a public custom domain on staging). Appended
  // after APP_BASE_URL and the Vercel URLs, so the canonical base URL is unchanged.
  EXTRA_TRUSTED_ORIGINS: optional,
  // https origin used ONLY for canonical / Open Graph / JSON-LD / sitemap URLs (D-35: new.tenzen.shop in front of the
  // protected staging deployment). Auth callbacks and e-mail links keep APP_BASE_URL / the Vercel URLs.
  PUBLIC_SITE_URL: optional,
  // resend (default) | brevo: which HTTP API EMAIL_PROVIDER_API_KEY belongs to (founder, 20 Dec 2026: Brevo in production).
  EMAIL_PROVIDER: z.enum(["resend", "brevo"]).optional(),
  EMAIL_PROVIDER_API_KEY: optional,
  EMAIL_FROM: optional,
  EMAIL_SANDBOX_REDIRECT: optional,
  BLOB_READ_WRITE_TOKEN: optional,
  SENTRY_DSN: optional,
  NEXT_PUBLIC_POSTHOG_KEY: optional,
  NEXT_PUBLIC_POSTHOG_HOST: optional,
  APP_BASE_URL: z.url().optional(),
  // Controlled soft launch (D-33): who may self-register through AUTH-01. Company invitations (TEAM-09) and staff
  // accounts are unaffected. open | allowlist | closed; unset means `allowlist` in production (fail closed), else `open`.
  SIGNUP_MODE: z.enum(["open", "allowlist", "closed"]).optional(),
  // Comma-separated exact e-mail addresses and/or `@company-domain` entries. Not a secret, but never logged.
  SIGNUP_ALLOWLIST: optional,
  // D-34 payment Model A: buyers pay suppliers directly, so Tenzen never pays suppliers. false refuses STL-02 (create
  // settlement) with 409 `payment_model_a`. Unset means false in production and true elsewhere. Turning it on in
  // production needs a founder decision for Model B (legal advice and a licensed partner first).
  SETTLEMENTS_ENABLED: bool.optional(),
  // T1-01 test-support API (/api/test-support/*): APP_ENV test or staging only, 32+ characters, never in production.
  TEST_SUPPORT_SECRET: optional,
});

export type Env = {
  APP_ENV: "development" | "test" | "staging" | "production";
  DATABASE_URL: string;
  DATABASE_URL_UNPOOLED: string;
  AUTH_SECRET: string;
  CRON_SECRET: string;
  /** D-25 J4: key material for supplier bank details at rest (server/bank-crypto.ts). Never logged. */
  BANK_DETAILS_ENCRYPTION_KEY: string;
  ROBOTS_NOINDEX: boolean;
  /**
   * SEO-17 / D-19: the founder has approved the /legal/* texts. While false (the default, also in production) every
   * legal page carries the DRAFT banner, is `noindex` and is left out of the sitemap (server/legal.ts).
   */
  LEGAL_TEXT_APPROVED: boolean;
  MARKETING_MODE: "off" | "test" | "live";
  EMAIL_PROVIDER: "resend" | "brevo";
  /** Origin from PUBLIC_SITE_URL (https only), used for SEO URLs. */
  PUBLIC_SITE_URL?: string | undefined;
  /** Normalised origins from EXTRA_TRUSTED_ORIGINS (https only). */
  EXTRA_TRUSTED_ORIGINS: readonly string[];
  EMAIL_PROVIDER_API_KEY?: string | undefined;
  EMAIL_FROM?: string | undefined;
  EMAIL_SANDBOX_REDIRECT?: string | undefined;
  BLOB_READ_WRITE_TOKEN?: string | undefined;
  SENTRY_DSN?: string | undefined;
  NEXT_PUBLIC_POSTHOG_KEY?: string | undefined;
  NEXT_PUBLIC_POSTHOG_HOST?: string | undefined;
  APP_BASE_URL?: string | undefined;
  /** D-33 soft-launch gate on self-registration (AUTH-01): see server/signup-gate.ts. */
  SIGNUP_MODE: "open" | "allowlist" | "closed";
  /** Lower-cased exact e-mails and `@domain` entries; empty means nobody in `allowlist` mode. */
  SIGNUP_ALLOWLIST: readonly string[];
  /** D-34: false (production default) refuses STL-02 under payment Model A. */
  SETTLEMENTS_ENABLED: boolean;
  /** T1-01 only (TSUP-01..05). Unset except on test/staging; refused with APP_ENV=production. Never logged. */
  TEST_SUPPORT_SECRET?: string | undefined;
};

/** Treats empty strings (as in an unfilled variable) as unset. */
function clean(source: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ""));
}

export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = rawSchema.safeParse(clean(source));
  if (!parsed.success) {
    // Names only: never echo values.
    const names = parsed.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
    throw new Error(`Invalid environment variables: ${names}`);
  }
  const e = parsed.data;
  const local = e.APP_ENV === "development" || e.APP_ENV === "test";
  const raw = clean(source);

  // Fail closed on Vercel (security review M-6): a deployment must name its environment explicitly. Without this,
  // a missing APP_ENV would fall back to development and the public DEV_ONLY_* secrets.
  if (raw.VERCEL === "1") {
    if (!raw.APP_ENV) throw new Error("APP_ENV must be set explicitly on Vercel deployments");
    if (local) throw new Error(`APP_ENV=${e.APP_ENV} is not allowed on Vercel deployments`);
  }

  if (e.TEST_SUPPORT_SECRET && e.APP_ENV === "production") {
    throw new Error("TEST_SUPPORT_SECRET must not be set when APP_ENV=production");
  }

  if (e.MARKETING_MODE === "live" && e.APP_ENV !== "production") {
    throw new Error("MARKETING_MODE=live is only allowed when APP_ENV=production");
  }

  const missing: string[] = [];
  const need = (name: string, value: string | undefined, devDefault?: string): string => {
    if (value) return value;
    if (local && devDefault !== undefined) return devDefault;
    missing.push(name);
    return "";
  };

  const DATABASE_URL = need("DATABASE_URL", e.DATABASE_URL);
  const AUTH_SECRET = need("AUTH_SECRET", e.AUTH_SECRET, DEV_ONLY_AUTH_SECRET);
  const CRON_SECRET = need("CRON_SECRET", e.CRON_SECRET, DEV_ONLY_CRON_SECRET);
  const BANK_DETAILS_ENCRYPTION_KEY = need(
    "BANK_DETAILS_ENCRYPTION_KEY",
    e.BANK_DETAILS_ENCRYPTION_KEY,
    DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY,
  );

  if (!local) {
    if (
      e.AUTH_SECRET === DEV_ONLY_AUTH_SECRET ||
      e.CRON_SECRET === DEV_ONLY_CRON_SECRET ||
      e.BANK_DETAILS_ENCRYPTION_KEY === DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY
    ) {
      throw new Error("Dev-only secrets must not be used in staging or production");
    }
    if (e.AUTH_SECRET && e.AUTH_SECRET.length < 32) missing.push("AUTH_SECRET (min 32 chars)");
    if (e.BANK_DETAILS_ENCRYPTION_KEY && e.BANK_DETAILS_ENCRYPTION_KEY.length < 32) {
      missing.push("BANK_DETAILS_ENCRYPTION_KEY (min 32 chars)");
    }
    // A dedicated key: re-using the session secret would couple bank data to a secret that rotates for other reasons.
    if (e.BANK_DETAILS_ENCRYPTION_KEY && e.BANK_DETAILS_ENCRYPTION_KEY === e.AUTH_SECRET) {
      throw new Error("BANK_DETAILS_ENCRYPTION_KEY must differ from AUTH_SECRET");
    }
  }
  // SEO-M6-01 (T6-22): production builds canonical, og:url, sitemap and robots URLs from APP_BASE_URL; a missing or
  // non-https value would publish localhost or http URLs to crawlers. The value itself is never echoed.
  if (e.APP_ENV === "production" && !(e.APP_BASE_URL && new URL(e.APP_BASE_URL).protocol === "https:")) {
    missing.push("APP_BASE_URL (https)");
  }
  // Soft launch (security review S-03, infra F1): production must deliver e-mail (sign-up codes, resets, invitations)
  // and store uploads; a missing value fails the deployment instead of failing silently at request time.
  if (e.APP_ENV === "production") {
    if (!e.EMAIL_PROVIDER_API_KEY) missing.push("EMAIL_PROVIDER_API_KEY");
    if (!e.EMAIL_FROM) missing.push("EMAIL_FROM");
    if (!e.BLOB_READ_WRITE_TOKEN) missing.push("BLOB_READ_WRITE_TOKEN");
    if (e.CRON_SECRET && e.CRON_SECRET.length < 32) missing.push("CRON_SECRET (min 32 chars)");
    if (e.EMAIL_SANDBOX_REDIRECT) throw new Error("EMAIL_SANDBOX_REDIRECT must not be set when APP_ENV=production");
  }
  if (missing.length > 0) {
    const hint = e.APP_ENV === "development" ? " (run `pnpm env:pull` to fetch the Vercel Development environment)" : "";
    throw new Error(
      `Missing required environment variables for ${e.APP_ENV}: ${missing.join(", ")}${hint}`,
    );
  }
  // Production configuration only on a Vercel production deployment (which vercel-build.sh refuses to build).
  if (e.APP_ENV === "production" && raw.VERCEL_ENV !== "production") {
    throw new Error("APP_ENV=production is only allowed when VERCEL_ENV=production");
  }

  return {
    ...e,
    DATABASE_URL,
    DATABASE_URL_UNPOOLED: e.DATABASE_URL_UNPOOLED ?? DATABASE_URL,
    AUTH_SECRET,
    CRON_SECRET,
    BANK_DETAILS_ENCRYPTION_KEY,
    ROBOTS_NOINDEX: e.APP_ENV === "production" ? (e.ROBOTS_NOINDEX ?? false) : true, // non-production is always noindex (CLAUDE.md)
    SIGNUP_MODE: e.SIGNUP_MODE ?? (e.APP_ENV === "production" ? "allowlist" : "open"),
    SIGNUP_ALLOWLIST: (e.SIGNUP_ALLOWLIST ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
    LEGAL_TEXT_APPROVED: e.LEGAL_TEXT_APPROVED ?? false,
    EMAIL_PROVIDER: e.EMAIL_PROVIDER ?? "resend",
    PUBLIC_SITE_URL: e.PUBLIC_SITE_URL
      ? (() => {
          const u = new URL(e.PUBLIC_SITE_URL);
          if (u.protocol !== "https:") throw new Error("PUBLIC_SITE_URL must be an https origin");
          return u.origin;
        })()
      : undefined,
    EXTRA_TRUSTED_ORIGINS: (e.EXTRA_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean)
      .map((o) => {
        const u = new URL(o);
        if (u.protocol !== "https:") throw new Error("EXTRA_TRUSTED_ORIGINS entries must be https origins");
        return u.origin;
      }),
    SETTLEMENTS_ENABLED: e.SETTLEMENTS_ENABLED ?? e.APP_ENV !== "production",
  };
}

let cached: Env | undefined;
/** Clears the cached environment (tests only). */
export function resetEnvCache(): void {
  cached = undefined;
}
/** Lazily parsed, cached environment. Called at request time so `next build` needs no secrets. */
export function getEnv(): Env {
  cached ??= parseEnv();
  return cached;
}
