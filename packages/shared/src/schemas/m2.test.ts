import { describe, expect, it } from "vitest";
import {
  addressCreateSchema,
  addressUpdateSchema,
  buyerCompanyUpdateSchema,
  buyerInvitationCreateSchema,
  catalogProductsQuerySchema,
  catalogSuppliersQuerySchema,
  contactRequestCreateSchema,
  featuredSuppliersQuerySchema,
  helpArticlesQuerySchema,
  inquiryCreateSchema,
  meUpdateSchema,
  myTicketCreateSchema,
  myTicketReplySchema,
  myTicketsQuerySchema,
  notificationPreferencesUpdateSchema,
  recentViewCreateSchema,
  savedItemCreateSchema,
  savedItemsQuerySchema,
  savedSearchCreateSchema,
  savedSearchUpdateSchema,
  searchSuggestQuerySchema,
} from "./m2";

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(true);
const bad = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success).toBe(false);

// Contract checks for the M2 schemas (docs/api/openapi.yaml, commit 4c02d34).
describe("M2 catalog queries (CATL-02/05/09, SRCH-01; ADR-006 §8)", () => {
  it("CATL-02 defaults, coercion and repeated-key arrays", () => {
    const q = catalogProductsQuerySchema.parse({});
    expect(q).toMatchObject({ page: 1, pageSize: 24, facets: true });
    const r = catalogProductsQuerySchema.parse({
      q: "jute bag",
      verification: "verified",
      exportMarkets: ["US", "EU"],
      priceMin: "250",
      priceMax: "1000",
      currency: "BDT",
      leadTimeMax: "30",
      incoterms: ["FOB", "CIF"],
      featured: "true",
      page: "2",
      pageSize: "48",
      facets: "false",
      sort: "price_asc",
    });
    expect(r).toMatchObject({
      verification: ["verified"],
      exportMarkets: ["US", "EU"],
      priceMin: 250n,
      priceMax: 1000n,
      leadTimeMax: 30,
      featured: true,
      page: 2,
      pageSize: 48,
      facets: false,
    });
  });

  it("CATL-02 rejects out-of-contract values (422)", () => {
    bad(catalogProductsQuerySchema, { page: "101" });
    bad(catalogProductsQuerySchema, { page: "0" });
    bad(catalogProductsQuerySchema, { pageSize: "49" });
    bad(catalogProductsQuerySchema, { q: "x".repeat(101) });
    bad(catalogProductsQuerySchema, { q: "" });
    bad(catalogProductsQuerySchema, { exportMarkets: "DE" });
    bad(catalogProductsQuerySchema, { verification: "unverified" });
    bad(catalogProductsQuerySchema, { verification: ["verified", "verified"] });
    bad(catalogProductsQuerySchema, { leadTimeMax: "20" });
    bad(catalogProductsQuerySchema, { priceMin: "-1" });
    bad(catalogProductsQuerySchema, { priceMin: "1.5" });
    bad(catalogProductsQuerySchema, { moqMin: "0" });
    bad(catalogProductsQuerySchema, { sort: "featured" });
    bad(catalogProductsQuerySchema, { currency: "EUR" });
    bad(catalogProductsQuerySchema, { page: ["1", "2"] });
    // `exporter` and `response_rate_desc` pass the schema; the service gates them on their flags.
    ok(catalogProductsQuerySchema, { supplierType: "exporter", sort: "response_rate_desc" });
  });

  it("CATL-05, CATL-09 and SRCH-01", () => {
    expect(
      catalogSuppliersQuerySchema.parse({ yearsInBusiness: ["1-3", "10+"], responseRateMin: "90" }),
    ).toMatchObject({
      yearsInBusiness: ["1-3", "10+"],
      responseRateMin: 90,
    });
    bad(catalogSuppliersQuerySchema, { responseRateMin: "80" });
    bad(catalogSuppliersQuerySchema, { employeeRange: "10-20" });
    bad(catalogSuppliersQuerySchema, { sort: "relevance" });
    expect(featuredSuppliersQuerySchema.parse({})).toEqual({ limit: 12 });
    bad(featuredSuppliersQuerySchema, { limit: "25" });
    expect(searchSuggestQuerySchema.parse({ q: "jute" })).toEqual({
      q: "jute",
      scope: "all",
      limit: 5,
    });
    bad(searchSuggestQuerySchema, {});
    bad(searchSuggestQuerySchema, { q: "jute", limit: "11" });
  });
});

