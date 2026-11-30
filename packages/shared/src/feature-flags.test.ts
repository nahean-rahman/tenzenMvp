import { describe, expect, it } from "vitest";
import { D10_FLAGS, FLAG_KEYS, RELEASE_FLAGS, defaultFlagValue, resolveFlags } from "./feature-flags";

describe("feature flag defaults (BR-GEN-19, D-10)", () => {
  it("D-10 flags are on outside production and off in production", () => {
    for (const { key } of D10_FLAGS) {
      expect(defaultFlagValue(key, "development")).toBe(true);
      expect(defaultFlagValue(key, "test")).toBe(true);
      expect(defaultFlagValue(key, "staging")).toBe(true);
      expect(defaultFlagValue(key, "production")).toBe(false);
    }
  });

  it("every other proposed flag is off by default everywhere", () => {
    const d10 = new Set<string>(D10_FLAGS.map((f) => f.key));
    for (const key of FLAG_KEYS.filter((k) => !d10.has(k)))
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
  });

  it("override rows win and unknown rows are ignored", () => {
    const flags = resolveFlags("staging", [
      { key: "FF_COLLECTIONS", enabled: false },
      { key: "FF_AUTH_POLICY", enabled: true },
      { key: "FF_UNKNOWN", enabled: true },
    ]);
    expect(flags.FF_COLLECTIONS).toBe(false);
    expect(flags.FF_AUTH_POLICY).toBe(true);
    expect(flags.FF_KB_EDITOR).toBe(true);
    expect("FF_UNKNOWN" in flags).toBe(false);
    expect(resolveFlags("production", []).FF_KB_EDITOR).toBe(false);
  });

  it("registers 70 unique flags, without the retired duplicate names", () => {
    // 45 at M0 kickoff + FF_STAFF_NO_COMPANY (BR-ACC-05, B-29) + FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46)
    // + 8 M1 proposed flags (scope §2, B-49..B-52) + 2 from the M1 review (B-56, B-57)
    // + 11 M2 proposed flags (scope §2, B-60..B-64) + 2 M2 release switches (scope D2).
    expect(FLAG_KEYS).toHaveLength(70);
    expect(new Set(FLAG_KEYS).size).toBe(70);
    for (const retired of ["FF_BULK_IMPORT", "FF_MODERATION_APPEAL"]) expect(FLAG_KEYS).not.toContain(retired);
    expect(FLAG_KEYS).toEqual(expect.arrayContaining(["FF_PRODUCT_CSV_IMPORT", "FF_MODERATION_APPEALS"]));
  });

  it("the account-model flags are proposed and off everywhere (BR-ACC-05, BR-ACC-13)", () => {
    for (const key of ["FF_STAFF_NO_COMPANY", "FF_SUPPORT_NO_ADMIN_CONSOLE"] as const)
      for (const env of ["development", "test", "staging", "production"] as const) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
      }
  });

  it("the M1 proposed flags are registered and off everywhere (scope §2, B-49..B-52)", () => {
    const m1 = [
      "FF_VERIFICATION_SUBMIT_CHECK",
      "FF_VERIFICATION_NEW_CASE",
      "FF_VERIFICATION_PARTIAL_APPROVE",
      "FF_PRODUCT_REVISION_REPLACE",
      "FF_FLAG_RULE_EXTRAS",
      "FF_MODERATION_PRIORITY",
      "FF_CATEGORY_DELETE",
      "FF_CATEGORY_HIDDEN_RULES",
      "FF_VERIFICATION_REREVIEW_RESTORE",
      "FF_VERIFICATION_DOCUMENT_RENEWAL",
    ] as const;
    expect(FLAG_KEYS).toEqual(expect.arrayContaining([...m1]));
    for (const key of m1)
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
  });

  it("the M2 proposed flags are registered and off everywhere (scope §2, B-60..B-64)", () => {
    const m2 = [
      "FF_DISCOVERY_PERSONALIZATION",
      "FF_HOME_TESTIMONIALS",
      "FF_PRODUCT_ORDER_COUNT",
      "FF_PRODUCT_FAQ",
      "FF_UNVERIFIED_PRODUCT_PAGE",
      "FF_UNVERIFIED_PROFILE_MEDIA",
      "FF_PUBLIC_CERTIFICATE_DOWNLOAD",
      "FF_SUPPLIER_TYPE_BUCKETS",
      "FF_GUEST_RECENTLY_VIEWED",
      "FF_UNIT_PREFERENCE",
      "FF_TICKET_CUSTOMER_REOPEN",
    ] as const;
    expect(FLAG_KEYS).toEqual(expect.arrayContaining([...m2]));
    for (const key of m2)
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
  });

  it("the M2 release switches are off everywhere until their milestone ships (scope D2)", () => {
    expect(RELEASE_FLAGS.map((f) => f.key)).toEqual(["FF_RELEASE_M3_QUOTING", "FF_RELEASE_M4_ORDERS"]);
    for (const { key } of RELEASE_FLAGS)
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
  });
});
