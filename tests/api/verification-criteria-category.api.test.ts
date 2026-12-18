// VPOL-01 public verification criteria (WF-089) and CAT-02 category detail (WF-040/041/002). Public endpoints.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getCriteria } from "../../apps/web/src/app/api/v1/verification/criteria/route";
import { GET as getCategory } from "../../apps/web/src/app/api/v1/categories/[categoryKey]/route";
import { call, db, freshIp, json } from "./_helpers";
import { makeCategory } from "./_supplier";

afterAll(async () => db.$disconnect());

const pub = () => ({ "x-forwarded-for": freshIp() });

describe("VPOL-01 verification criteria", () => {
  it("lists the three levels with cumulative required documents (BR-VER-03) and the 30-day warning", async () => {
    const res = await call(getCriteria, "/api/v1/verification/criteria", { headers: pub() });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.expiryWarningDays).toBe(30);
    expect(body.draft).toBe(true); // D-19, SEO-17: DRAFT until LEGAL_TEXT_APPROVED, in every environment
    const kinds = (level: string) =>
      body.levels.find((l: { level: string }) => l.level === level).requiredDocuments.map((d: { kind: string }) => d.kind);
    expect(body.levels.map((l: { level: string; label: string }) => [l.level, l.label])).toEqual([
      ["verified", "Verified"],
      ["verified_exporter", "Verified Exporter"],
      ["audited", "Audited Factory"],
    ]);
    expect(kinds("verified")).toEqual(["trade_license", "tin_bin", "ownership", "factory_evidence"]);
    expect(kinds("verified_exporter")).toEqual(["trade_license", "tin_bin", "ownership", "factory_evidence", "erc"]);
    expect(kinds("audited")).toContain("audit_report");
    expect(kinds("audited")).not.toContain("bank_certificate"); // BR-VER-16: optional
    expect(Number.isNaN(Date.parse(body.updatedAt))).toBe(false);
  });
});

describe("CAT-02 category detail", () => {
  it("finds a category by slug or id with breadcrumb, attributes and visible children", async () => {
    const parent = await makeCategory();
    const child = await makeCategory({ parentId: parent.id });
    await makeCategory({ parentId: child.id, visibility: "hidden" });
    const grandchild = await makeCategory({ parentId: child.id });
    await db.categoryAttribute.createMany({
      data: [
        { id: randomUUID(), categoryId: child.id, key: "material", name: "Material", type: "select", options: ["jute", "cotton"], required: true, filterable: true, position: 1 },
        { id: randomUUID(), categoryId: child.id, key: "gsm", name: "GSM", type: "number", unit: "g/m2", position: 0 },
      ],
    });
    const bySlug = await call(getCategory, `/api/v1/categories/${child.slug}`, { params: { categoryKey: child.slug }, headers: pub() });
    expect(bySlug.status).toBe(200);
    const body = await json(bySlug);
    expect(body).toMatchObject({ id: child.id, slug: child.slug, productCount: 0 });
    expect(body.path.map((p: { id: string }) => p.id)).toEqual([parent.id, child.id]);
    expect(body.attributes.map((a: { key: string }) => a.key)).toEqual(["gsm", "material"]);
    expect(body.attributes[1]).toMatchObject({ type: "select", options: ["jute", "cotton"], required: true, filterable: true, showOnCard: false });
    expect(body.children.map((c: { id: string }) => c.id)).toEqual([grandchild.id]);
    const byId = await call(getCategory, `/api/v1/categories/${child.id}`, { params: { categoryKey: child.id }, headers: pub() });
    expect((await json(byId)).slug).toBe(child.slug);
  });

  it("404 for unknown, hidden, archived categories and for children of a hidden parent", async () => {
    const hidden = await makeCategory({ visibility: "hidden" });
    const archived = await makeCategory({ status: "archived" });
    const underHidden = await makeCategory({ parentId: hidden.id });
    for (const key of ["no-such-category", randomUUID(), hidden.slug, archived.slug, underHidden.slug]) {
      const res = await call(getCategory, `/api/v1/categories/${key}`, { params: { categoryKey: key }, headers: pub() });
      expect(res.status, key).toBe(404);
    }
    const long = "a".repeat(121);
    expect((await call(getCategory, `/api/v1/categories/${long}`, { params: { categoryKey: long }, headers: pub() })).status).toBe(404);
  });
});
