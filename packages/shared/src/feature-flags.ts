// Feature flag registry (docs/FEATURE_INVENTORY.md "Flag" column, docs/BLOCKERS.md, seed `feature_flags`).
// Rules (BR-GEN-19, D-10, CLAUDE.md):
// - D-10 proposed-screen flags default ON in development, test and staging, OFF in production unless set.
// - Approved flags (D-31, APPROVED_FLAGS) default ON outside production, like D-10 flags.
// - Every other proposed flag defaults OFF everywhere until the founder approves the rule.
// - The M2 decision D2 release switches were all removed once their milestones shipped (T5-00, T6-00).
// A row in `feature_flags` is an explicit override of the default.

export type FlagKind = "d10" | "proposed" | "approved";

export interface FlagDef {
  key: string;
  kind: FlagKind;
  /** WF-IDs or blocker IDs, for traceability. */
  source: string;
}

/** D-10 screens WF-010, 011, 013, 042, 043, 066, 081, 083, 084 (FEATURE_INVENTORY names). */
export const D10_FLAGS = [
  { key: "FF_COLLECTIONS", kind: "d10", source: "WF-010" },
  { key: "FF_FEATURED_SUPPLIERS_HUB", kind: "d10", source: "WF-011" },
  { key: "FF_SAVED_SEARCHES", kind: "d10", source: "WF-013, WF-113" },
  { key: "FF_PRODUCT_CSV_IMPORT", kind: "d10", source: "WF-042" },
  { key: "FF_MODERATION_APPEALS", kind: "d10", source: "WF-043" },
  { key: "FF_HS_CODE_MAPPING", kind: "d10", source: "WF-066" },
  { key: "FF_SLA_ESCALATION_RULES", kind: "d10", source: "WF-081" },
  { key: "FF_KB_EDITOR", kind: "d10", source: "WF-083" },
  { key: "FF_SUPPORT_SETTINGS", kind: "d10", source: "WF-084" },
] as const satisfies readonly FlagDef[];

