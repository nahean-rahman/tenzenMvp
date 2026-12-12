// T3-13 SRFQ-01…06 (WF-046 supplier RFQ marketplace) against the real route handlers and database: the RFQ_VISIBLE
// matrix (invite-only, exporters-only, unverified sees but is locked, suspended, draft / held / deleted / closed, closed
// but quoted), BR-RFQ-13 (no buyer identity in any field), view=matching|all with FF_RFQ_FEED_RULES off (exact) and on
// (ancestors), the 05 §8 filters, per-supplier response status, save (per user) and Not interested (per user while
// the flag is off, per company + undo while on; B-72), audit rows on every change and none on a no-op (B-76 default,
// CTO D6), the role matrix and cross-company IDOR. Fixtures are unique per run (random tokens; every list call is
// narrowed with q=<run token>), so the file is order- and parallel-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MembershipRole } from "@tenzen/shared";
import * as feedRoute from "../../apps/web/src/app/api/v1/supplier/rfqs/route";
import * as itemRoute from "../../apps/web/src/app/api/v1/supplier/rfqs/[rfqId]/route";
import * as savedRoute from "../../apps/web/src/app/api/v1/supplier/rfqs/[rfqId]/saved/route";
import * as dismissRoute from "../../apps/web/src/app/api/v1/supplier/rfqs/[rfqId]/not-interested/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as dashboardGet } from "../../apps/web/src/app/api/v1/supplier/dashboard/route";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const DAY = 86_400_000;

type Level = "unverified" | "verified" | "verified_exporter" | "audited";
async function supplierCo(
  level: Level,
  o: { status?: "active" | "pending" | "suspended"; mainCategories?: string[]; onboarded?: boolean } = {},
) {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Feed ${tag} Ltd (fictional)`,
      slug: `feed-${tag}`,
      companyType: "manufacturer",
      status: o.status ?? "active",
      verificationLevel: level,
      mainCategories: o.mainCategories ?? [],
      onboardingCompletedAt: o.onboarded ? new Date() : null,
    },
  });
}
async function member(companyId: string, role: MembershipRole) {
  const user = await createUser({ email: uniqueEmail(`srfq-${role}-${RUN.slice(0, 6)}`), name: `Member ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { ...user, jar };
}
async function category(parentId: string | null = null) {
  const tag = token();
  return db.category.create({ data: { id: randomUUID(), name: `Feed cat ${tag}`, slug: `feed-cat-${tag}`, parentId } });
}

let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerUS: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerOwner: Awaited<ReturnType<typeof buyerMemberOf>>;
let catRoot: Awaited<ReturnType<typeof category>>;
let catChild: Awaited<ReturnType<typeof category>>;
let catOther: Awaited<ReturnType<typeof category>>;
let sup: Awaited<ReturnType<typeof supplierCo>>;
const m: Record<string, { id: string; email: string; jar: Jar }> = {};

beforeAll(async () => {
  buyer = await makeBuyerCompany(RUN);
  buyerUS = await db.buyerCompany.create({
    data: { id: randomUUID(), name: `Buyer US ${RUN} Inc (fictional)`, businessType: "retailer", country: "US", contactEmail: `us.${RUN}@example.test` },
  });
  buyerOwner = await buyerMemberOf(buyer.id, "owner", `srfq-own-${RUN.slice(0, 6)}`);
  catRoot = await category();
  catChild = await category(catRoot.id);
  catOther = await category();
  sup = await supplierCo("verified", { mainCategories: [catRoot.id] });
  for (const role of ["owner", "manager", "sales", "finance", "viewer", "logistics"] as const) m[role] = await member(sup.id, role);
});

