import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  D10_FLAGS,
  FLAG_KEYS,
  PROPOSED_FLAGS,
  RELEASE_FLAGS,
  defaultFlagValue,
  flagKind,
  isOverridable,
  resolveFlags,
} from "./feature-flags";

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
    // The shipped M3 and M4 release switches are the exceptions (T3-30, T4-36, ADR-007 §8 amendments; pinned below).
    const d10 = new Set<string>([...D10_FLAGS.map((f) => f.key), "FF_RELEASE_M3_QUOTING", "FF_RELEASE_M4_ORDERS"]);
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

  it("registers 93 unique flags, without the retired duplicate names", () => {
    // 45 at M0 kickoff + FF_STAFF_NO_COMPANY (BR-ACC-05, B-29) + FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46)
    // + 8 M1 proposed flags (scope §2, B-49..B-52) + 2 from the M1 review (B-56, B-57)
    // + 11 M2 proposed flags (scope §2, B-60..B-64) + 2 M2 release switches (scope D2)
    // + FF_SEARCH_RANKING_BOOSTS (ADR-006 §6, BR-DISC-20, B-66)
    // + 10 M3 proposed flags (scope §2/§9, B-68..B-75, B-78, B-79) + FF_RELEASE_M5_MONEY_SUPPORT (M3 scope D4)
    // + 9 M4 proposed flags (scope §4/§9, B-84..B-92; T4-08) + 2 from the M4 review fix loop (B-94, B-95; T4-43).
    expect(FLAG_KEYS).toHaveLength(93);
    expect(new Set(FLAG_KEYS).size).toBe(93);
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

  it("the M3 proposed flags are registered and off everywhere (scope §2/§9, B-68..B-75, B-78, B-79)", () => {
    const m3 = [
      "FF_NOTIFY_TRADE_EVENTS",
      "FF_ACCEPT_SHIP_TO",
      "FF_TRADE_HOLD",
      "FF_RFQ_MESSAGES",
      "FF_RFQ_FEED_RULES",
      "FF_SAVED_REPLIES",
      "FF_QUOTATION_REASON_CODES",
      "FF_TRADE_ESCALATION",
      "FF_NOTIFY_INQUIRY_MESSAGES",
      "FF_SUSPENDED_SUPPLIER_QUOTES",
    ] as const;
    expect(FLAG_KEYS).toEqual(expect.arrayContaining([...m3]));
    for (const key of m3) {
      expect(flagKind(key), key).toBe("proposed");
      expect(isOverridable(key), key).toBe(true);
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
    }
  });

  it("the M4 proposed flags are registered and off everywhere (scope §4/§9, B-84..B-92; review fix loop B-94, B-95)", () => {
    const m4 = [
      "FF_INQUIRY_REOPEN_ON_DRAFT_END",
      "FF_BLOCK_SELF_ORDERS",
      "FF_ORDER_EXCEPTION_RULES",
      "FF_ORDER_DOCUMENT_LOCKS",
      "FF_HOLD_PAUSES_TIMERS",
      "FF_DELIVERY_CONDITION_ALERTS",
      "FF_SHIPMENT_REASSIGN",
      "FF_MULTI_SHIPMENT",
      "FF_REMINDER_LIMITS",
      "FF_NOTIFY_ORDER_EVENTS",
      "FF_SUSPENDED_SUPPLIER_ORDERS",
    ] as const;
    expect(FLAG_KEYS).toEqual(expect.arrayContaining([...m4]));
    for (const key of m4) {
      expect(flagKind(key), key).toBe("proposed");
      expect(isOverridable(key), key).toBe(true);
      for (const env of ["development", "test", "staging", "production"] as const) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
      }
    }
  });

  it("registers three release switches, off everywhere until their milestone ships (M2 D2, M3 D4; M3 shipped in T3-30, M4 in T4-36)", () => {
    expect(RELEASE_FLAGS.map((f) => f.key)).toEqual([
      "FF_RELEASE_M3_QUOTING",
      "FF_RELEASE_M4_ORDERS",
      "FF_RELEASE_M5_MONEY_SUPPORT",
    ]);
    // FF_RELEASE_M3_QUOTING flipped to on in T3-30 and FF_RELEASE_M4_ORDERS in T4-36 (ADR-007 §8 amendments): every
    // M3 and M4 screen exists. FF_RELEASE_M5_MONEY_SUPPORT stays off.
    for (const { key } of RELEASE_FLAGS)
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(key !== "FF_RELEASE_M5_MONEY_SUPPORT");
  });

  it("the three switch defaults hold in every environment and DB overrides are ignored (ADR-007 §8 amendment)", () => {
    // Code defaults after T4-36 (ADR-007 §8 M4 amendment): M3 on, M4 on, M5 off. Rows of either value never change them.
    const expected = {
      FF_RELEASE_M3_QUOTING: true,
      FF_RELEASE_M4_ORDERS: true,
      FF_RELEASE_M5_MONEY_SUPPORT: false,
    } as const;
    for (const env of ["development", "test", "staging", "production"] as const) {
      for (const [key, value] of Object.entries(expected) as [keyof typeof expected, boolean][]) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(value);
        for (const enabled of [true, false])
          expect(resolveFlags(env, [{ key, enabled }])[key], `${key} ${env} row=${enabled}`).toBe(value);
      }
    }
    expect(flagKind("FF_RELEASE_M5_MONEY_SUPPORT")).toBe("release");
    expect(isOverridable("FF_RELEASE_M5_MONEY_SUPPORT")).toBe(false);
  });

  it("release switches ignore feature_flags override rows (ADR-007 §8)", () => {
    for (const { key } of RELEASE_FLAGS) {
      expect(flagKind(key)).toBe("release");
      expect(isOverridable(key)).toBe(false);
      for (const env of ["development", "test", "staging", "production"] as const)
        for (const enabled of [true, false])
          expect(resolveFlags(env, [{ key, enabled }])[key], `${key} ${env} row=${enabled}`).toBe(
            key !== "FF_RELEASE_M5_MONEY_SUPPORT",
          );
    }
    // Other kinds stay overridable.
    expect(isOverridable("FF_COLLECTIONS")).toBe(true);
    expect(isOverridable("FF_SUPPLIER_METRICS")).toBe(true);
    expect(resolveFlags("staging", [{ key: "FF_SUPPLIER_METRICS", enabled: true }]).FF_SUPPLIER_METRICS).toBe(true);
  });

  it("FF_SEARCH_RANKING_BOOSTS is a proposed flag, off everywhere (ADR-006 §6, BR-DISC-20, B-66)", () => {
    expect(flagKind("FF_SEARCH_RANKING_BOOSTS")).toBe("proposed");
    for (const env of ["development", "test", "staging", "production"] as const)
      expect(resolveFlags(env, [])["FF_SEARCH_RANKING_BOOSTS"], env).toBe(false);
  });

  it("staging: only the D-10 flags and the shipped M3 and M4 switches are on by default (M2 scope §2; ADR-007 §8 amendments)", () => {
    const on = Object.entries(resolveFlags("staging", []))
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(on).toEqual([...D10_FLAGS.map((f) => f.key), "FF_RELEASE_M3_QUOTING", "FF_RELEASE_M4_ORDERS"].sort());
    expect(on).toEqual(expect.arrayContaining(["FF_COLLECTIONS", "FF_FEATURED_SUPPLIERS_HUB", "FF_SAVED_SEARCHES"]));
  });

  it("staging-cron.yml MUST_BE_OFF lists registered off-by-default keys, including every M4 proposed flag (T4-12)", () => {
    const wf = readFileSync(new URL("../../../.github/workflows/staging-cron.yml", import.meta.url), "utf8");
    const m = /MUST_BE_OFF: >-\n((?: {12}\S.*\n)+)/.exec(wf);
    expect(m).not.toBeNull();
    const keys = m![1]!.trim().split(/\s+/);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(FLAG_KEYS, key).toContain(key);
      expect(resolveFlags("staging", [])[key as (typeof FLAG_KEYS)[number]], key).toBe(false);
    }
    const m4 = PROPOSED_FLAGS.filter((k) =>
      /^FF_(ORDER_EXCEPTION_RULES|ORDER_DOCUMENT_LOCKS|HOLD_PAUSES_TIMERS|DELIVERY_CONDITION_ALERTS|SHIPMENT_REASSIGN|MULTI_SHIPMENT|REMINDER_LIMITS|NOTIFY_ORDER_EVENTS|SUSPENDED_SUPPLIER_ORDERS|INQUIRY_REOPEN_ON_DRAFT_END|BLOCK_SELF_ORDERS)$/.test(k),
    );
    expect(m4).toHaveLength(11);
    expect(keys).toEqual(expect.arrayContaining([...m4, "FF_RELEASE_M5_MONEY_SUPPORT"]));
    expect(wf).toMatch(/PENDING_ROUTES: "orders-auto-cancel orders-auto-confirm"/);
    expect(wf).toMatch(/for route in [^;]*\borders-auto-cancel orders-auto-confirm; do/);
  });
});
