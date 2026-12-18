import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "@tenzen/db";

// Runs under scripts/with-db.mjs: DATABASE_URL is a fresh database with every migration applied.
const db = getDb();
afterAll(async () => {
  await db.$disconnect();
});

describe("V1 schema (migrations applied to a clean database)", () => {
  it("creates the full entity set and the migrations are recorded", async () => {
    const tables = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`;
    const names = tables.map((t) => t.table_name);
    expect(names.length).toBe(91); // + addresses, search_synonyms (M2 S1, S5); + 5 M3 tables (S1, S2, S6, S7, S8); + 3 M4 tables (S2, S6, S9); + 12 M5 tables (S3, S4, S6–S9); + 3 D-31 B-18 tables (ledger_adjustments, bank_statement_imports, bank_statement_lines); + shipment_exception_events (D-31 B-32), search_logs, supplier_reviews (D-31 B-60, B-23)
    for (const t of [
      "users",
      "sessions",
      "accounts",
      "verifications",
      "two_factors",
      "buyer_companies",
      "supplier_companies",
      "memberships",
      "staff_role_assignments",
      "categories",
      "category_attributes",
      "hs_codes",
      "products",
      "product_revisions",
      "inquiries",
      "messages",
      "rfqs",
      "quotations",
      "orders",
      "order_items",
      "shipments",
      "shipment_events",
      "payments",
      "settlements",
      "invoices",
      "verification_cases",
      "documents",
      "disputes",
      "evidence",
      "tickets",
      "ticket_messages",
      "kb_articles",
      "notifications",
      "saved_items",
      "saved_searches",
      "recent_views",
      "audit_logs",
      "feature_flags",
      "system_settings",
      "fx_rates",
      "flag_rules",
      "supplier_flags",
      "contact_messages",
      "email_outbox",
      "file_objects",
      "supplier_bank_accounts",
      "impersonation_sessions",
      "team_invites",
      "collections",
      "id_counter",
      "rate_limits",
      "idempotency_keys",
      "flag_hits",
      "internal_notes",
      "moderation_appeals",
      "product_imports",
      "supplier_consents",
      "addresses",
      "search_synonyms",
      "quotation_templates",
      "rfq_dismissals",
      "saved_replies",
      "trade_cases",
      "trade_notes",
      "order_events",
      "carriers",
      "shipment_exceptions",
      "shipment_exception_events",
      "dispute_events",
      "ticket_events",
      "ticket_escalations",
      "canned_responses",
      "notification_templates",
      "custom_roles",
      "custom_role_permissions",
      "custom_role_assignments",
      "sla_policies",
      "escalation_rules",
      "support_agent_profiles",
      "payment_receipts",
      "ledger_adjustments",
      "bank_statement_imports",
      "bank_statement_lines",
      "search_logs",
      "supplier_reviews",
    ])
      expect(names).toContain(t);
    const migs = await db.$queryRaw<
      { migration_name: string }[]
    >`SELECT migration_name FROM _prisma_migrations ORDER BY migration_name`;
    expect(migs.map((m) => m.migration_name)).toEqual([
      "20261129000000_init",
      "20261129010000_v1_schema",
      "20261129020000_v1_rules",
      "20261129030000_m0_auth_uploads",
      "20261129040000_feature_flag_names",
      "20261129050000_m1_supply",
      "20261130000000_m1_supply_fields",
      "20261130000100_m1_flag_target_inquiry",
      "20261130000200_m1_invite_roles_category_image",
      "20261130100000_m2_discovery",
      "20261130110000_m2_contract_fields",
      "20261130120000_m2_export_market_codes",
      "20261130130000_m2_url_scheme_repair",
      "20261201000000_m3_quoting",
      "20261201010000_m3_contract_fields",
      "20261201020000_m3_quotation_draft_fields",
      "20261202000000_m4_fulfilment",
      "20261202010000_m4_contract_fields",
      "20261202020000_m4_reorder_source",
      "20261202030000_m4_message_kind",
      "20261203000000_m4_shipments_updated_at_idx", // T4-43, performance review M4 P3
      "20261203100000_m5_money_trust_support", // T5-04, scope §6 S1–S10, ADR-011
      "20261204100000_m5_custom_role_refused_keys", // T5-28, M5 security review S3
      "20261204200000_m5_perf_indexes", // T5-28, M5 performance review P2-7 / P3-8
      "20261205000000_m6_role_statement_timeout", // T6-08, KNOWN_ISSUES Perf S7 (role-level statement_timeout)
      "20261205100000_m6_payments_cleared_at_idx", // T6-22, performance P4 (STL-10 clearances keyset index)
      "20261212200000_d31_orders", // D-31: B-87 drops shipments_one_per_order_uq; B-32 incident impact + timeline
      "20261212300000_d31_discovery_trust", // D-31: B-60 search_logs, B-23 supplier_reviews, B-64 (a) users.units
      "20261212400000_abuse_limit_indexes", // D-31, B-67 daily inquiry limits (INQ-01 indexes)
      "20261212400000_verification_data_match", // D-31, B-22 WF-086 Data Match (VCASE-15)
      "20261212500000_d31_finance", // D-31 B-13 / B-18 / B-97 finance (ledger adjustments, bank lines, payment close)
      "20261218000000_backfill_quote_order_placed_by", // quotation orders: placed_by_user_id from the accepting buyer
    ]);
  });

  it("models the order lifecycle enum exactly as spec 08 (snake_case)", async () => {
    const rows = await db.$queryRaw<{ v: string }[]>`
      SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'order_status' ORDER BY e.enumsortorder`;
    expect(rows.map((r) => r.v)).toEqual([
      "draft",
      "pending_supplier_acceptance",
      "accepted",
      "processing",
      "ready_for_shipment",
      "shipped",
      "in_transit",
      "delivered",
      "payment_cleared",
      "completed",
      "cancelled",
      "rejected",
      "on_hold",
    ]);
    const dsp = await db.$queryRaw<{ v: string }[]>`
      SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'dispute_status' ORDER BY e.enumsortorder`;
    expect(dsp.map((r) => r.v)).toEqual([
      "open",
      "investigating",
      "waiting_info",
      "resolved",
      "closed",
    ]);
  });

  it("stores every money amount as bigint minor units with a char(3) currency, never floats", async () => {
    const cols = await db.$queryRaw<
      { table_name: string; column_name: string; data_type: string }[]
    >`
      SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name LIKE '%\_minor'`;
    expect(cols.length).toBeGreaterThan(20);
    for (const c of cols) expect(c.data_type, `${c.table_name}.${c.column_name}`).toBe("bigint");
    const cur = await db.$queryRaw<
      { table_name: string; character_maximum_length: number; data_type: string }[]
    >`
      SELECT table_name, data_type, character_maximum_length FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'currency'`;
    expect(cur.length).toBe(12); // + payment_receipts (M5 S9); + ledger_adjustments, bank_statement_lines (D-31 B-18)
    for (const c of cur) {
      expect(c.data_type).toBe("character");
      expect(c.character_maximum_length).toBe(3);
    }
    const floats = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('real', 'double precision')`;
    expect(Number(floats[0]!.n)).toBe(0);
  });

  it("has the extensions, the generated search column and the search indexes", async () => {
    const ext = await db.$queryRaw<
      { extname: string }[]
    >`SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm','citext') ORDER BY 1`;
    expect(ext.map((e) => e.extname)).toEqual(["citext", "pg_trgm"]);
    const gen = await db.$queryRaw<{ table_name: string; is_generated: string }[]>`
      SELECT table_name, is_generated FROM information_schema.columns
      WHERE table_name IN ('products', 'supplier_companies') AND column_name = 'search_vector' ORDER BY table_name`;
    expect(gen).toEqual([
      { table_name: "products", is_generated: "ALWAYS" },
      { table_name: "supplier_companies", is_generated: "ALWAYS" }, // M2 (ADR-006)
    ]);
    const idx = await db.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('products', 'supplier_companies')`;
    const defs = idx.map((i) => i.indexdef).join("\n");
    expect(defs).toMatch(/products USING gin \(search_vector\)/);
    expect(defs).toMatch(/products USING gin \(name gin_trgm_ops\)/);
    expect(defs).toMatch(/supplier_companies USING gin \(legal_name gin_trgm_ops\)/);
    expect(defs).toMatch(/products USING btree \(category_id, status\)/);
    expect(defs).toMatch(/supplier_companies USING gin \(search_vector\)/);
    expect(defs).toMatch(/products USING gin \(incoterms\)/);
  });

  it("indexes the leading column of every foreign key (no unindexed FK)", async () => {
    const rows = await db.$queryRaw<{ t: string; c: string }[]>`
      SELECT cl.relname AS t, a.attname AS c
      FROM pg_constraint k
      JOIN pg_class cl ON cl.oid = k.conrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND cl.relnamespace = 'public'::regnamespace
        AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = k.conrelid AND i.indkey[0] = k.conkey[1])
      ORDER BY 1, 2`;
    expect(rows, JSON.stringify(rows)).toEqual([]);
  });
});