interface RfqOpts {
  status?: string;
  visibility?: "all_verified" | "exporters_only" | "invited";
  deadline?: Date;
  categoryId?: string | null;
  buyerCompanyId?: string;
  quantity?: number;
  destinationCountry?: string;
  certificationsRequired?: string[];
  publishedAt?: Date;
  heldAt?: Date | null;
  deletedAt?: Date | null;
  title?: string;
  invite?: string[];
}
async function makeRfq(o: RfqOpts = {}) {
  const r = await db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyerCompanyId ?? buyer.id,
      createdById: buyerOwner.id,
      title: o.title ?? `Feed ${RUN} cotton totes ${token()}`,
      description: "<p>Natural cotton, 38 x 42 cm</p>",
      categoryId: o.categoryId === undefined ? catRoot.id : o.categoryId,
      quantity: o.quantity ?? 2000,
      unit: "pcs",
      targetPriceMinor: 120n,
      currency: "USD",
      incoterm: "FOB",
      destinationCountry: o.destinationCountry ?? "DE",
      certificationsRequired: o.certificationsRequired ?? [],
      visibility: o.visibility ?? "all_verified",
      deadline: o.deadline ?? new Date(Date.now() + 10 * DAY),
      status: (o.status ?? "published") as never,
      publishedAt: o.status === "draft" ? null : (o.publishedAt ?? new Date()),
      heldAt: o.heldAt ?? null,
      deletedAt: o.deletedAt ?? null,
    },
  });
  for (const supplierId of o.invite ?? []) await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: r.id, supplierId } });
  return r;
}
async function quote(rfqId: string, supplierId: string, status: string, extra: Record<string, unknown> = {}) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId,
      buyerCompanyId: buyer.id,
      rfqId,
      status: status as never,
      quantity: 10,
      unit: "pcs",
      unitPriceMinor: 100n,
      totalMinor: 1000n,
      currency: "USD",
      validUntil: new Date(Date.now() + 14 * DAY),
      submittedAt: status === "draft" ? null : new Date(),
      withdrawReason: status === "withdrawn" ? "Prices changed" : null,
      ...extra,
    },
  });
}

const feed = (jar: Jar, qs = "") => call(feedRoute.GET, `/api/v1/supplier/rfqs?q=${encodeURIComponent(RUN)}${qs}`, { jar });
const feedIds = async (jar: Jar, qs = "") => {
  const res = await feed(jar, qs);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  return ((await json(res)).items as Json[]).map((i) => i.id as string);
};
const detail = (jar: Jar, id: string) => call(itemRoute.GET, `/api/v1/supplier/rfqs/${id}`, { jar, params: { rfqId: id } });
const save = (jar: Jar, id: string) =>
  call(savedRoute.PUT, `/api/v1/supplier/rfqs/${id}/saved`, { jar, method: "PUT", params: { rfqId: id } });
const unsave = (jar: Jar, id: string) =>
  call(savedRoute.DELETE, `/api/v1/supplier/rfqs/${id}/saved`, { jar, method: "DELETE", params: { rfqId: id } });
const dismiss = (jar: Jar, id: string) =>
  call(dismissRoute.POST, `/api/v1/supplier/rfqs/${id}/not-interested`, { jar, method: "POST", params: { rfqId: id } });
const undo = (jar: Jar, id: string) =>
  call(dismissRoute.DELETE, `/api/v1/supplier/rfqs/${id}/not-interested`, { jar, method: "DELETE", params: { rfqId: id } });