/**
 * Proposed (non-D-10) flags: off until the founder approves (docs/BLOCKERS.md).
 * Names follow docs/FEATURE_INVENTORY.md; CSV import and moderation appeals are the D-10 flags
 * FF_PRODUCT_CSV_IMPORT and FF_MODERATION_APPEALS above (the duplicates FF_BULK_IMPORT and FF_MODERATION_APPEAL were
 * removed by migration 20261129040000_feature_flag_names).
 * M1 (scope §2, B-49..B-52) added FF_VERIFICATION_SUBMIT_CHECK, FF_VERIFICATION_NEW_CASE,
 * FF_VERIFICATION_PARTIAL_APPROVE, FF_PRODUCT_REVISION_REPLACE, FF_FLAG_RULE_EXTRAS, FF_MODERATION_PRIORITY,
 * FF_CATEGORY_DELETE and FF_CATEGORY_HIDDEN_RULES (all off). The M1 review added FF_VERIFICATION_REREVIEW_RESTORE
 * (B-56, BR-VER-25) and FF_VERIFICATION_DOCUMENT_RENEWAL (B-57, BR-VER-26), both off.
 * M2 (scope §2, B-60..B-64) added FF_DISCOVERY_PERSONALIZATION, FF_HOME_TESTIMONIALS, FF_PRODUCT_ORDER_COUNT,
 * FF_PRODUCT_FAQ, FF_UNVERIFIED_PRODUCT_PAGE, FF_UNVERIFIED_PROFILE_MEDIA, FF_PUBLIC_CERTIFICATE_DOWNLOAD,
 * FF_SUPPLIER_TYPE_BUCKETS, FF_GUEST_RECENTLY_VIEWED, FF_UNIT_PREFERENCE and FF_TICKET_CUSTOMER_REOPEN (all off).
 * ADR-006 §6 added FF_SEARCH_RANKING_BOOSTS (BR-DISC-20, B-66, off): verification-level and freshness ranking boosts.
 * M3 (scope §2/§9, T3-08) added FF_NOTIFY_TRADE_EVENTS (B-68, BR-NOT-20), FF_ACCEPT_SHIP_TO (B-69, BR-ORD-32),
 * FF_TRADE_HOLD (B-70, BR-ADM-16), FF_RFQ_MESSAGES (B-71, BR-RFQ-18), FF_RFQ_FEED_RULES (B-72, BR-RFQ-19),
 * FF_SAVED_REPLIES (B-73, BR-INQ-17), FF_QUOTATION_REASON_CODES (B-74, BR-QT-12), FF_TRADE_ESCALATION (B-75, BR-ADM-15),
 * FF_NOTIFY_INQUIRY_MESSAGES (B-78, BR-NOT-21) and FF_SUSPENDED_SUPPLIER_QUOTES (B-79, BR-QT-14), all off.
 * M4 (scope §4/§9, T4-08) added FF_ORDER_EXCEPTION_RULES (B-84, BR-ORD-33), FF_ORDER_DOCUMENT_LOCKS (B-85, BR-ORD-34),
 * FF_SHIPMENT_REASSIGN (B-86, BR-SHP-11), FF_MULTI_SHIPMENT (B-87, BR-SHP-12), FF_HOLD_PAUSES_TIMERS (B-88, BR-ORD-35),
 * FF_REMINDER_LIMITS (B-89, BR-NOT-22), FF_SUSPENDED_SUPPLIER_ORDERS (B-90, BR-SUP-07),
 * FF_DELIVERY_CONDITION_ALERTS (B-91, BR-ORD-36) and FF_NOTIFY_ORDER_EVENTS (B-92, BR-NOT-23), all off.
 * The M4 review fix loop (T4-43) added FF_INQUIRY_REOPEN_ON_DRAFT_END (B-94, BR-INQ-18) and FF_BLOCK_SELF_ORDERS (B-95,
 * BR-ORD-38), both off.
 * M5 (scope §4 "New flags", T5-07) added FF_ESCALATION_ROUTING (B-96, BR-DSP-16 / BR-TKT-19), FF_REFUND_OUTCOMES (B-97,
 * BR-PAY-12), FF_INVOICE_STATUS (B-98, BR-FIN-23), FF_SETTLEMENT_GUARDS (B-99, BR-FIN-24),
 * FF_EDITABLE_PLATFORM_SETTINGS (B-101, BR-ADM-18), FF_DISPUTE_PARTY_RESUME (B-31, BR-DSP-14 party reply → Investigating)
 * and FF_BANK_CHANGE_ALERTS (B-58, BR-FIN-22, planned in M1 and registered now), all off. The other M5 proposed flags
 * were registered earlier and stay off: FF_AUTO_CLEAR (B-14), FF_COMPLETE_ON_SETTLEMENT (B-12), FF_BANK_RECONCILIATION
 * (B-18), FF_PLATFORM_FEE (B-17), FF_INVOICE_PDF / FF_PAYMENT_RECEIPTS (B-19), FF_DISPUTE_MEDIATION / FF_DISPUTE_APPEAL
 * (B-31), FF_DISPUTE_WINDOW_EXTENDED (B-11), FF_TICKET_AUTO_ROUTING (B-30), FF_EXTRA_EXPORTS, FF_NOTIFY_EXTRA (B-36),
 * FF_EDITABLE_ORDER_RULES (B-16). The M5 D-10 flags are FF_SLA_ESCALATION_RULES, FF_KB_EDITOR and FF_SUPPORT_SETTINGS.
 * The M5 review fix loop (T5-28) added FF_FX_RATE_SANITY_BAND (B-102, BR-FIN-25) and FF_SETTLEMENT_AGGREGATE_THRESHOLD
 * (B-103, BR-FIN-26), both off.
 */