describe("M2 saved and recent (SAVE-01..07, RECV-02)", () => {
  it("SAVE-01/02", () => {
    expect(savedItemsQuerySchema.parse({ itemType: "product", itemIds: "PRD-5101" })).toMatchObject(
      {
        itemIds: ["PRD-5101"],
        limit: 20,
        sort: "recent",
      },
    );
    expect(savedItemsQuerySchema.parse({ itemType: "product", sort: "price_asc" }).sort).toBe(
      "price_asc",
    );
    bad(savedItemsQuerySchema, { itemType: "product", sort: "price_desc" });
    bad(savedItemsQuerySchema, {});
    bad(savedItemsQuerySchema, { itemType: "rfq" });
    ok(savedItemCreateSchema, { itemType: "supplier", itemId: "SUP-1001" });
    bad(savedItemCreateSchema, { itemType: "product", itemId: "RFQ-1001" });
    bad(savedItemCreateSchema, { itemType: "product", itemId: "PRD-5101", extra: 1 });
  });

  it("SAVE-05/06 saved searches", () => {
    const created = savedSearchCreateSchema.parse({
      name: "Jute bags",
      kind: "search",
      query: { type: "products", q: "jute", exportMarkets: ["EU"] },
    });
    expect(created.alertsEnabled).toBe(false);
    bad(savedSearchCreateSchema, {
      name: "x",
      kind: "search",
      query: { type: "products", exportMarkets: ["DE"] },
    });
    bad(savedSearchCreateSchema, { name: "x", kind: "list", query: { type: "products" } });
    bad(savedSearchCreateSchema, {
      name: "x",
      kind: "search",
      query: { type: "products", unknown: 1 },
    });
    ok(savedSearchUpdateSchema, { markSeen: true });
    bad(savedSearchUpdateSchema, { markSeen: false });
    bad(savedSearchUpdateSchema, {});
  });

  it("RECV-02 single product or batch of up to 10", () => {
    ok(recentViewCreateSchema, { productId: "PRD-5101" });
    ok(recentViewCreateSchema, {
      items: [{ productId: "PRD-5101", viewedAt: "2026-11-30T10:00:00Z" }],
    });
    bad(recentViewCreateSchema, { items: [] });
    bad(recentViewCreateSchema, {
      items: Array(11).fill({ productId: "PRD-5101", viewedAt: "2026-11-30T10:00:00Z" }),
    });
    bad(recentViewCreateSchema, { productId: "PRD-5101", items: [] });
  });
});

describe("M2 account and buyer company (ME-03, NPREF-02, BUY-02/04/05, BTEAM-02)", () => {
  it("ME-03 needs at least one field; locale is en only", () => {
    ok(meUpdateSchema, { currency: "BDT" });
    ok(meUpdateSchema, { phone: null });
    bad(meUpdateSchema, {});
    bad(meUpdateSchema, { locale: "bn" });
  });

  it("NPREF-02 matrix rows are unique events", () => {
    ok(notificationPreferencesUpdateSchema, {
      items: [{ event: "saved_search.alert", inApp: true, email: false }],
    });
    bad(notificationPreferencesUpdateSchema, {
      items: [
        { event: "order.status", inApp: true, email: true },
        { event: "order.status", inApp: false, email: true },
      ],
    });
    bad(notificationPreferencesUpdateSchema, {
      items: [{ event: "order.unknown", inApp: true, email: true }],
    });
  });

  it("BUY-02 and BUY-05 need a version plus a change (ADR-005)", () => {
    ok(buyerCompanyUpdateSchema, { version: 1, city: "Hamburg" });
    bad(buyerCompanyUpdateSchema, { version: 1 });
    bad(buyerCompanyUpdateSchema, { city: "Hamburg" });
    ok(addressUpdateSchema, { version: 2, isDefault: true });
    bad(addressUpdateSchema, { version: 2 });
    ok(addressCreateSchema, {
      type: "ship_to",
      label: "Warehouse",
      line1: "Hafenstr. 1",
      city: "Hamburg",
      country: "DE",
    });
    bad(addressCreateSchema, {
      type: "ship_to",
      label: "Warehouse",
      line1: "Hafenstr. 1",
      city: "Hamburg",
    });
    bad(buyerInvitationCreateSchema, { email: "x@example.test", role: "owner" });
  });
});

describe("M2 inquiries, help, contact and tickets (INQ-01, HELP-01, CONT-01, RTKT-01..04)", () => {
  it("INQ-01", () => {
    const v = inquiryCreateSchema.parse({
      supplierId: "SUP-1001",
      message: "Please quote 5,000 jute bags.",
    });
    expect(v).toMatchObject({ shareBusinessCard: false, quoteRequested: false });
    bad(inquiryCreateSchema, { supplierId: "SUP-1001", message: "short" });
    bad(inquiryCreateSchema, { supplierId: "PRD-1001", message: "Please quote 5,000 jute bags." });
    const id = "0190f0e0-0000-7000-8000-000000000001";
    bad(inquiryCreateSchema, {
      supplierId: "SUP-1001",
      message: "Please quote 5,000 jute bags.",
      attachmentUploadIds: [id, id],
    });
  });

  it("HELP-01, CONT-01, RTKT-*", () => {
    ok(helpArticlesQuerySchema, { tag: "product-faq" });
    bad(helpArticlesQuerySchema, { tag: "Product FAQ" });
    ok(contactRequestCreateSchema, {
      name: "A",
      email: "a@example.test",
      message: "Hello there team",
    });
    bad(contactRequestCreateSchema, { name: "A", email: "a@example.test", message: "short" });
    expect(myTicketsQuerySchema.parse({ status: ["open", "resolved"] }).status).toEqual([
      "open",
      "resolved",
    ]);
    bad(myTicketsQuerySchema, { workspace: "admin" });
    ok(myTicketCreateSchema, {
      category: "order",
      subject: "Late shipment",
      description: "Order is two weeks late.",
      relatedOrderId: "ORD-24018",
    });
    bad(myTicketCreateSchema, { category: "order", subject: "Late shipment" });
    bad(myTicketReplySchema, { body: "" });
  });
});
