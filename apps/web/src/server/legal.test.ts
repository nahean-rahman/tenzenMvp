// SEO-17 / D-19: the LEGAL_TEXT_APPROVED switch. While it is false (the default, production included) the /legal/*
// pages are `noindex, follow` with "(Draft)" in the title; once true they are indexable in production. Outside
// production every page stays `noindex, nofollow` whatever the switch says (BR-MKT-04). The supplier consent policy
// version is set in one place, and the fictional seed's copy must match it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/env";
import { CONSENT_POLICY_VERSION } from "../../../../packages/db/seed/data/supply";
import { SUPPLIER_TERMS_POLICY_VERSION, legalMetadata, legalTextApproved } from "./legal";

const saved = { ...process.env };
const META = { title: "Terms of Service", description: "T.", canonicalPath: "/legal/terms" };

function asProduction() {
  process.env.APP_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.APP_BASE_URL = "https://www.example.test";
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
}

beforeEach(() => {
  process.env.APP_ENV = "test";
  process.env.APP_BASE_URL = "https://staging.example.test";
  delete process.env.LEGAL_TEXT_APPROVED;
  resetEnvCache();
});
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("legalTextApproved", () => {
  it("is false unless LEGAL_TEXT_APPROVED=true, in production too", () => {
    expect(legalTextApproved()).toBe(false);
    asProduction();
    expect(legalTextApproved()).toBe(false);
    process.env.LEGAL_TEXT_APPROVED = "true";
    resetEnvCache();
    expect(legalTextApproved()).toBe(true);
  });
});

describe("legalMetadata", () => {
  it("production, not approved: noindex, follow and a (Draft) title", () => {
    asProduction();
    const m = legalMetadata(META);
    expect(m.robots).toEqual({ index: false, follow: true });
    expect(m.title).toBe("Terms of Service (Draft) | Tenzen.shop");
    expect(m.alternates?.canonical).toBe("https://www.example.test/legal/terms");
  });
  it("production, approved: indexable and no (Draft) suffix", () => {
    asProduction();
    process.env.LEGAL_TEXT_APPROVED = "true";
    resetEnvCache();
    const m = legalMetadata(META);
    expect(m.robots).toBeUndefined();
    expect(m.title).toBe("Terms of Service | Tenzen.shop");
    // The explicit argument wins over the environment.
    expect(legalMetadata(META, false).robots).toEqual({ index: false, follow: true });
  });
  it("outside production every legal page stays noindex, nofollow, approved or not", () => {
    process.env.LEGAL_TEXT_APPROVED = "true";
    resetEnvCache();
    expect(legalMetadata(META).robots).toEqual({ index: false, follow: false });
    expect(legalMetadata(META, false).robots).toEqual({ index: false, follow: false });
  });
});

describe("supplier consent policy version", () => {
  it("is one value, mirrored exactly by the fictional seed", () => {
    expect(SUPPLIER_TERMS_POLICY_VERSION).toBe("2026-11-draft");
    expect(CONSENT_POLICY_VERSION).toBe(SUPPLIER_TERMS_POLICY_VERSION);
  });
});