const audits = (rfqId: string) =>
  db.auditLog.findMany({ where: { entityType: "Rfq", entityId: rfqId, action: { startsWith: "rfq." } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });

describe("SRFQ-01/02 RFQ_VISIBLE matrix (trade-access, BR-RFQ-03, BR-VER-13)", () => {
  it("unverified supplier sees an all_verified RFQ in the feed and the detail but is locked (supplier_not_verified)", async () => {
    const unv = await supplierCo("unverified");
    const u = await member(unv.id, "owner");
    const r = await makeRfq();
    expect(await feedIds(u.jar, "&view=all")).toContain(r.publicId);
    const res = await detail(u.jar, r.publicId);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_not_verified" }, responseStatus: "not_responded" });
    const v = await json(await detail(m.viewer!.jar, r.publicId));
    expect(v).toMatchObject({ quotable: true, quoteLock: null });
  });

  it("B-81: a pending company that finished registration sees all_verified RFQs read-only (supplier_not_verified); one still registering sees only invites", async () => {
    const done = await supplierCo("unverified", { status: "pending", onboarded: true });
    const d = await member(done.id, "owner");
    const registering = await supplierCo("unverified", { status: "pending", onboarded: false });
    const g = await member(registering.id, "owner");
    const open = await makeRfq();
    const invited = await makeRfq({ visibility: "invited", invite: [registering.id] });
    const exporters = await makeRfq({ visibility: "exporters_only" });

    expect(await feedIds(d.jar, "&view=all")).toContain(open.publicId);
    expect(await feedIds(d.jar, "&view=all")).not.toContain(exporters.publicId);
    const res = await detail(d.jar, open.publicId);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_not_verified" } });

    const gIds = await feedIds(g.jar, "&view=all");
    expect(gIds).not.toContain(open.publicId);
    expect(gIds).toContain(invited.publicId);
    expect((await detail(g.jar, open.publicId)).status).toBe(404);
    expect(await json(await detail(g.jar, invited.publicId))).toMatchObject({ invited: true, quotable: false });
  });

  it("exporters_only: hidden from Verified (feed + 404), visible and quotable for Verified Exporter", async () => {
    const r = await makeRfq({ visibility: "exporters_only" });
    expect(await feedIds(m.owner!.jar, "&view=all")).not.toContain(r.publicId);
    expect((await detail(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await save(m.owner!.jar, r.publicId)).status).toBe(404);
    const exp = await supplierCo("verified_exporter");
    const e = await member(exp.id, "sales");
    expect(await feedIds(e.jar, "&view=all")).toContain(r.publicId);
    expect(await json(await detail(e.jar, r.publicId))).toMatchObject({ visibility: "exporters_only", quotable: true });
  });

  it("invite-only: invisible to other suppliers (feed, detail, writes 404); the invited supplier sees invited=true", async () => {
    const inv = await supplierCo("verified");
    const i = await member(inv.id, "owner");
    const r = await makeRfq({ visibility: "invited", invite: [inv.id] });
    expect(await feedIds(m.owner!.jar, "&view=all")).not.toContain(r.publicId);
    expect((await detail(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await dismiss(m.owner!.jar, r.publicId)).status).toBe(404);
    expect(await feedIds(i.jar, "&view=all")).toContain(r.publicId);
    expect(await json(await detail(i.jar, r.publicId))).toMatchObject({ invited: true, quotable: true });
  });

  it("exporters_only is invisible to an Unverified company too (404)", async () => {
    const unv = await supplierCo("unverified");
    const u = await member(unv.id, "owner");
    const r = await makeRfq({ visibility: "exporters_only" });
    expect((await detail(u.jar, r.publicId)).status).toBe(404);
  });

  it("suspended company: all_verified hidden; an invited RFQ is visible but locked (supplier_suspended); writes 403", async () => {
    const sus = await supplierCo("verified", { status: "suspended" });
    const s = await member(sus.id, "owner");
    const open = await makeRfq();
    const invited = await makeRfq({ visibility: "invited", invite: [sus.id] });
    const ids = await feedIds(s.jar, "&view=all");
    expect(ids).not.toContain(open.publicId);
    expect(ids).toContain(invited.publicId);
    expect(await json(await detail(s.jar, invited.publicId))).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_suspended" } });
    const w = await save(s.jar, invited.publicId);
    expect(w.status).toBe(403);
    expect((await json(w)).error.details.reason).toBe("supplier_suspended");
    expect((await dismiss(s.jar, invited.publicId)).status).toBe(403);
    expect(await audits(invited.id)).toHaveLength(0);
  });

  it("draft, held, deleted and past-deadline RFQs are not in the feed; draft / held / deleted are 404", async () => {
    const draft = await makeRfq({ status: "draft" });
    const held = await makeRfq({ heldAt: new Date() });
    const deleted = await makeRfq({ deletedAt: new Date() });
    const late = await makeRfq({ deadline: new Date(Date.now() - 60_000) });
    const ids = await feedIds(m.owner!.jar, "&view=all");
    for (const r of [draft, held, deleted, late]) expect(ids).not.toContain(r.publicId);
    for (const r of [draft, held, deleted]) expect((await detail(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await detail(m.owner!.jar, "RFQ-nope")).status).toBe(404);
  });

  it("closed RFQ: 404 for a company that never quoted; visible (locked rfq_not_open) with its response to one that did", async () => {
    const r = await makeRfq({ status: "closed" });
    const quoted = await supplierCo("verified");
    const q = await member(quoted.id, "viewer");
    await quote(r.id, quoted.id, "not_selected");
    expect((await detail(m.owner!.jar, r.publicId)).status).toBe(404);
    const res = await detail(q.jar, r.publicId);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "closed",
      responseStatus: "not_selected",
      quotable: false,
      quoteLock: { reason: "rfq_not_open" },
    });
    // The feed lists open RFQs only; a saved closed-but-quoted RFQ shows in the saved list.
    expect(await feedIds(q.jar, "&view=all")).not.toContain(r.publicId);
    const o = await member(quoted.id, "owner");
    expect((await save(o.jar, r.publicId)).status).toBe(200);
    expect(await feedIds(o.jar, "&saved=true")).toEqual([r.publicId]);
  });

  it("a draft quotation does not make a closed RFQ visible (a draft is not a quote)", async () => {
    const r = await makeRfq({ status: "awarded" });
    const d = await supplierCo("verified");
    const u = await member(d.id, "owner");
    await quote(r.id, d.id, "draft", { quantity: null, unit: null, unitPriceMinor: null, totalMinor: null, validUntil: null });
    expect((await detail(u.jar, r.publicId)).status).toBe(404);
  });
});

describe("BR-RFQ-13 buyer summary without contact", () => {
  it("no buyer name, people, email, phone, address, website or ids in any field of the card or the detail", async () => {
    await db.buyerCompany.update({ where: { id: buyer.id }, data: { website: `https://buyer-${RUN}.example.test`, address: `${RUN} Hafenstrasse 1` } });
    const r = await makeRfq();
    await quote(r.id, sup.id, "submitted");
    const forbiddenValues = [
      buyer.name,
      buyer.publicId,
      buyer.id,
      buyer.contactName!,
      buyer.contactPhone!,
      buyer.contactEmail!,
      buyer.city!,
      `buyer-${RUN}.example.test`,
      `${RUN} Hafenstrasse`,
      buyerOwner.id,
      buyerOwner.email,
      `Buyer srfq-own-${RUN.slice(0, 6)}`,
    ].filter(Boolean);
    for (const flag of [false, true]) {
      await withFlag("FF_RFQ_FEED_RULES", flag, async () => {
        const list = await json(await feed(m.owner!.jar, "&view=all"));
        const card = (list.items as Json[]).find((i) => i.id === r.publicId)!;
        const one = await json(await detail(m.owner!.jar, r.publicId));
        for (const body of [card, one]) {
          const text = JSON.stringify(body);
          for (const v of forbiddenValues) expect(text, `${v} leaked (flag ${flag})`).not.toContain(v);
          expect(Object.keys(body.buyer).sort()).toEqual(
            body === one ? ["businessType", "country", "emailVerified", "memberSince"] : ["businessType", "country", "emailVerified"],
          );
          expect(body.buyer).toMatchObject({ country: "DE", businessType: "importer", emailVerified: flag ? true : null });
        }
        expect(one.buyer.memberSince).toBe(new Date().getUTCFullYear());
      });
    }
  });
});

describe("SRFQ-01 view=matching|all (BR-RFQ-02, FF_RFQ_FEED_RULES / B-72)", () => {
  it("flag off: exact category; flag on: sub-categories of a main category match too", async () => {
    const exact = await makeRfq({ categoryId: catRoot.id });
    const child = await makeRfq({ categoryId: catChild.id });
    const other = await makeRfq({ categoryId: catOther.id });
    const none = await makeRfq({ categoryId: null });
    await withFlag("FF_RFQ_FEED_RULES", false, async () => {
      const matching = await feedIds(m.owner!.jar);
      expect(matching).toContain(exact.publicId);
      for (const r of [child, other, none]) expect(matching).not.toContain(r.publicId);
      const all = await json(await feed(m.owner!.jar, "&view=all"));
      const byId = new Map((all.items as Json[]).map((i) => [i.id, i]));
      for (const r of [exact, child, other, none]) expect(byId.has(r.publicId)).toBe(true);
      expect(byId.get(exact.publicId)!.matching).toBe(true);
      expect(byId.get(child.publicId)!.matching).toBe(false);
    });
    await withFlag("FF_RFQ_FEED_RULES", true, async () => {
      const matching = await feedIds(m.owner!.jar);
      expect(matching).toContain(exact.publicId);
      expect(matching).toContain(child.publicId);
      expect(matching).not.toContain(other.publicId);
      const card = await json(await detail(m.owner!.jar, child.publicId));
      expect(card.matching).toBe(true);
    });
  });
});

describe("SRFQ-01 filters (05 §8), sort and paging", () => {
  it("category subtree, destination, buyer country, quantity, deadline, posted, certifications, q, responseStatus", async () => {
    const tag = token();
    const t = (s: string) => `Feed ${RUN} ${tag} ${s}`;
    const a = await makeRfq({ title: t("a"), categoryId: catChild.id, destinationCountry: "US", quantity: 500, certificationsRequired: ["GOTS", "BSCI"], deadline: new Date(Date.now() + 2 * DAY), publishedAt: new Date(Date.now() - 1 * DAY) });
    const b = await makeRfq({ title: t("b"), categoryId: catOther.id, buyerCompanyId: buyerUS.id, quantity: 5000, certificationsRequired: ["GOTS"], deadline: new Date(Date.now() + 20 * DAY), publishedAt: new Date(Date.now() - 10 * DAY) });
    const c = await makeRfq({ title: t("c"), categoryId: catRoot.id, quantity: 50, deadline: new Date(Date.now() + 5 * DAY), publishedAt: new Date(Date.now() - 3 * DAY) });
    const q = `&view=all&q=${encodeURIComponent(tag)}`;
    const ids = (extra: string) =>
      call(feedRoute.GET, `/api/v1/supplier/rfqs?${q.slice(1)}${extra}`, { jar: m.owner!.jar }).then(async (res) => {
        expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
        return ((await json(res)).items as Json[]).map((i) => i.id as string).sort();
      });
    const sorted = (...rs: { publicId: string }[]) => rs.map((r) => r.publicId).sort();
    expect(await ids("")).toEqual(sorted(a, b, c));
    expect(await ids(`&category=${catRoot.slug}`)).toEqual(sorted(a, c));
    expect(await ids(`&category=${catChild.id}`)).toEqual(sorted(a));
    expect((await call(feedRoute.GET, `/api/v1/supplier/rfqs?category=no-such-${tag}`, { jar: m.owner!.jar })).status).toBe(422);
    expect(await ids("&destinationCountry=US")).toEqual(sorted(a));
    expect(await ids("&buyerCountry=US")).toEqual(sorted(b));
    expect(await ids("&buyerCountry=US&buyerCountry=DE")).toEqual(sorted(a, b, c));
    expect(await ids("&quantityMin=100&quantityMax=1000")).toEqual(sorted(a));
    expect(await ids(`&deadlineBefore=${new Date(Date.now() + 6 * DAY).toISOString().slice(0, 10)}`)).toEqual(sorted(a, c));
    expect(await ids(`&postedAfter=${new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10)}`)).toEqual(sorted(a, c));
    expect(await ids("&certifications=GOTS")).toEqual(sorted(a, b));
    expect(await ids("&certifications=GOTS&certifications=BSCI")).toEqual(sorted(a));
    const byId = await call(feedRoute.GET, `/api/v1/supplier/rfqs?view=all&q=${b.publicId.toLowerCase()}`, { jar: m.owner!.jar });
    expect(((await json(byId)).items as Json[]).map((i) => i.id)).toEqual([b.publicId]);

    // Sort and cursor paging.
    const dl = await json(await call(feedRoute.GET, `/api/v1/supplier/rfqs?${q.slice(1)}&sort=deadline_asc`, { jar: m.owner!.jar }));
    expect((dl.items as Json[]).map((i) => i.id)).toEqual([a.publicId, c.publicId, b.publicId]);
    const p1 = await json(await call(feedRoute.GET, `/api/v1/supplier/rfqs?${q.slice(1)}&limit=2`, { jar: m.owner!.jar }));
    expect((p1.items as Json[]).map((i) => i.id)).toEqual([a.publicId, c.publicId]);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await json(
      await call(feedRoute.GET, `/api/v1/supplier/rfqs?${q.slice(1)}&limit=2&cursor=${p1.nextCursor}`, { jar: m.owner!.jar }),
    );
    expect((p2.items as Json[]).map((i) => i.id)).toEqual([b.publicId]);
    expect(p2.nextCursor).toBeNull();

    // responseStatus filter (per company).
    await quote(a.id, sup.id, "submitted");
    expect(await ids("&responseStatus=quoted")).toEqual(sorted(a));
    expect(await ids("&responseStatus=not_responded")).toEqual(sorted(b, c));
    expect(await ids("&responseStatus=quoted&responseStatus=not_responded")).toEqual(sorted(a, b, c));
    expect((await call(feedRoute.GET, `/api/v1/supplier/rfqs?responseStatus=maybe`, { jar: m.owner!.jar })).status).toBe(422);
  });
});

describe("SRFQ-01/02 per-supplier response status (05 §8 + rejected / expired / withdrawn)", () => {
  it("maps the company's latest head quotation; other companies' quotes do not count; quoteCount counts non-drafts", async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["draft", { quantity: null, unit: null, unitPriceMinor: null, totalMinor: null, validUntil: null }, "draft_quote"],
      ["submitted", {}, "quoted"],
      ["revised", {}, "quoted"],
      ["submitted", { shortlisted: true, shortlistedAt: new Date() }, "shortlisted"],
      ["revision_requested", {}, "revision_requested"],
      ["accepted", {}, "accepted"],
      ["not_selected", {}, "not_selected"],
      ["rejected", {}, "rejected"],
      ["withdrawn", {}, "withdrawn"],
      ["expired", {}, "expired"],
      ["submitted", { validUntil: new Date(Date.now() - 3 * DAY) }, "expired"],
    ];
    const other = await supplierCo("verified");
    for (const [status, extra, expected] of cases) {
      const r = await makeRfq({ status: "quotes_received" });
      await quote(r.id, other.id, "submitted");
      await quote(r.id, sup.id, status, extra);
      const body = await json(await detail(m.viewer!.jar, r.publicId));
      expect(body.responseStatus, `${status} ${JSON.stringify(extra)}`).toBe(expected);
      expect(body.myQuotation).toMatchObject({ version: 1 });
      expect(body.quoteCount).toBe(status === "draft" ? 1 : 2);
    }
    const fresh = await makeRfq();
    await quote(fresh.id, other.id, "submitted");
    expect(await json(await detail(m.viewer!.jar, fresh.publicId))).toMatchObject({ responseStatus: "not_responded", myQuotation: null });
  });

  it("the newest quotation wins when a company has several (FF_RFQ_LIMITS off)", async () => {
    const r = await makeRfq();
    await quote(r.id, sup.id, "withdrawn", { createdAt: new Date(Date.now() - DAY) });
    const latest = await quote(r.id, sup.id, "submitted");
    const body = await json(await detail(m.owner!.jar, r.publicId));
    expect(body).toMatchObject({ responseStatus: "quoted", myQuotation: { id: latest.publicId, status: "submitted" } });
  });

  it("deadline passed on a live RFQ the company quoted: visible, locked deadline_passed, status reads expired", async () => {
    const r = await makeRfq({ deadline: new Date(Date.now() - 60_000) });
    await quote(r.id, sup.id, "submitted");
    expect(await json(await detail(m.owner!.jar, r.publicId))).toMatchObject({
      status: "expired",
      quotable: false,
      quoteLock: { reason: "deadline_passed" },
    });
  });
});