export const PROPOSED_FLAGS = [
  "FF_ACCEPT_SHIP_TO",
  "FF_ANNOUNCEMENTS",
  "FF_ASSET_LIBRARY",
  "FF_AUTH_POLICY",
  "FF_AUTO_CLEAR",
  "FF_AUTO_DOWNGRADE",
  "FF_BANK_CERT_REQUIRED",
  "FF_BANK_CHANGE_ALERTS",
  "FF_BANK_RECONCILIATION",
  "FF_BLOCK_SELF_ORDERS",
  "FF_CATEGORY_DELETE",
  "FF_CATEGORY_HIDDEN_RULES",
  "FF_COMPLETE_ON_SETTLEMENT",
  "FF_CONTACT_FORM_TICKETS",
  "FF_DELIVERY_CONDITION_ALERTS",
  "FF_DIRECT_ORDER_MOQ_CHECK",
  "FF_DISCOVERY_PERSONALIZATION",
  "FF_DISPUTE_APPEAL",
  "FF_DISPUTE_MEDIATION",
  "FF_DISPUTE_PARTY_RESUME",
  "FF_DISPUTE_WINDOW_EXTENDED",
  "FF_EDITABLE_ORDER_RULES",
  "FF_EDITABLE_PLATFORM_SETTINGS",
  "FF_ESCALATION_ROUTING",
  "FF_EXTRA_EXPORTS",
  "FF_FLAG_RULE_EXTRAS",
  "FF_FX_RATE_SANITY_BAND",
  "FF_GUEST_RECENTLY_VIEWED",
  "FF_HOLD_PAUSES_TIMERS",
  "FF_HOME_TESTIMONIALS",
  "FF_INQUIRY_REOPEN_ON_DRAFT_END",
  "FF_INQUIRY_STATUS_AUTOMATION",
  "FF_INVOICE_PDF",
  "FF_INVOICE_STATUS",
  "FF_MODERATION_PRIORITY",
  "FF_MULTI_SHIPMENT",
  "FF_NOTIFY_EXTRA",
  "FF_NOTIFY_INQUIRY_MESSAGES",
  "FF_NOTIFY_ORDER_EVENTS",
  "FF_NOTIFY_TRADE_EVENTS",
  "FF_ORDER_CHANGE_REQUESTS",
  "FF_ORDER_DOCUMENT_LOCKS",
  "FF_ORDER_EXCEPTION_RULES",
  "FF_PAYMENT_INSTALMENTS",
  "FF_PAYMENT_RECEIPTS",
  "FF_PDP_REQUEST_QUOTE",
  "FF_PLATFORM_FEE",
  "FF_PRODUCT_FAQ",
  "FF_PRODUCT_LIFECYCLE_EXT",
  "FF_PRODUCT_ORDER_COUNT",
  "FF_PRODUCT_REVISION_REPLACE",
  "FF_PUBLIC_CERTIFICATE_DOWNLOAD",
  "FF_QUOTATION_REASON_CODES",
  "FF_QUOTATION_TEMPLATES",
  "FF_REFUND_OUTCOMES",
  "FF_REMINDER_LIMITS",
  "FF_RFQ_CLOSE_RULES",
  "FF_RFQ_FEED_RULES",
  "FF_RFQ_LIMITS",
  "FF_RFQ_MESSAGES",
  "FF_SAVED_LISTS",
  "FF_SAVED_REPLIES",
  "FF_SEARCH_RANKING_BOOSTS",
  "FF_SETTLEMENT_AGGREGATE_THRESHOLD",
  "FF_SETTLEMENT_GUARDS",
  "FF_SHIPMENT_INCIDENTS",
  "FF_SHIPMENT_REASSIGN",
  "FF_SOURCING_INSIGHTS",
  "FF_STAFF_NO_COMPANY",
  "FF_SUPPLIER_METRICS",
  "FF_SUPPLIER_REVIEWS",
  "FF_SUPPLIER_TYPE_BUCKETS",
  "FF_SUPPORT_NO_ADMIN_CONSOLE",
  "FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS",
  "FF_SUSPENDED_SUPPLIER_ORDERS",
  "FF_SUSPENDED_SUPPLIER_QUOTES",
  "FF_TICKET_AUTO_ROUTING",
  "FF_TICKET_CUSTOMER_REOPEN",
  "FF_TRADE_ESCALATION",
  "FF_TRADE_HOLD",
  "FF_TRUST_SCORE",
  "FF_UNIT_PREFERENCE",
  "FF_UNVERIFIED_PRODUCT_PAGE",
  "FF_UNVERIFIED_PROFILE_MEDIA",
  "FF_UNVERIFIED_SUPPLIER_LISTING",
  "FF_VERIFICATION_DOCUMENT_RENEWAL",
  "FF_VERIFICATION_NEW_CASE",
  "FF_VERIFICATION_PARTIAL_APPROVE",
  "FF_VERIFICATION_REREVIEW_RESTORE",
  "FF_VERIFICATION_SUBMIT_CHECK",
] as const;

