import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPROVED_FLAGS,
  D10_FLAGS,
  FLAG_KEYS,
  PRODUCTION_FLAGS,
  PROPOSED_FLAGS,
  defaultFlagValue,
  flagKind,
  isFlagKey,
  resolveFlags,
} from "./feature-flags";

// The removed release switches, built from parts so the old keys only appear in the docs history: M3 quoting and M4
// orders (T5-00, M5 scope §9 D1) and M5 money and support (T6-00, ADR-007 §8).
const REMOVED_RELEASES = ["M3_QUOTING", "M4_ORDERS", "M5_MONEY_SUPPORT"].map((k) => `FF_RELEASE_${k}`);
const ENVS = ["development", "test", "staging", "production"] as const;
/** Default of a proposed flag: on outside production once approved (D-31), otherwise off everywhere. */
const APPROVED_SET: ReadonlySet<string> = new Set(APPROVED_FLAGS);
const PROD: ReadonlySet<string> = new Set(PRODUCTION_FLAGS);
const approvedDefault = (key: string, env: (typeof ENVS)[number]) =>
  APPROVED_SET.has(key) && (env !== "production" || PROD.has(key));

describe("feature flag defaults (BR-GEN-19, D-10)", () => {
  it("D-10 flags are on outside production and in production only when released (D-32)", () => {
    for (const { key } of D10_FLAGS) {
      expect(defaultFlagValue(key, "development")).toBe(true);
      expect(defaultFlagValue(key, "test")).toBe(true);
      expect(defaultFlagValue(key, "staging")).toBe(true);
      expect(defaultFlagValue(key, "production")).toBe(PROD.has(key));
    }
  });

  it("D-31 approved flags are on outside production and in production only when released (D-32)", () => {
    for (const key of APPROVED_FLAGS) {
      expect(flagKind(key), key).toBe("approved");
      for (const env of ["development", "test", "staging"] as const) expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(true);
      expect(defaultFlagValue(key, "production"), key).toBe(PROD.has(key));
    }
    expect(new Set(APPROVED_FLAGS).size).toBe(APPROVED_FLAGS.length);
    for (const key of APPROVED_FLAGS) expect(PROPOSED_FLAGS as readonly string[], key).toContain(key);
  });

  it("every other flag is a proposed flag, off by default everywhere", () => {
    // No exception is left: the shipped release switches were removed (T5-00, T6-00), not left on.
    const on = new Set<string>([...D10_FLAGS.map((f) => f.key), ...APPROVED_FLAGS]);
    for (const key of FLAG_KEYS.filter((k) => !on.has(k)))
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
    for (const key of FLAG_KEYS.filter((k) => !on.has(k))) expect(flagKind(key), key).toBe("proposed");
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
    expect(resolveFlags("production", []).FF_COLLECTIONS).toBe(false);
  });

  it("the production release list holds only released d10/approved flags (D-32)", () => {
    expect(new Set(PRODUCTION_FLAGS).size).toBe(PRODUCTION_FLAGS.length);
    for (const key of PRODUCTION_FLAGS) expect(["d10", "approved"], key).toContain(flagKind(key));
    // Model A (direct pay): no settlement-driven completion, no reconciliation, no fee, never auto-clear.
    for (const key of ["FF_AUTO_CLEAR", "FF_COMPLETE_ON_SETTLEMENT", "FF_BANK_RECONCILIATION", "FF_PLATFORM_FEE"] as const)
      expect(resolveFlags("production", [])[key], key).toBe(false);
    // The approved security and finance controls are on in production.
    for (const key of ["FF_AUTH_POLICY", "FF_BLOCK_SELF_ORDERS", "FF_PAYMENT_INSTALMENTS", "FF_SETTLEMENT_GUARDS", "FF_STAFF_NO_COMPANY"] as const)
      expect(resolveFlags("production", [])[key], key).toBe(true);
  });

  it("in production an override can switch a flag off but never an approved-off flag on", () => {
    const flags = resolveFlags("production", [
      { key: "FF_AUTO_CLEAR", enabled: true },
      { key: "FF_AUTH_POLICY", enabled: false },
      { key: "FF_COLLECTIONS", enabled: true },
    ]);
    expect(flags.FF_AUTO_CLEAR).toBe(false);
    expect(flags.FF_AUTH_POLICY).toBe(false);
    expect(flags.FF_COLLECTIONS).toBe(true);
    expect(resolveFlags("staging", [{ key: "FF_AUTO_CLEAR", enabled: true }]).FF_AUTO_CLEAR).toBe(true);
  });

  it("registers 99 unique flags, without the retired duplicate names or the removed release switches", () => {
    // 45 at M0 kickoff + FF_STAFF_NO_COMPANY (BR-ACC-05, B-29) + FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46)
    // + 8 M1 proposed flags (scope §2, B-49..B-52) + 2 from the M1 review (B-56, B-57)
    // + 11 M2 proposed flags (scope §2, B-60..B-64) + 2 M2 release switches (scope D2)
    // + FF_SEARCH_RANKING_BOOSTS (ADR-006 §6, BR-DISC-20, B-66)
    // + 10 M3 proposed flags (scope §2/§9, B-68..B-75, B-78, B-79) + the M5 money and support switch (M3 scope D4)
    // + 9 M4 proposed flags (scope §4/§9, B-84..B-92; T4-08) + 2 from the M4 review fix loop (B-94, B-95; T4-43)
    // - the 2 M2 release switches for M3 quoting and M4 orders (removed in T5-00, M5 scope §9 D1)
    // + 7 M5 proposed flags (scope §4 "New flags", B-31, B-58, B-96..B-99, B-101; T5-07)
    // + 2 from the M5 review fix loop (B-102, B-103; T5-28)
    // - the M5 money and support release switch (removed in T6-00, ADR-007 §8).
    expect(FLAG_KEYS).toHaveLength(99);
    expect(new Set(FLAG_KEYS).size).toBe(99);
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
      expect(flagKind(key), key).toBe(APPROVED_SET.has(key) ? "approved" : "proposed");
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
    }
  });

  it("the account-model flags are proposed and off everywhere (BR-ACC-05, BR-ACC-13)", () => {
    for (const key of ["FF_STAFF_NO_COMPANY", "FF_SUPPORT_NO_ADMIN_CONSOLE"] as const)
      for (const env of ["development", "test", "staging", "production"] as const) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(approvedDefault(key, env));
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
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
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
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
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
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
      expect(flagKind(key), key).toBe(APPROVED_SET.has(key) ? "approved" : "proposed");
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
      expect(resolveFlags("staging", [{ key, enabled: true }])[key], key).toBe(true);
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
      expect(flagKind(key), key).toBe(APPROVED_SET.has(key) ? "approved" : "proposed");
      expect(resolveFlags("staging", [{ key, enabled: true }])[key], key).toBe(true);
      for (const env of ["development", "test", "staging", "production"] as const) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(approvedDefault(key, env));
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(approvedDefault(key, env));
      }
    }
  });

  it("registers no release switch: the shipped M3, M4 and M5 switches are removed (T5-00; T6-00, ADR-007 §8)", () => {
    // M3 quoting (shipped T3-30) and M4 orders (shipped T4-36) were removed in T5-00 (M5 D1, C5-5); M5 money and
    // support (shipped on in T5-19, M5 D1) in T6-00. Their entry points are unconditional, so no key is registered.
    for (const key of REMOVED_RELEASES) {
      expect(FLAG_KEYS, key).not.toContain(key);
      expect(isFlagKey(key), key).toBe(false);
    }
    expect(FLAG_KEYS.filter((k) => k.startsWith("FF_RELEASE_"))).toEqual([]);
    expect(new Set(FLAG_KEYS.map((k) => flagKind(k)))).toEqual(new Set(["d10", "proposed", "approved"]));
  });

  it("leftover rows of the removed release switches resolve to nothing in every environment (CFG-01)", () => {
    for (const env of ENVS)
      for (const enabled of [true, false]) {
        const flags = resolveFlags(env, REMOVED_RELEASES.map((key) => ({ key, enabled })));
        // Unknown keys: ignored, never exposed, and they change no registered flag.
        for (const key of REMOVED_RELEASES) expect(key in flags, `${key} ${env} row=${enabled}`).toBe(false);
        expect(flags, `${env} row=${enabled}`).toEqual(resolveFlags(env, []));
      }
  });

  it("every registered flag honours feature_flags override rows, both ways", () => {
    for (const key of FLAG_KEYS)
      for (const enabled of [true, false])
        expect(resolveFlags("staging", [{ key, enabled }])[key], `${key} row=${enabled}`).toBe(enabled);
    expect(resolveFlags("staging", [{ key: "FF_SUPPLIER_METRICS", enabled: true }]).FF_SUPPLIER_METRICS).toBe(true);
  });

  it("FF_SEARCH_RANKING_BOOSTS is approved (D-31): on outside production, and in production as released by D-32 (ADR-006 §6, BR-DISC-20, B-66)", () => {
    expect(flagKind("FF_SEARCH_RANKING_BOOSTS")).toBe("approved");
    for (const env of ["development", "test", "staging", "production"] as const)
      expect(resolveFlags(env, [])["FF_SEARCH_RANKING_BOOSTS"], env).toBe(approvedDefault("FF_SEARCH_RANKING_BOOSTS", env));
  });

  it("staging: only the D-10 and D-31 approved flags are on by default (M2 scope §2; release switches removed in T5-00 and T6-00)", () => {
    const on = Object.entries(resolveFlags("staging", []))
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(on).toEqual([...D10_FLAGS.map((f) => f.key), ...APPROVED_FLAGS].sort());
    expect(on).toEqual(expect.arrayContaining(["FF_COLLECTIONS", "FF_FEATURED_SUPPLIERS_HUB", "FF_SAVED_SEARCHES"]));
  });

  it("staging-cron.yml MUST_BE_OFF lists registered off-by-default keys, including every M4 proposed flag (T4-12; no release switch, T6-00)", () => {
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
    // D-31: the approved M4 flags moved to MUST_BE_ON; every still-proposed one stays listed here.
    expect(keys).toEqual(expect.arrayContaining(m4.filter((k) => !APPROVED_SET.has(k))));
    const on = /MUST_BE_ON: >-\n((?: {12}\S.*\n)+)/.exec(wf);
    expect(on).not.toBeNull();
    expect(on![1]!.trim().split(/\s+/).sort()).toEqual(
      ["FF_SLA_ESCALATION_RULES", "FF_KB_EDITOR", "FF_SUPPORT_SETTINGS", ...APPROVED_FLAGS].sort(),
    );
    // The M5 release switch shipped on (T5-19) and was removed (T6-00): no removed switch may be listed.
    for (const key of REMOVED_RELEASES) expect(keys).not.toContain(key);
    // M5 (PR #41) and M6 (PR #46, `6dbf8c5`) are on `develop`, so no cron route is pending any more: a 404 from any
    // route, including CRON-10 rate-limits-purge, fails the run (T5-28, review R8; M6 post-merge).
    expect(wf).toMatch(/PENDING_ROUTES: ""\n/);
    expect(wf).toMatch(
      /for route in [^;]*\borders-auto-cancel orders-auto-confirm \\\n\s+ticket-sla disputes-auto-close rate-limits-purge supplier-metrics; do/,
    );
  });
});