describe("SRFQ-03/04 save (per user)", () => {
  it("save → saved list for that user only; repeat is a no-op without audit; unsave; audit rows rfq.saved / rfq.unsaved", async () => {
    const r = await makeRfq();
    const s1 = await save(m.sales!.jar, r.publicId);
    expect(s1.status).toBe(200);
    expect(await json(s1)).toEqual({ rfqId: r.publicId, saved: true });
    expect((await save(m.sales!.jar, r.publicId)).status).toBe(200);
    expect(await feedIds(m.sales!.jar, "&saved=true")).toContain(r.publicId);
    expect(await feedIds(m.owner!.jar, "&saved=true")).not.toContain(r.publicId);
    const card = (await json(await detail(m.sales!.jar, r.publicId))) as Json;
    expect(card.saved).toBe(true);
    expect((await json(await detail(m.owner!.jar, r.publicId))).saved).toBe(false);

    const rows = await audits(r.id);
    expect(rows.map((a) => a.action)).toEqual(["rfq.saved"]);
    expect(rows[0]).toMatchObject({ actorId: m.sales!.id, entityPublicId: r.publicId });

    const u1 = await unsave(m.sales!.jar, r.publicId);
    expect(await json(u1)).toEqual({ rfqId: r.publicId, saved: false });
    expect(await json(await unsave(m.sales!.jar, r.publicId))).toEqual({ rfqId: r.publicId, saved: false });
    expect((await audits(r.id)).map((a) => a.action)).toEqual(["rfq.saved", "rfq.unsaved"]);
    expect(await db.savedItem.count({ where: { itemType: "rfq", itemId: r.id } })).toBe(0);
  });

  it("an RFQ the company can no longer see is 404 on unsave and drops out of the saved list", async () => {
    const r = await makeRfq();
    await save(m.manager!.jar, r.publicId);
    await db.rfq.update({ where: { id: r.id }, data: { heldAt: new Date() } });
    expect(await feedIds(m.manager!.jar, "&saved=true")).not.toContain(r.publicId);
    expect((await unsave(m.manager!.jar, r.publicId)).status).toBe(404);
  });
});

