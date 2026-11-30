import { describe, expect, it } from "vitest";
import {
  isCategoryPublic,
  isProductPublic,
  isSupplierListable,
  isSupplierProfileReachable,
  publicProductSql,
  publicProductWhere,
  visibilityContextOf,
  type CategoryVisibilityRow,
} from "./visibility";
import { searchParamsObject } from "../http/route";

// BR-DISC-05 / ADR-006 §9 row checks. The three forms are compared on a real database in
// tests/api/m2-visibility.api.test.ts.
const cat = (
  id: string,
  parentId: string | null,
  status = "active",
  visibility = "public",
): CategoryVisibilityRow => ({
  id,
  parentId,
  status,
  visibility,
});
const cats = [
  cat("root", null),
  cat("child", "root"),
  cat("grandchild", "child"),
  cat("hidden-root", null, "active", "hidden"),
  cat("under-hidden", "hidden-root"),
  cat("deep-under-hidden", "under-hidden"),
  cat("archived", "root", "archived"),
  cat("under-archived", "archived"),
  cat("cycle-a", "cycle-b"),
  cat("cycle-b", "cycle-a"),
  cat("orphan", "missing"),
];
const byId = new Map(cats.map((c) => [c.id, c]));
const ctx = visibilityContextOf(cats);
const listable = { status: "active", verificationLevel: "verified", deletedAt: null };
const live = { status: "approved", archivedAt: null, deletedAt: null, categoryId: "child" };

describe("BR-DISC-05 category rule (every ancestor active + public)", () => {
  it.each([
    ["root", true],
    ["child", true],
    ["grandchild", true],
    ["hidden-root", false],
    ["under-hidden", false],
    ["deep-under-hidden", false],
    ["archived", false],
    ["under-archived", false],
    ["cycle-a", false],
    ["orphan", false],
    ["unknown", false],
  ])("%s → %s", (id, expected) => expect(isCategoryPublic(id, byId)).toBe(expected));

  it("the context lists exactly the non-public categories", () => {
    expect(ctx.nonPublicCategoryIds).toEqual(
      [
        "archived",
        "cycle-a",
        "cycle-b",
        "deep-under-hidden",
        "hidden-root",
        "orphan",
        "under-archived",
        "under-hidden",
      ].sort(),
    );
  });
});

describe("BR-DISC-05 supplier and product rules", () => {
  it("listable: active, not deleted, not Unverified (BR-SUP-01, BR-VER-15)", () => {
    expect(isSupplierListable(listable)).toBe(true);
    for (const level of ["verified_exporter", "audited"])
      expect(isSupplierListable({ ...listable, verificationLevel: level })).toBe(true);
    expect(isSupplierListable({ ...listable, verificationLevel: "unverified" })).toBe(false);
    expect(isSupplierListable({ ...listable, status: "suspended" })).toBe(false);
    expect(isSupplierListable({ ...listable, status: "pending" })).toBe(false);
    expect(isSupplierListable({ ...listable, deletedAt: new Date() })).toBe(false);
  });

  it("profile reachable unless suspended or deleted (BR-SUP-02); pending/unverified reachable (grey notice)", () => {
    expect(isSupplierProfileReachable({ status: "pending", deletedAt: null })).toBe(true);
    expect(isSupplierProfileReachable({ status: "active", deletedAt: null })).toBe(true);
    expect(isSupplierProfileReachable({ status: "suspended", deletedAt: null })).toBe(false);
    expect(isSupplierProfileReachable({ status: "active", deletedAt: new Date() })).toBe(false);
  });

  it("product public: approved, live, listable supplier, public category chain", () => {
    expect(isProductPublic(live, listable, ctx)).toBe(true);
    expect(isProductPublic({ ...live, categoryId: "grandchild" }, listable, ctx)).toBe(true);
    for (const status of ["draft", "pending_review", "rejected", "changes_requested", "archived"])
      expect(isProductPublic({ ...live, status }, listable, ctx), status).toBe(false);
    expect(isProductPublic({ ...live, archivedAt: new Date() }, listable, ctx)).toBe(false);
    expect(isProductPublic({ ...live, deletedAt: new Date() }, listable, ctx)).toBe(false);
    expect(isProductPublic({ ...live, categoryId: "under-hidden" }, listable, ctx)).toBe(false);
    expect(isProductPublic(live, { ...listable, status: "suspended" }, ctx)).toBe(false);
    expect(isProductPublic(live, { ...listable, verificationLevel: "unverified" }, ctx)).toBe(
      false,
    );
  });

  it("Prisma and SQL forms carry the same facts", () => {
    expect(publicProductWhere(ctx)).toEqual({
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      categoryId: { notIn: ctx.nonPublicCategoryIds },
    });
    const sql = publicProductSql(ctx, "p");
    expect(sql.sql).toContain("p.status = 'approved'");
    expect(sql.sql).toContain("verification_level <> 'unverified'");
    expect(sql.values).toEqual([ctx.nonPublicCategoryIds]);
    expect(() => publicProductSql(ctx, "p; DROP TABLE x")).toThrow(/Invalid SQL alias/);
  });
});

describe("query strings (OpenAPI form + explode arrays)", () => {
  it("single keys are strings, repeated keys arrays", () => {
    expect(
      searchParamsObject(new URLSearchParams("q=jute&verification=verified&verification=audited")),
    ).toEqual({
      q: "jute",
      verification: ["verified", "audited"],
    });
  });
});
