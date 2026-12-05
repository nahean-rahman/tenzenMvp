// T6-22 (WF-123 remote coverage, ADR-012 item 2): the forced-error route `/__test/error` throws locally (APP_ENV test
// or development) and on staging only for a request with a valid X-Test-Support-Secret, through the same
// `testSupportAllowed` guard as /api/test-support/*. Without the secret, with a wrong or short one, on a Vercel
// production deployment and with APP_ENV=production it is a 404 (Next notFound()).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SUPPORT_SECRET_HEADER } from "@tenzen/shared";
import { resetEnvCache } from "@/env";
import { forcedErrorAllowed } from "./forced-error";

const SECRET = "forced-error-secret-for-api-tests-only-0123456789";
let requestHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

const { default: ForcedErrorPage } = await import("@/app/%5F%5Ftest/error/page");

/** "forced" when the page throws the WF-123 error, "404" when it calls notFound(). */
async function render(h: Record<string, string> = {}): Promise<"forced" | "404" | string> {
  requestHeaders = new Headers(h);
  try {
    await ForcedErrorPage();
    return "rendered";
  } catch (e) {
    const err = e as Error & { digest?: string };
    if (err.digest?.endsWith(";404")) return "404";
    if (err.message === "Forced error for the WF-123 error page test") return "forced";
    throw e;
  }
}

const saved: Record<string, string | undefined> = {};
const KEYS = ["APP_ENV", "VERCEL_ENV", "VERCEL", "TEST_SUPPORT_SECRET", "AUTH_SECRET", "CRON_SECRET", "BANK_DETAILS_ENCRYPTION_KEY", "DATABASE_URL"];
function setEnv(values: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}
const STAGING = {
  APP_ENV: "staging",
  VERCEL_ENV: "preview",
  AUTH_SECRET: "a".repeat(40),
  CRON_SECRET: "c".repeat(40),
  BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40),
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://u:p@localhost/db",
  TEST_SUPPORT_SECRET: SECRET,
};

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  setEnv(saved);
});

describe("/__test/error (WF-123 forced error)", () => {
  it("throws locally (APP_ENV test) with or without a secret", async () => {
    setEnv({ APP_ENV: "test", VERCEL_ENV: undefined, TEST_SUPPORT_SECRET: undefined });
    expect(await render()).toBe("forced");
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: "anything" })).toBe("forced");
  });

  it("on staging: 404 without, with a wrong or a short secret; throws only with the valid X-Test-Support-Secret", async () => {
    setEnv(STAGING);
    expect(await render()).toBe("404");
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: "" })).toBe("404");
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: `${SECRET}x` })).toBe("404");
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: SECRET.slice(0, -1) })).toBe("404");
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: SECRET })).toBe("forced");
    // A configured secret under 32 characters disables the route even when the header matches it.
    setEnv({ ...STAGING, TEST_SUPPORT_SECRET: "short-secret-under-32" });
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: "short-secret-under-32" })).toBe("404");
    // Staging without TEST_SUPPORT_SECRET configured: always 404.
    setEnv({ ...STAGING, TEST_SUPPORT_SECRET: undefined });
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: SECRET })).toBe("404");
  });

  it("404 on a Vercel production deployment, even with the right secret", async () => {
    setEnv({ ...STAGING, VERCEL_ENV: "production" });
    expect(await render({ [TEST_SUPPORT_SECRET_HEADER]: SECRET })).toBe("404");
  });

  it("guard: never in production, whatever the environment or headers say", () => {
    const h = new Headers({ [TEST_SUPPORT_SECRET_HEADER]: SECRET });
    expect(forcedErrorAllowed(h, { APP_ENV: "production", TEST_SUPPORT_SECRET: SECRET }, "production")).toBe(false);
    expect(forcedErrorAllowed(h, { APP_ENV: "production", TEST_SUPPORT_SECRET: SECRET }, undefined)).toBe(false);
    expect(forcedErrorAllowed(h, { APP_ENV: "development" }, "production")).toBe(false);
    expect(forcedErrorAllowed(h, { APP_ENV: "staging", TEST_SUPPORT_SECRET: SECRET }, "production")).toBe(false);
    expect(forcedErrorAllowed(h, { APP_ENV: "staging", TEST_SUPPORT_SECRET: SECRET }, "preview")).toBe(true);
    expect(forcedErrorAllowed(new Headers(), { APP_ENV: "staging", TEST_SUPPORT_SECRET: SECRET }, "preview")).toBe(false);
    expect(forcedErrorAllowed(new Headers(), { APP_ENV: "development" }, undefined)).toBe(true);
  });
});