describe("SRFQ-05/06 Not interested (B-72)", () => {
  it("flag off: hides for the marking user only, scope user, audited once; dismissed=true is 422; undo is 404", async () => {
    await withFlag("FF_RFQ_FEED_RULES", false, async () => {
      const r = await makeRfq();
      const res = await dismiss(m.sales!.jar, r.publicId);
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ rfqId: r.publicId, dismissed: true, scope: "user" });
      expect(await json(await dismiss(m.sales!.jar, r.publicId))).toMatchObject({ dismissed: true });
      expect(await feedIds(m.sales!.jar, "&view=all")).not.toContain(r.publicId);
      expect(await feedIds(m.owner!.jar, "&view=all")).toContain(r.publicId);
      expect((await json(await detail(m.sales!.jar, r.publicId))).dismissed).toBe(true);
      expect((await json(await detail(m.owner!.jar, r.publicId))).dismissed).toBe(false);
      expect((await feed(m.sales!.jar, "&dismissed=true")).status).toBe(422);
      expect((await undo(m.sales!.jar, r.publicId)).status).toBe(404);
      const rows = await audits(r.id);
      expect(rows.map((a) => a.action)).toEqual(["rfq.dismissed"]);
      expect(rows[0]!.actorId).toBe(m.sales!.id);
      // Dismissing changes nothing on the RFQ.
      expect((await db.rfq.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("published");
    });
  });

  it("flag on: hides for the whole company, dismissed=true lists it, a colleague undoes it (audited), repeat undo is a no-op", async () => {
    await withFlag("FF_RFQ_FEED_RULES", true, async () => {
      const r = await makeRfq();
      expect(await json(await dismiss(m.sales!.jar, r.publicId))).toEqual({ rfqId: r.publicId, dismissed: true, scope: "company" });
      // Another member of the same company: already dismissed for the company → no-op, no second row.
      expect(await json(await dismiss(m.manager!.jar, r.publicId))).toMatchObject({ dismissed: true });
      expect(await db.rfqDismissal.count({ where: { rfqId: r.id } })).toBe(1);
      expect(await feedIds(m.owner!.jar, "&view=all")).not.toContain(r.publicId);
      const hidden = await feedIds(m.viewer!.jar, "&dismissed=true");
      expect(hidden).toContain(r.publicId);
      // Only dismissed RFQs (earlier tests' per-user dismissals of this company count company-wide while on).
      for (const id of hidden) {
        expect(await db.rfqDismissal.count({ where: { supplierId: sup.id, rfq: { publicId: id } } }), id).toBeGreaterThan(0);
      }
      // Another company is unaffected.
      const otherCo = await supplierCo("verified");
      const o = await member(otherCo.id, "owner");
      expect(await feedIds(o.jar, "&view=all")).toContain(r.publicId);
      expect((await undo(o.jar, r.publicId)).status).toBe(200);
      expect(await db.rfqDismissal.count({ where: { rfqId: r.id } })).toBe(1);

      const u = await undo(m.owner!.jar, r.publicId);
      expect(u.status).toBe(200);
      expect(await json(u)).toEqual({ rfqId: r.publicId, dismissed: false, scope: "company" });
      expect(await json(await undo(m.owner!.jar, r.publicId))).toMatchObject({ dismissed: false });
      expect(await feedIds(m.sales!.jar, "&view=all")).toContain(r.publicId);
      expect((await audits(r.id)).map((a) => [a.action, a.actorId])).toEqual([
        ["rfq.dismissed", m.sales!.id],
        ["rfq.dismissal_undone", m.owner!.id],
      ]);
      // Viewer / logistics / finance cannot undo.
      expect((await undo(m.viewer!.jar, r.publicId)).status).toBe(403);
    });
  });

  it("a user dismissal made while the flag was off hides the RFQ company-wide once the flag is on", async () => {
    const r = await makeRfq();
    await withFlag("FF_RFQ_FEED_RULES", false, async () => {
      await dismiss(m.manager!.jar, r.publicId);
    });
    await withFlag("FF_RFQ_FEED_RULES", true, async () => {
      expect(await feedIds(m.owner!.jar, "&view=all")).not.toContain(r.publicId);
    });
  });
});

