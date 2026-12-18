// robots.txt (ADR-007 §5, BR-MKT-04): disallow everything with no Sitemap line while isNoindex() is true; in
// production allow the public site, disallow the private workspaces and point at the sitemap index on the site URL.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import robots from "@/app/robots";
import { resetEnvCache } from "@/env";

const saved = { ...process.env };
beforeEach(() => {
  process.env.APP_ENV = "staging";
  process.env.APP_BASE_URL = "https://staging.example.test";
  resetEnvCache();
});
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("robots.txt", () => {
  it("staging disallows all and has no Sitemap line, even with ROBOTS_NOINDEX=false", () => {
    process.env.ROBOTS_NOINDEX = "false";
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  });
  it("production allows the public site, disallows private prefixes and names the sitemap", () => {
    // Inert unit-test placeholders so APP_ENV=production parses (env.ts); not credentials.
    process.env.APP_ENV = "production";
    process.env.VERCEL_ENV = "production";
    process.env.APP_BASE_URL = "https://site.example.test";
    process.env.DATABASE_URL = "postgresql://unit:unit@localhost:1/unit_placeholder";
    process.env.AUTH_SECRET = "unit-test-placeholder-auth-value-000000000000";
    process.env.CRON_SECRET = "unit-test-placeholder-cron-value-000000000000";
    process.env.BANK_DETAILS_ENCRYPTION_KEY = "unit-test-placeholder-bank-value-0000000000";
    process.env.EMAIL_PROVIDER_API_KEY = "unit-test-placeholder-email-key";
    process.env.EMAIL_FROM = "Tenzen <no-reply@example.test>";
    process.env.BLOB_READ_WRITE_TOKEN = "unit-test-placeholder-blob-token";
    delete process.env.EMAIL_SANDBOX_REDIRECT;
    delete process.env.TEST_SUPPORT_SECRET;
    delete process.env.MARKETING_MODE;
    delete process.env.ROBOTS_NOINDEX;
    resetEnvCache();
    const r = robots();
    expect(r.sitemap).toBe("https://site.example.test/sitemap.xml");
    const rules = r.rules as { userAgent: string; allow: string[]; disallow: string[] };
    // SEO-01: public files (Product JSON-LD and og:image URLs) are crawlable; the longer Allow beats Disallow: /api/.
    expect(rules.allow).toEqual(["/", "/api/v1/files/"]);
    expect(rules.disallow).toEqual(
      expect.arrayContaining(["/buyer/", "/supplier/", "/admin/", "/support/", "/auth/", "/api/"]),
    );
    expect(rules.disallow).not.toContain("/suppliers/");
    expect(rules.disallow.every((d) => !d.includes("%"))).toBe(true);
  });
});
