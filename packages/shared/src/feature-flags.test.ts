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

// The removed M3 quoting / M4 orders release switches (T5-00, M5 scope §9 D1), built from parts so the old keys only
// appear in the docs history.
const REMOVED_RELEASES = ["M3_QUOTING", "M4_ORDERS"].map((k) => `FF_RELEASE_${k}`);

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
    // The shipped M5 release switch is the one exception (T5-19, ADR-007 §8 M5 amendment, D1; pinned below). The
    // shipped M3 and M4 switches were removed in T5-00, not left on.
    const d10 = new Set<string>([...D10_FLAGS.map((f) => f.key), "FF_RELEASE_M5_MONEY_SUPPORT"]);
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

  it("registers 100 unique flags, without the retired duplicate names or the removed M3/M4 release switches", () => {
    // 45 at M0 kickoff + FF_STAFF_NO_COMPANY (BR-ACC-05, B-29) + FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46)
    // + 8 M1 proposed flags (scope §2, B-49..B-52) + 2 from the M1 review (B-56, B-57)
    // + 11 M2 proposed flags (scope §2, B-60..B-64) + 2 M2 release switches (scope D2)
    // + FF_SEARCH_RANKING_BOOSTS (ADR-006 §6, BR-DISC-20, B-66)
    // + 10 M3 proposed flags (scope §2/§9, B-68..B-75, B-78, B-79) + FF_RELEASE_M5_MONEY_SUPPORT (M3 scope D4)
    // + 9 M4 proposed flags (scope §4/§9, B-84..B-92; T4-08) + 2 from the M4 review fix loop (B-94, B-95; T4-43)
    // - the 2 M2 release switches for M3 quoting and M4 orders (removed in T5-00, M5 scope §9 D1)
    // + 7 M5 proposed flags (scope §4 "New flags", B-31, B-58, B-96..B-99, B-101; T5-07)
    // + 2 from the M5 review fix loop (B-102, B-103; T5-28).
    expect(FLAG_KEYS).toHaveLength(100);
    expect(new Set(FLAG_KEYS).size).toBe(100);
    for (const retired of ["FF_BULK_IMPORT", "FF_MODERATION_APPEAL", ...REMOVED_RELEASES])
      expect(FLAG_KEYS).not.toContain(retired);
    expect(FLAG_KEYS).toEqual(expect.arrayContaining(["FF_PRODUCT_CSV_IMPORT", "FF_MODERATION_APPEALS"]));
  });

  it("the M5 proposed flags are registered and off everywhere (scope §4, T5-07)", () => {
    for (const key of [
      "FF_ESCALATION_ROUTING",
      "FF_REFUND_OUTCOMES",
      "FF_INVOICE_STATUS",
      "FF_SETTLEMENT_GUARDS",
      "FF_EDITABLE_PLATFORM_SETTINGS",
      "FF_DISPUTE_PARTY_RESUME",
      "FF_BANK_CHANGE_ALERTS",
      "FF_FX_RATE_SANITY_BAND",
      "FF_SETTLEMENT_AGGREGATE_THRESHOLD",
    ] as const) {
      expect(flagKind(key), key).toBe("proposed");
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
    }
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

  it("registers one release switch, FF_RELEASE_M5_MONEY_SUPPORT, on everywhere since M5 shipped it (M3 D4; M5 D1, T5-19)", () => {
    // The M3 quoting (shipped T3-30) and M4 orders (shipped T4-36) switches were removed in T5-00 (M5 D1,
    // C5-5): their entry points are unconditional and the keys are no longer registered or resolved.
    // FF_RELEASE_M5_MONEY_SUPPORT flipped to on in T5-19 (ADR-007 §8 M5 amendment): every M5 screen exists.
    expect(RELEASE_FLAGS.map((f) => f.key)).toEqual(["FF_RELEASE_M5_MONEY_SUPPORT"]);
    for (const { key } of RELEASE_FLAGS)
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(true);
  });

  it("the M5 switch default holds in every environment, DB overrides are ignored, removed switches resolve to nothing (ADR-007 §8)", () => {
    for (const env of ["development", "test", "staging", "production"] as const) {
      // Code default after T5-19 (ADR-007 §8 M5 amendment, D1): on. Rows of either value never change it.
      expect(defaultFlagValue("FF_RELEASE_M5_MONEY_SUPPORT", env), env).toBe(true);
      for (const enabled of [true, false]) {
        const flags = resolveFlags(env, [
          { key: "FF_RELEASE_M5_MONEY_SUPPORT", enabled },
          ...REMOVED_RELEASES.map((key) => ({ key, enabled })),
        ]);
        expect(flags.FF_RELEASE_M5_MONEY_SUPPORT, `${env} row=${enabled}`).toBe(true);
        // Leftover rows of the removed switches are unknown keys: ignored, never exposed (CFG-01).
        for (const key of REMOVED_RELEASES) expect(key in flags, `${key} ${env} row=${enabled}`).toBe(false);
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
          // The only switch, FF_RELEASE_M5_MONEY_SUPPORT, ships on (T5-19, D1); an off row cannot turn it off.
          expect(resolveFlags(env, [{ key, enabled }])[key], `${key} ${env} row=${enabled}`).toBe(true);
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

  it("staging: only the D-10 flags and the shipped M5 switch are on by default (M2 scope §2; M5 D1, T5-19)", () => {
    const on = Object.entries(resolveFlags("staging", []))
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(on).toEqual([...D10_FLAGS.map((f) => f.key), "FF_RELEASE_M5_MONEY_SUPPORT"].sort());
    expect(on).toEqual(expect.arrayContaining(["FF_COLLECTIONS", "FF_FEATURED_SUPPLIERS_HUB", "FF_SAVED_SEARCHES"]));
  });

  it("staging-cron.yml MUST_BE_OFF lists registered off-by-default keys, including every M4 proposed flag (T4-12; M5 switch dropped in T5-19)", () => {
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
    expect(keys).toEqual(expect.arrayContaining(m4));
    // The M5 release switch ships on (T5-19, ADR-007 §8 M5 amendment: devops drops it from MUST_BE_OFF with the flip).
    expect(keys).not.toContain("FF_RELEASE_M5_MONEY_SUPPORT");
    // M5 CRON-07/08 stay pending until M5 is on `develop` (T5-31); M4 CRON-04/05 are deployed (M4 merged), so a 404
    // from them now fails the run (T5-28, review R8).
    expect(wf).toMatch(/PENDING_ROUTES: "ticket-sla disputes-auto-close"/);
    expect(wf).toMatch(/for route in [^;]*\borders-auto-cancel orders-auto-confirm \\\n\s+ticket-sla disputes-auto-close; do/);
  });
});
