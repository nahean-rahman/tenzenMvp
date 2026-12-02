import { describe, expect, it } from "vitest";
import {
  caseApproveSchema,
  categoryUpdateSchema,
  documentDecisionSchema,
  escalateSchema,
  fixtureEmailSchema,
  flagRuleActionsFor,
  isHoldUnavailable,
  FLAG_RULE_HOLD_UNAVAILABLE_TARGETS,
  flagRuleCreateSchema,
  invitationRegisterSchema,
  productInputSchema,
  productUpdateSchema,
  supplierCompanyUpdateSchema,
  supplierInvitationCreateSchema,
  supplierOnboardingStepSchema,
  isTestFixtureEmail,
  testFixtureNamespaceOf,
  testSupportFixtureSchema,
  testSupportResetSchema,
  verificationSubmitSchema,
} from "./m1";

// Contract checks for the M1 request schemas (docs/api/openapi.yaml, ADR-005, CTO decisions of 30 Nov 2026).
describe("M1 request schemas", () => {
  it("ADR-005: edits of SupplierCompany, Product and Category require a version", () => {
    expect(supplierCompanyUpdateSchema.safeParse({ about: "x" }).success).toBe(false);
    expect(supplierCompanyUpdateSchema.safeParse({ version: 3 }).success).toBe(false); // nothing to change
    expect(supplierCompanyUpdateSchema.safeParse({ version: 3, about: "x" }).success).toBe(true);
    expect(productUpdateSchema.safeParse({ name: "Cotton tee" }).success).toBe(false);
    expect(productUpdateSchema.safeParse({ version: 1, name: "Cotton tee" }).success).toBe(true);
    expect(categoryUpdateSchema.safeParse({ version: 0, name: "Apparel" }).success).toBe(false);
    expect(categoryUpdateSchema.safeParse({ version: 2, name: "Apparel" }).success).toBe(true);
    expect(
      supplierOnboardingStepSchema.safeParse({ step: "factory_team", data: { factory: {} } })
        .success,
    ).toBe(false);
    expect(
      supplierOnboardingStepSchema.safeParse({
        step: "factory_team",
        version: 1,
        data: { factory: {} },
      }).success,
    ).toBe(true);
  });

  it("product create needs name and category, and rejects a version or unknown field", () => {
    const base = { name: "Cotton tee", categoryId: "0192f8a4-1c2d-7e3f-8a9b-0c1d2e3f4a5b" };
    expect(productInputSchema.safeParse(base).success).toBe(true);
    expect(productInputSchema.safeParse({ name: "Cotton tee" }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...base, version: 1 }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...base, sku: "X" }).success).toBe(false);
  });

  it("team invitations cannot invite an owner; staff invitee sign-up needs accepted terms", () => {
    expect(
      supplierInvitationCreateSchema.safeParse({ email: "a@example.test", role: "owner" }).success,
    ).toBe(false);
    expect(
      supplierInvitationCreateSchema.safeParse({ email: "a@example.test", role: "sales" }).success,
    ).toBe(true);
    const reg = { token: "t".repeat(32), name: "Rahim", password: "correct-horse-1" };
    expect(invitationRegisterSchema.safeParse(reg).success).toBe(false);
    expect(invitationRegisterSchema.safeParse({ ...reg, acceptTerms: true }).success).toBe(true);
  });

  it("verification: only requestable levels; escalation needs reason and assignee; reject needs a reason code", () => {
    expect(verificationSubmitSchema.safeParse({ levelRequested: "unverified" }).success).toBe(
      false,
    );
    expect(caseApproveSchema.safeParse({ level: "verified" }).success).toBe(true);
    expect(escalateSchema.safeParse({ reason: "Needs compliance lead" }).success).toBe(false);
    expect(documentDecisionSchema.safeParse({ decision: "reject" }).success).toBe(false);
    expect(
      documentDecisionSchema.safeParse({ decision: "reject", reasonCode: "illegible" }).success,
    ).toBe(true);
    expect(documentDecisionSchema.safeParse({ decision: "request_info" }).success).toBe(false);
  });

  it("flag rules default to the flag action", () => {
    const r = flagRuleCreateSchema.parse({
      name: "Off-platform contact",
      target: "product",
      matchType: "keyword_any",
      config: { keywords: ["whatsapp"] },
      severity: "high",
    });
    expect(r.action).toBe("flag");
  });

  it("test support only accepts example.test addresses and needs staff roles for the staff fixture", () => {
    expect(fixtureEmailSchema.safeParse("owner.run1@example.test").success).toBe(true);
    expect(fixtureEmailSchema.safeParse("someone@gmail.com").success).toBe(false);
    // Security M-4: namespaces are reserved as `ns-…` so fixtures never overlap seed accounts.
    const f = { fixture: "staff", namespace: "ns-run-123", password: "fixture-pass-1" };
    expect(testSupportFixtureSchema.safeParse(f).success).toBe(false);
    expect(testSupportFixtureSchema.safeParse({ ...f, staffRoles: ["verification"] }).success).toBe(
      true,
    );
    for (const namespace of ["run-123", "admin", "ns-", "NS-abc"])
      expect(testSupportResetSchema.safeParse({ namespace }).success, namespace).toBe(false);
    expect(isTestFixtureEmail("staff-super-admin.ns-run-123@example.test")).toBe(true);
    expect(testFixtureNamespaceOf("owner.ns-run-123@example.test")).toBe("ns-run-123");
    for (const seed of ["kamal.hossain@example.test", "admin@example.test", "owner.run1@example.test", "a.ns-x@tenzen.shop"])
      expect(isTestFixtureEmail(seed), seed).toBe(false);
  });

  it("M2 fixtures: productCount only on supplier_catalog (1..6), categorySlug only on product fixtures", () => {
    const base = { namespace: "ns-run-123", password: "fixture-pass-1" };
    const ok = (v: Record<string, unknown>) => testSupportFixtureSchema.safeParse({ ...base, ...v }).success;
    expect(ok({ fixture: "supplier_catalog" })).toBe(true);
    expect(ok({ fixture: "supplier_catalog", productCount: 6, categorySlug: "home-textiles" })).toBe(true);
    expect(ok({ fixture: "supplier_suspended", categorySlug: "home-textiles" })).toBe(true);
    expect(ok({ fixture: "supplier_unverified_active" })).toBe(true);
    expect(ok({ fixture: "buyer_team" })).toBe(true);
    expect(ok({ fixture: "supplier_catalog", productCount: 0 })).toBe(false);
    expect(ok({ fixture: "supplier_catalog", productCount: 7 })).toBe(false);
    expect(ok({ fixture: "supplier_catalog", productCount: 1.5 })).toBe(false);
    expect(ok({ fixture: "supplier_suspended", productCount: 2 })).toBe(false);
    expect(ok({ fixture: "buyer_team", categorySlug: "home-textiles" })).toBe(false);
    expect(ok({ fixture: "supplier_verified", categorySlug: "home-textiles" })).toBe(false);
    expect(ok({ fixture: "supplier_catalog", categorySlug: "Home Textiles" })).toBe(false);
  });
});