describe("permission matrix, IDOR, impersonation", () => {
  it("view: owner / manager / sales / logistics / viewer 200; finance, buyers, staff 403; anonymous 401", async () => {
    const r = await makeRfq();
    for (const role of ["owner", "manager", "sales", "logistics", "viewer"] as const) {
      expect((await feed(m[role]!.jar, "&view=all")).status, role).toBe(200);
      expect((await detail(m[role]!.jar, r.publicId)).status, role).toBe(200);
    }
    const staff = await staffWith2fa(["operations"], `srfq-${RUN.slice(0, 6)}`);
    for (const jar of [m.finance!.jar, buyerOwner.jar, staff.jar]) {
      expect((await feed(jar)).status).toBe(403);
      expect((await detail(jar, r.publicId)).status).toBe(403);
    }
    expect((await call(feedRoute.GET, "/api/v1/supplier/rfqs")).status).toBe(401);
  });

  it("write: owner / manager / sales 200; logistics, viewer, finance, buyers 403; no audit rows from refused calls", async () => {
    const r = await makeRfq();
    for (const role of ["owner", "manager", "sales"] as const) {
      expect((await save(m[role]!.jar, r.publicId)).status, role).toBe(200);
      expect((await unsave(m[role]!.jar, r.publicId)).status, role).toBe(200);
    }
    for (const role of ["logistics", "viewer", "finance"] as const) {
      expect((await save(m[role]!.jar, r.publicId)).status, role).toBe(403);
      expect((await unsave(m[role]!.jar, r.publicId)).status, role).toBe(403);
      expect((await dismiss(m[role]!.jar, r.publicId)).status, role).toBe(403);
    }
    expect((await save(buyerOwner.jar, r.publicId)).status).toBe(403);
    expect((await audits(r.id)).filter((a) => a.action === "rfq.dismissed")).toHaveLength(0);
  });

  it("IDOR: another company's invite-only RFQ id is 404 on every op; another user's saved row is untouched", async () => {
    const otherCo = await supplierCo("verified");
    const r = await makeRfq({ visibility: "invited", invite: [otherCo.id] });
    expect((await detail(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await save(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await unsave(m.owner!.jar, r.publicId)).status).toBe(404);
    expect((await dismiss(m.owner!.jar, r.publicId)).status).toBe(404);
    await withFlag("FF_RFQ_FEED_RULES", true, async () => {
      expect((await undo(m.owner!.jar, r.publicId)).status).toBe(404);
    });
    const open = await makeRfq();
    await save(m.sales!.jar, open.publicId);
    await unsave(m.owner!.jar, open.publicId);
    expect(await db.savedItem.count({ where: { userId: m.sales!.id, itemType: "rfq", itemId: open.id } })).toBe(1);
    expect(await audits(r.id)).toHaveLength(0);
  });

  it("impersonation: reads work, every write is 403 impersonation_read_only", async () => {
    const r = await makeRfq();
    const sa = await staffWith2fa(["super_admin"], `srfq-sa-${RUN.slice(0, 6)}`);
    const target = await member(sup.id, "owner");
    const started = await call(startImp, "/api/v1/admin/impersonation", {
      jar: sa.jar,
      body: { targetUserId: target.id, reason: "Fictional support case 42" },
    });
    expect(started.status).toBe(201);
    expect((await detail(sa.jar, r.publicId)).status).toBe(200);
    for (const res of [await save(sa.jar, r.publicId), await dismiss(sa.jar, r.publicId)]) {
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("impersonation_read_only");
    }
    expect(await audits(r.id)).toHaveLength(0);
  });
});

describe("SUP-05 dashboard KPI openMatchingRfqs = the SRFQ-01 matching feed (UX-4, M3 UX review)", () => {
  it("counts what view=matching lists: visible, open, before the deadline, not hidden, in a main category; not invites elsewhere", async () => {
    const cat = await category();
    const other = await category();
    const co = await supplierCo("verified", { mainCategories: [cat.id] });
    const owner = await member(co.id, "owner");
    const finance = await member(co.id, "finance");
    const listed = [await makeRfq({ categoryId: cat.id }), await makeRfq({ categoryId: cat.id, status: "quotes_received" })];
    const quoted = await makeRfq({ categoryId: cat.id });
    await quote(quoted.id, co.id, "submitted");
    listed.push(quoted); // quoted RFQs stay in the feed (response status "Quoted")
    const hidden = await makeRfq({ categoryId: cat.id });
    expect((await dismiss(owner.jar, hidden.publicId)).status).toBe(200);
    await makeRfq({ categoryId: cat.id, deadline: new Date(Date.now() - DAY) }); // past its deadline
    await makeRfq({ categoryId: cat.id, status: "awarded" }); // closed
    await makeRfq({ categoryId: cat.id, visibility: "exporters_only" }); // not visible to a Verified company
    await makeRfq({ categoryId: other.id, invite: [co.id] }); // invited, but not in a main category (the old KPI counted it)
    await makeRfq({ categoryId: other.id }); // other category

    const feedRes = await call(feedRoute.GET, "/api/v1/supplier/rfqs?view=matching&limit=50", { jar: owner.jar });
    expect(feedRes.status).toBe(200);
    const feedItems = ((await json(feedRes)).items as Json[]).map((i) => i.id as string).sort();
    expect(feedItems).toEqual(listed.map((r) => r.publicId).sort());

    const dash = await call(dashboardGet, "/api/v1/supplier/dashboard", { jar: owner.jar });
    expect(dash.status).toBe(200);
    expect((await json(dash)).kpis.openMatchingRfqs).toBe(listed.length);

    // Finance has no supplier.rfqs.view, so it has no feed: the KPI is 0 (not the company's invites).
    const fin = await call(dashboardGet, "/api/v1/supplier/dashboard", { jar: finance.jar });
    expect(fin.status).toBe(200);
    expect((await json(fin)).kpis.openMatchingRfqs).toBe(0);
  });
});