// Release switches (M2 scope, CTO decision D2; ADR-007 §8) hid entry points to screens of a later milestone until it
// shipped; the next milestone's first task then removed each one so its entry points became unconditional. The M3
// quoting and M4 orders switches were removed in T5-00 (M5 scope §9 D1) and the M5 money and support switch in T6-00
// (M6), so none is left: every registered flag is a D-10 or a proposed flag. Leftover `feature_flags` rows of a removed
// switch are unknown keys, which resolveFlags ignores (CFG-01 never exposes them).

export type D10FlagKey = (typeof D10_FLAGS)[number]["key"];
export type ProposedFlagKey = (typeof PROPOSED_FLAGS)[number];
export type FlagKey = D10FlagKey | ProposedFlagKey;

/**
 * Proposed flags whose rule the founder approved (D-31, 12 Dec 2026): the approved default in docs/BLOCKERS.md is the
 * behaviour the flag enables and that behaviour is fully built, so the flag defaults ON in development, test and
 * staging (OFF in production until the production release decision). Approved rules that reject a behaviour keep their
 * flag `proposed` (off). A flag moves here only when its ON branch is built and tested.
 */
export const APPROVED_FLAGS = [
  "FF_ACCEPT_SHIP_TO",
  "FF_AUTH_POLICY",
  "FF_AUTO_DOWNGRADE",
  "FF_BANK_CHANGE_ALERTS",
  "FF_BANK_RECONCILIATION",
  "FF_BLOCK_SELF_ORDERS",
  "FF_CATEGORY_DELETE",
  "FF_CATEGORY_HIDDEN_RULES",
  "FF_COMPLETE_ON_SETTLEMENT",
  "FF_CONTACT_FORM_TICKETS",
  "FF_DELIVERY_CONDITION_ALERTS",
  "FF_DIRECT_ORDER_MOQ_CHECK",
  "FF_DISCOVERY_PERSONALIZATION",
  "FF_DISPUTE_APPEAL",
  "FF_DISPUTE_PARTY_RESUME",
  "FF_DISPUTE_WINDOW_EXTENDED",
  "FF_ESCALATION_ROUTING",
  "FF_EXTRA_EXPORTS",
  "FF_FLAG_RULE_EXTRAS",
  "FF_FX_RATE_SANITY_BAND",
  "FF_GUEST_RECENTLY_VIEWED",
  "FF_HOLD_PAUSES_TIMERS",
  "FF_INQUIRY_REOPEN_ON_DRAFT_END",
  "FF_INQUIRY_STATUS_AUTOMATION",
  "FF_INVOICE_STATUS",
  "FF_MODERATION_PRIORITY",
  "FF_MULTI_SHIPMENT",
  "FF_NOTIFY_EXTRA",
  "FF_NOTIFY_INQUIRY_MESSAGES",
  "FF_NOTIFY_ORDER_EVENTS",
  "FF_NOTIFY_TRADE_EVENTS",
  "FF_ORDER_CHANGE_REQUESTS",
  "FF_ORDER_DOCUMENT_LOCKS",
  "FF_ORDER_EXCEPTION_RULES",
  "FF_PAYMENT_INSTALMENTS",
  "FF_PAYMENT_RECEIPTS",
  "FF_PDP_REQUEST_QUOTE",
  "FF_PLATFORM_FEE",
  "FF_PRODUCT_FAQ",
  "FF_PRODUCT_LIFECYCLE_EXT",
  "FF_PRODUCT_ORDER_COUNT",
  "FF_PRODUCT_REVISION_REPLACE",
  "FF_PUBLIC_CERTIFICATE_DOWNLOAD",
  "FF_QUOTATION_REASON_CODES",
  "FF_QUOTATION_TEMPLATES",
  "FF_REFUND_OUTCOMES",
  "FF_REMINDER_LIMITS",
  "FF_RFQ_CLOSE_RULES",
  "FF_RFQ_FEED_RULES",
  "FF_RFQ_LIMITS",
  "FF_RFQ_MESSAGES",
  "FF_SAVED_REPLIES",
  "FF_SEARCH_RANKING_BOOSTS",
  "FF_SETTLEMENT_AGGREGATE_THRESHOLD",
  "FF_SETTLEMENT_GUARDS",
  "FF_SHIPMENT_INCIDENTS",
  "FF_SHIPMENT_REASSIGN",
  "FF_STAFF_NO_COMPANY",
  "FF_SUPPLIER_METRICS",
  "FF_SUPPLIER_REVIEWS",
  "FF_SUPPLIER_TYPE_BUCKETS",
  "FF_SUPPORT_NO_ADMIN_CONSOLE",
  "FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS",
  "FF_SUSPENDED_SUPPLIER_ORDERS",
  "FF_SUSPENDED_SUPPLIER_QUOTES",
  "FF_TICKET_CUSTOMER_REOPEN",
  "FF_TRADE_ESCALATION",
  "FF_TRADE_HOLD",
  "FF_UNIT_PREFERENCE",
  "FF_UNVERIFIED_PRODUCT_PAGE",
  "FF_UNVERIFIED_PROFILE_MEDIA",
  "FF_UNVERIFIED_SUPPLIER_LISTING",
  "FF_VERIFICATION_DOCUMENT_RENEWAL",
  "FF_VERIFICATION_NEW_CASE",
  "FF_VERIFICATION_PARTIAL_APPROVE",
  "FF_VERIFICATION_REREVIEW_RESTORE",
  "FF_VERIFICATION_SUBMIT_CHECK",
] as const satisfies readonly ProposedFlagKey[];
const APPROVED_SET: ReadonlySet<string> = new Set(APPROVED_FLAGS);

