import { describe, expect, it } from "vitest";
import { DEV_ONLY_AUTH_SECRET, parseEnv } from "./env";

const real = "x".repeat(40);
const prod = {
  APP_ENV: "production",
  VERCEL_ENV: "production",
  DATABASE_URL: "postgresql://u:p@h/db",
  AUTH_SECRET: real,
  CRON_SECRET: real,
  BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40),
  APP_BASE_URL: "https://www.example.test",
  EMAIL_PROVIDER_API_KEY: "unit-test-placeholder-email-key",
  EMAIL_FROM: "Tenzen <no-reply@example.test>",
  BLOB_READ_WRITE_TOKEN: "unit-test-placeholder-blob-token",
};

describe("parseEnv", () => {
  it("defaults self-registration to allowlist in production and open elsewhere (D-33)", () => {
    expect(parseEnv(prod).SIGNUP_MODE).toBe("allowlist");
    expect(parseEnv(prod).SIGNUP_ALLOWLIST).toEqual([]);
    expect(parseEnv({ ...prod, APP_ENV: "staging" }).SIGNUP_MODE).toBe("open");
    const e = parseEnv({ ...prod, SIGNUP_MODE: "allowlist", SIGNUP_ALLOWLIST: " A@B.test, @Knit.test ,," });
    expect(e.SIGNUP_ALLOWLIST).toEqual(["a@b.test", "@knit.test"]);
    expect(parseEnv({ ...prod, SIGNUP_MODE: "open" }).SIGNUP_MODE).toBe("open");
    expect(() => parseEnv({ ...prod, SIGNUP_MODE: "invite" })).toThrow(/SIGNUP_MODE/);
  });
  it("requires e-mail delivery and Blob storage in production and refuses the staging sandbox redirect (S-03)", () => {
    for (const name of ["EMAIL_PROVIDER_API_KEY", "EMAIL_FROM", "BLOB_READ_WRITE_TOKEN"]) {
      const rest: Record<string, string> = { ...prod };
      delete rest[name];
      expect(() => parseEnv(rest), name).toThrow(new RegExp(`Missing required environment variables for production: .*${name}`));
    }
    expect(() => parseEnv({ ...prod, CRON_SECRET: "short" })).toThrow(/CRON_SECRET \(min 32 chars\)/);
    expect(() => parseEnv({ ...prod, EMAIL_SANDBOX_REDIRECT: "qa@example.test" })).toThrow(/EMAIL_SANDBOX_REDIRECT must not be set/);
    // Staging keeps working without a provider (outbox) as before.
    const staging: Record<string, string> = { ...prod, APP_ENV: "staging" };
    for (const name of ["EMAIL_PROVIDER_API_KEY", "EMAIL_FROM", "BLOB_READ_WRITE_TOKEN"]) delete staging[name];
    expect(parseEnv(staging).APP_ENV).toBe("staging");
  });
  it("falls back to dev-only secrets in development, but never to a database (ADR-013)", () => {
    const e = parseEnv({ DATABASE_URL: "postgresql://u:p@dev.example.test/db" });
    expect(e.APP_ENV).toBe("development");
    expect(e.DATABASE_URL).toBe("postgresql://u:p@dev.example.test/db");
    expect(e.AUTH_SECRET).toBe(DEV_ONLY_AUTH_SECRET);
    expect(e.ROBOTS_NOINDEX).toBe(true);
  });
  it("requires DATABASE_URL in development and test, with a pull hint in development (ADR-013)", () => {
    expect(() => parseEnv({})).toThrow(/Missing required environment variables for development: DATABASE_URL.*pnpm env:pull/);
    expect(() => parseEnv({ APP_ENV: "test" })).toThrow(/Missing required environment variables for test: DATABASE_URL$/);
  });
  it("treats empty strings as unset", () => {
    expect(() => parseEnv({ DATABASE_URL: "" })).toThrow(/DATABASE_URL/);
  });
  it("requires real values in staging and production", () => {
    expect(() => parseEnv({ APP_ENV: "staging" })).toThrow(
      /DATABASE_URL, AUTH_SECRET, CRON_SECRET/,
    );
    expect(() => parseEnv({ APP_ENV: "production" })).toThrow(/Missing required/);
  });
  it("accepts a complete staging env and keeps noindex on", () => {
    const e = parseEnv({ ...prod, APP_ENV: "staging" });
    expect(e.ROBOTS_NOINDEX).toBe(true);
    expect(e.DATABASE_URL_UNPOOLED).toBe("postgresql://u:p@h/db");
  });
  it("rejects dev-only secrets and short secrets in staging", () => {
    const base = { ...prod, APP_ENV: "staging" };
    expect(() => parseEnv({ ...base, AUTH_SECRET: DEV_ONLY_AUTH_SECRET })).toThrow(/Dev-only/);
    expect(() => parseEnv({ ...base, AUTH_SECRET: "short" })).toThrow(/min 32/);
  });
  it("MARKETING_MODE=live throws unless production", () => {
    expect(() => parseEnv({ MARKETING_MODE: "live" })).toThrow(/only allowed/);
    expect(() => parseEnv({ ...prod, APP_ENV: "staging", MARKETING_MODE: "live" })).toThrow(
      /only allowed/,
    );
    expect(parseEnv({ ...prod, MARKETING_MODE: "live" }).MARKETING_MODE).toBe("live");
    expect(parseEnv(prod).ROBOTS_NOINDEX).toBe(false);
  });
  it("LEGAL_TEXT_APPROVED defaults to false in every environment, production included (SEO-17)", () => {
    const dev = { DATABASE_URL: "postgresql://u:p@dev.example.test/db" };
    expect(parseEnv(dev).LEGAL_TEXT_APPROVED).toBe(false);
    expect(parseEnv({ ...prod, APP_ENV: "staging" }).LEGAL_TEXT_APPROVED).toBe(false);
    expect(parseEnv(prod).LEGAL_TEXT_APPROVED).toBe(false);
    expect(parseEnv({ ...prod, LEGAL_TEXT_APPROVED: "" }).LEGAL_TEXT_APPROVED).toBe(false);
    expect(parseEnv({ ...prod, LEGAL_TEXT_APPROVED: "false" }).LEGAL_TEXT_APPROVED).toBe(false);
    expect(parseEnv({ ...prod, LEGAL_TEXT_APPROVED: "true" }).LEGAL_TEXT_APPROVED).toBe(true);
    expect(parseEnv({ ...dev, LEGAL_TEXT_APPROVED: "true" }).LEGAL_TEXT_APPROVED).toBe(true);
    expect(() => parseEnv({ ...dev, LEGAL_TEXT_APPROVED: "yes" })).toThrow(/LEGAL_TEXT_APPROVED/);
  });
  it("rejects invalid values by name without echoing them", () => {
    expect(() => parseEnv({ APP_ENV: "prod" })).toThrow(/APP_ENV/);
    expect(() => parseEnv({ MARKETING_MODE: "bogus" })).toThrow(/MARKETING_MODE/);
  });
  it("requires an https APP_BASE_URL in production (SEO-M6-01), not elsewhere; the value is never echoed", () => {
    for (const APP_BASE_URL of [undefined, "", "http://www.example.test", "ftp://www.example.test"]) {
      const err = (() => {
        try {
          parseEnv({ ...prod, APP_BASE_URL });
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      })();
      expect(err, `APP_BASE_URL=${APP_BASE_URL}`).toMatch(/Missing required environment variables for production: APP_BASE_URL \(https\)/);
      if (APP_BASE_URL) expect(err).not.toContain(APP_BASE_URL);
    }
    expect(() => parseEnv({ ...prod, APP_BASE_URL: "not a url" })).toThrow(/APP_BASE_URL/);
    expect(parseEnv(prod).APP_BASE_URL).toBe("https://www.example.test");
    // Staging and local keep it optional (the deployment URL or localhost is used there).
    expect(parseEnv({ ...prod, APP_ENV: "staging", APP_BASE_URL: undefined }).APP_BASE_URL).toBeUndefined();
    expect(parseEnv({ ...prod, APP_ENV: "staging", APP_BASE_URL: "http://localhost:3100" }).APP_BASE_URL).toBe("http://localhost:3100");
    expect(parseEnv({ DATABASE_URL: "postgresql://u:p@dev.example.test/db" }).APP_BASE_URL).toBeUndefined();
  });
  it("requires APP_ENV=production to run on a Vercel production deployment only (M-6)", () => {
    const noVercelEnv = { ...prod, VERCEL_ENV: undefined };
    expect(() => parseEnv(noVercelEnv)).toThrow(/APP_ENV=production/);
    expect(() => parseEnv({ ...prod, VERCEL_ENV: "preview" })).toThrow(/APP_ENV=production/);
    expect(() => parseEnv({ ...prod, VERCEL: "1", VERCEL_ENV: "preview" })).toThrow(/APP_ENV=production/);
    expect(parseEnv({ ...prod, VERCEL: "1" }).APP_ENV).toBe("production");
  });
});

describe("parseEnv on Vercel fails closed (M-6)", () => {
  const staging = { ...prod, APP_ENV: "staging", VERCEL: "1", VERCEL_ENV: "preview" };
  it("refuses a missing APP_ENV instead of falling back to development and the public dev secret", () => {
    expect(() => parseEnv({ VERCEL: "1", VERCEL_ENV: "preview" })).toThrow(/APP_ENV must be set/);
    expect(() => parseEnv({ VERCEL: "1", VERCEL_ENV: "preview", APP_ENV: "" })).toThrow(/APP_ENV must be set/);
    expect(() =>
      parseEnv({ ...staging, APP_ENV: undefined, AUTH_SECRET: DEV_ONLY_AUTH_SECRET }),
    ).toThrow(/APP_ENV must be set/);
  });
  it("refuses development and test on Vercel", () => {
    expect(() => parseEnv({ ...staging, APP_ENV: "development" })).toThrow(/not allowed on Vercel/);
    expect(() => parseEnv({ ...staging, APP_ENV: "test" })).toThrow(/not allowed on Vercel/);
  });
  it("accepts an explicit staging environment on a preview deployment", () => {
    const e = parseEnv(staging);
    expect(e.APP_ENV).toBe("staging");
    expect(e.AUTH_SECRET).toBe(real);
  });
  it("still allows the local development fallback off Vercel", () => {
    expect(parseEnv({ VERCEL: "0", DATABASE_URL: "postgresql://u:p@dev.example.test/db" }).APP_ENV).toBe("development");
  });
});
