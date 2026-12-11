// T1-01: TEST_SUPPORT_SECRET is read like any other secret and refused outright with APP_ENV=production.
import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const real = "x".repeat(40);
const secret = "t".repeat(40);
const db = { DATABASE_URL: "postgresql://u:p@h/db" }; // ADR-013: no database fallback in test either

describe("TEST_SUPPORT_SECRET", () => {
  it("is optional and passed through for test and staging", () => {
    expect(parseEnv({ ...db, APP_ENV: "test" }).TEST_SUPPORT_SECRET).toBeUndefined();
    expect(parseEnv({ ...db, APP_ENV: "test", TEST_SUPPORT_SECRET: secret }).TEST_SUPPORT_SECRET).toBe(secret);
    const staging = parseEnv({
      APP_ENV: "staging",
      DATABASE_URL: "postgresql://u:p@h/db",
      AUTH_SECRET: real,
      CRON_SECRET: real,
      BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40),
      TEST_SUPPORT_SECRET: secret,
    });
    expect(staging.TEST_SUPPORT_SECRET).toBe(secret);
  });

  it("must not be set in production", () => {
    expect(() => parseEnv({ APP_ENV: "production", VERCEL_ENV: "production", TEST_SUPPORT_SECRET: secret })).toThrow(
      /TEST_SUPPORT_SECRET must not be set/,
    );
  });
});