/**
 * Production release list (CLAUDE.md "In production every flag defaults to off until release"; D-32, proposed by the
 * CTO on 18 Dec 2026 for the controlled soft launch, PENDING FOUNDER SIGNATURE: see docs/FINAL_PRODUCTION_CHECKLIST.md).
 * Model A (buyers pay suppliers directly, outside Tenzen). Left out on purpose: FF_COLLECTIONS and
 * FF_FEATURED_SUPPLIERS_HUB (no curated content yet), FF_BANK_RECONCILIATION and FF_COMPLETE_ON_SETTLEMENT (no
 * settlements under Model A), FF_PLATFORM_FEE (0% in V1, B-17), FF_PRODUCT_ORDER_COUNT, and three founder-confirm
 * flags kept at their conservative value: FF_PUBLIC_CERTIFICATE_DOWNLOAD (supplier agreement), FF_GUEST_RECENTLY_VIEWED
 * (cookie wording in the Privacy policy) and FF_UNVERIFIED_SUPPLIER_LISTING (verified suppliers only at launch).
 * Only d10 and approved flags may be listed: approved-off (`proposed`-kind) flags such as FF_AUTO_CLEAR can never be
 * on in production (enforced in resolveFlags and the unit tests).
 */
export const PRODUCTION_FLAGS = [
  "FF_SAVED_SEARCHES",
  "FF_PRODUCT_CSV_IMPORT",
  "FF_MODERATION_APPEALS",
  "FF_HS_CODE_MAPPING",
  "FF_SLA_ESCALATION_RULES",
  "FF_KB_EDITOR",
  "FF_SUPPORT_SETTINGS",
  "FF_ACCEPT_SHIP_TO",
  "FF_AUTH_POLICY",
  "FF_AUTO_DOWNGRADE",
  "FF_BANK_CHANGE_ALERTS",
  "FF_BLOCK_SELF_ORDERS",
  "FF_CATEGORY_DELETE",
  "FF_CATEGORY_HIDDEN_RULES",
  "FF_CONTACT_FORM_TICKETS",
  "FF_DELIVERY_CONDITION_ALERTS",
  "FF_DIRECT_ORDER_MOQ_CHECK",
  "FF_DISCOVERY_PERSONALIZATION",
  "FF_DISPUTE_APPEAL",
  "FF_DISPUTE_PARTY_RESUME",
  "FF_DISPUTE_WINDOW_EXTENDED",
  "FF_ESCALATION_ROUTING",
  "FF_EXTRA_EXPORTS",
  "FF_FLAG_RULE_EXTRAS",
  "FF_FX_RATE_SANITY_BAND",
  "FF_HOLD_PAUSES_TIMERS",
  "FF_INQUIRY_REOPEN_ON_DRAFT_END",
  "FF_INQUIRY_STATUS_AUTOMATION",
  "FF_INVOICE_STATUS",
  "FF_MODERATION_PRIORITY",
  "FF_MULTI_SHIPMENT",
  "FF_NOTIFY_EXTRA",
  "FF_NOTIFY_INQUIRY_MESSAGES",
  "FF_NOTIFY_ORDER_EVENTS",
  "FF_NOTIFY_TRADE_EVENTS",
  "FF_ORDER_CHANGE_REQUESTS",
  "FF_ORDER_DOCUMENT_LOCKS",
  "FF_ORDER_EXCEPTION_RULES",
  "FF_PAYMENT_INSTALMENTS",
  "FF_PAYMENT_RECEIPTS",
  "FF_PDP_REQUEST_QUOTE",
  "FF_PRODUCT_FAQ",
  "FF_PRODUCT_LIFECYCLE_EXT",
  "FF_PRODUCT_REVISION_REPLACE",
  "FF_QUOTATION_REASON_CODES",
  "FF_QUOTATION_TEMPLATES",
  "FF_REFUND_OUTCOMES",
  "FF_REMINDER_LIMITS",
  "FF_RFQ_CLOSE_RULES",
  "FF_RFQ_FEED_RULES",
  "FF_RFQ_LIMITS",
  "FF_RFQ_MESSAGES",
  "FF_SAVED_REPLIES",
  "FF_SEARCH_RANKING_BOOSTS",
  "FF_SETTLEMENT_AGGREGATE_THRESHOLD",
  "FF_SETTLEMENT_GUARDS",
  "FF_SHIPMENT_INCIDENTS",
  "FF_SHIPMENT_REASSIGN",
  "FF_STAFF_NO_COMPANY",
  "FF_SUPPLIER_METRICS",
  "FF_SUPPLIER_REVIEWS",
  "FF_SUPPLIER_TYPE_BUCKETS",
  "FF_SUPPORT_NO_ADMIN_CONSOLE",
  "FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS",
  "FF_SUSPENDED_SUPPLIER_ORDERS",
  "FF_SUSPENDED_SUPPLIER_QUOTES",
  "FF_TICKET_CUSTOMER_REOPEN",
  "FF_TRADE_ESCALATION",
  "FF_TRADE_HOLD",
  "FF_UNIT_PREFERENCE",
  "FF_UNVERIFIED_PRODUCT_PAGE",
  "FF_UNVERIFIED_PROFILE_MEDIA",
  "FF_VERIFICATION_DOCUMENT_RENEWAL",
  "FF_VERIFICATION_NEW_CASE",
  "FF_VERIFICATION_PARTIAL_APPROVE",
  "FF_VERIFICATION_REREVIEW_RESTORE",
  "FF_VERIFICATION_SUBMIT_CHECK",
] as const satisfies readonly FlagKey[];
export const PRODUCTION_SET: ReadonlySet<string> = new Set(PRODUCTION_FLAGS);