describe("flagRuleActionsFor (reviewer R-4)", () => {
  it("offers hold for products and suppliers but not for inquiries; warn only with extras", () => {
    expect(flagRuleActionsFor("product", { extras: false })).toEqual(["flag", "hold"]);
    expect(flagRuleActionsFor("supplier", { extras: true })).toEqual(["flag", "hold", "warn"]);
    expect(flagRuleActionsFor("inquiry", { extras: false })).toEqual(["flag"]);
    expect(flagRuleActionsFor("inquiry", { extras: true })).toEqual(["flag", "warn"]);
  });
  it("CTO D3: hold is refused for inquiry, rfq and message while FF_TRADE_HOLD is off; buyer keeps hold", () => {
    for (const t of ["inquiry", "rfq", "message"] as const) {
      expect(flagRuleActionsFor(t, { extras: false })).toEqual(["flag"]);
      expect(flagRuleActionsFor(t, { extras: false, tradeHold: false })).toEqual(["flag"]);
      expect(flagRuleActionsFor(t, { extras: false, tradeHold: true })).toEqual(["flag", "hold"]);
    }
    expect(flagRuleActionsFor("buyer", { extras: false })).toEqual(["flag", "hold"]);
  });
  it("quotation hold stays refused even with FF_TRADE_HOLD on (B-70 does not cover it)", () => {
    expect(isHoldUnavailable("quotation")).toBe(true);
    expect(isHoldUnavailable("quotation", { tradeHold: true })).toBe(true);
    expect(isHoldUnavailable("product", { tradeHold: false })).toBe(false);
    expect([...FLAG_RULE_HOLD_UNAVAILABLE_TARGETS]).toEqual(["inquiry", "rfq", "quotation", "message"]);
  });
});