export const FLAG_DEFS: readonly FlagDef[] = [
  ...D10_FLAGS,
  ...PROPOSED_FLAGS.map((key) => ({
    key,
    kind: APPROVED_SET.has(key) ? ("approved" as const) : ("proposed" as const),
    source: "docs/BLOCKERS.md",
  })),
];
export const FLAG_KEYS: readonly FlagKey[] = FLAG_DEFS.map((f) => f.key as FlagKey);

export type AppEnv = "development" | "test" | "staging" | "production";

export function isFlagKey(key: string): key is FlagKey {
  return FLAG_KEYS.includes(key as FlagKey);
}

export function flagKind(key: FlagKey): FlagKind | undefined {
  return FLAG_DEFS.find((f) => f.key === key)?.kind;
}

/** The value a flag has when no `feature_flags` row overrides it. */
export function defaultFlagValue(key: FlagKey, appEnv: AppEnv): boolean {
  const kind = flagKind(key);
  if (kind !== "d10" && kind !== "approved") return false;
  return appEnv === "production" ? PRODUCTION_SET.has(key) : true;
}

/** Resolves every registered flag: override rows win (except an approved-off flag ON in production); unknown rows (e.g. removed release switches) are ignored. */
export function resolveFlags(
  appEnv: AppEnv,
  overrides: readonly { key: string; enabled: boolean }[],
): Record<FlagKey, boolean> {
  const byKey = new Map(overrides.map((o) => [o.key, o.enabled]));
  const out = {} as Record<FlagKey, boolean>;
  for (const key of FLAG_KEYS) {
    const override = byKey.get(key);
    // In production an override row may switch a flag OFF (kill switch) but never switch an approved-off flag ON.
    const ignored = override === true && appEnv === "production" && flagKind(key) === "proposed";
    out[key] = (ignored ? undefined : override) ?? defaultFlagValue(key, appEnv);
  }
  return out;
}
