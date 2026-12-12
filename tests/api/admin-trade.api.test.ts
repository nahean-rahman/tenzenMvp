// T3-16 ATRD-01…14 trade monitoring (WF-067) against the real route handlers and PostgreSQL: the staff role matrix per
// operation (ROLES_AND_PERMISSIONS: admin.trade.view = Super Admin, Verification, Moderator, Operations, Disputes,
// Support; admin.trade.flag = Super Admin, Moderator, Operations; admin.trade.manage = Super Admin, Operations; Finance
// none), 2FA-missing staff refused, the signals (unanswered_48h, zero_quotes_72h, flagged; seeded INQ-3310 / RFQ-8828),
// filters, search, paging, flag / clear flag, assign (invalid_assignee), notes, remove RFQ → Removed per
// FF_RFQ_CLOSE_RULES, audit rows, FF_TRADE_ESCALATION (ATRD-08) and FF_TRADE_HOLD (ATRD-13/14) off → 404 and on, and the
// held-message consistency (INQ-05 aligned with SINQ-04: a held message applies nothing until Release delivers it).
// Fixtures carry a 16-letter random token and every list assertion is scoped by it: order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MembershipRole, StaffRole } from "@tenzen/shared";
import { GET as listInq } from "../../apps/web/src/app/api/v1/admin/inquiries/route";
import { GET as getInq } from "../../apps/web/src/app/api/v1/admin/inquiries/[inquiryId]/route";
import { GET as listRfq } from "../../apps/web/src/app/api/v1/admin/rfqs/route";
import { GET as getRfq } from "../../apps/web/src/app/api/v1/admin/rfqs/[rfqId]/route";
import { POST as removeRfq } from "../../apps/web/src/app/api/v1/admin/rfqs/[rfqId]/remove/route";
import { GET as listQt } from "../../apps/web/src/app/api/v1/admin/quotations/route";
import { GET as getQt } from "../../apps/web/src/app/api/v1/admin/quotations/[quotationId]/route";
import { POST as flagRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/flags/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/flags/[flagId]/clear/route";
import { POST as escalateRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/escalate/route";
import { POST as assignRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/assign/route";
import { POST as notesRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/notes/route";
import { POST as releaseRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/release/route";
import { POST as closeHeldRoute } from "../../apps/web/src/app/api/v1/admin/trade/[entityType]/[entityId]/close-held/route";
import { POST as buyerPost } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/messages/route";
import { POST as supplierPost } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/messages/route";
import { GET as supplierDetail } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/route";
import { POST as supQtPost } from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/messages/route";
import { GET as buyQtMessages } from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/messages/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, db, json, type Jar, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { category, product, supplier } from "./_catalog";
import { withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { auditActions, staffWith2fa, staffWithout2fa } from "./_staff";
import { uid } from "../../packages/db/seed/helpers";
import { runSeed } from "./db/_helpers";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const HOUR = 3_600_000;
type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
const VIEW_ROLES: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "disputes", "support"];

const staff: Partial<Record<StaffRole, Staff>> = {};
let no2fa: Awaited<ReturnType<typeof staffWithout2fa>>;

beforeAll(async () => {
  // The real seed (idempotent) for the seeded signal rows INQ-3310 / RFQ-8828.
  runSeed();
  for (const r of [...VIEW_ROLES, "finance"] as StaffRole[]) staff[r] = await staffWith2fa([r], `trade-${r}`);
  no2fa = await staffWithout2fa(["operations"], "trade-no2fa");
}, 240_000);
const S = (r: StaffRole) => staff[r]!;

// ---- fixtures -----------------------------------------------------------------------------------------------------

async function world() {
  const T = token();
  const cat = await category({ name: `Cat ${T}` });
  const sup = await supplier({ legalName: `Supplier ${T} Ltd (fictional)`, mainCategories: [cat.id] });
  const prod = await product(sup.id, cat.id, { name: `Tote ${T}` });
  const company = await makeBuyerCompany(T);
  const owner = await buyerMemberOf(company.id, "owner", `own-${T.slice(0, 6)}`);
  const sales = await memberOf(sup.id, "sales" as MembershipRole, `sales-${T.slice(0, 6)}`);
  return { T, cat, sup, prod, company, owner, sales };
}
type World = Awaited<ReturnType<typeof world>>;

async function makeInquiry(w: World, o: { status?: string; createdAt?: Date; firstRepliedAt?: Date | null; heldAt?: Date | null } = {}) {
  const id = randomUUID();
  const created = o.createdAt ?? new Date(Date.now() - 60_000);
  const inq = await db.inquiry.create({
    data: {
      id,
      buyerCompanyId: w.company.id,
      supplierId: w.sup.id,
      productId: w.prod.id,
      createdById: w.owner.id,
      quantity: 500,
      unit: "pcs",
      status: (o.status ?? "sent") as never,
      lastMessageAt: created,
      firstRepliedAt: o.firstRepliedAt ?? null,
      createdAt: created,
    },
  });
  await db.message.create({
    data: { id: randomUUID(), threadType: "inquiry", threadId: id, senderId: w.owner.id, body: `First ${w.T}`, attachmentFileIds: [], createdAt: created },
  });
  return inq;
}

async function makeRfq(w: World, o: { status?: string; publishedAt?: Date; deadline?: Date; quoteCount?: number; visibility?: string } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.company.id,
      createdById: w.owner.id,
      title: `Jute bags ${w.T} ${token()}`,
      description: "Natural jute, 40 x 35 cm",
      categoryId: w.cat.id,
      quantity: 1000,
      unit: "pcs",
      currency: "USD",
      destinationCountry: "DE",
      deadline: o.deadline ?? new Date("2099-06-30T00:00:00Z"),
      status: (o.status ?? "published") as never,
      visibility: (o.visibility ?? "all_verified") as never,
      publishedAt: o.publishedAt ?? new Date(),
      quoteCount: o.quoteCount ?? 0,
    },
  });
}

async function makeQuotation(w: World, o: { rfqId?: string | null; inquiryId?: string | null; status?: string } = {}) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: w.sup.id,
      buyerCompanyId: w.company.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 1000,
      unit: "pcs",
      unitPriceMinor: 250n,
      totalMinor: 250_000n,
      currency: "USD",
      validUntil: new Date("2099-12-31"),
      status: (o.status ?? "submitted") as never,
      submittedAt: o.status === "draft" ? null : new Date(),
    },
  });
}

/** An open D-09 rule hit holding `target` (FF_TRADE_HOLD mark written directly, as INQ-01 / RFQ-03 / INQ-05 do). */
async function holdHit(targetType: "inquiry" | "rfq" | "message", targetId: string) {
  return db.flagHit.create({
    data: { targetType, targetId, ruleId: null, reasonCode: null, action: "hold", severity: "high", reason: `Hold rule ${token()}`, status: "open" },
  });
}

const ids = (r: Json) => (r.items as { id: string }[]).map((i) => i.id);
const list = async (h: typeof listInq, base: string, jar: Jar, q: string) => call(h, `${base}?${q}`, { jar });
const tp = (type: string, id: string, extra: Record<string, string> = {}) => ({ entityType: type, entityId: id, ...extra });
const post = (h: typeof flagRoute, jar: Jar, path: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, path, { jar, method: "POST", params, body: body ?? {}, headers });
const flagPath = (type: string, id: string) => `/api/v1/admin/trade/${type}/${id}/flags`;
const notesOf = (userId: string, type?: string) => db.notification.findMany({ where: { userId, ...(type ? { type } : {}) } });

// ---- role matrix --------------------------------------------------------------------------------------------------

describe("ATRD role matrix and staff session rules", () => {
  it("reads (ATRD-01…06): guest 401, buyer 403, Finance 403, staff without 2FA 403; six view roles 200", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const rfq = await makeRfq(w);
    const qt = await makeQuotation(w, { rfqId: rfq.id });
    const reads: [typeof listInq, string, Record<string, string>][] = [
      [listInq, "/api/v1/admin/inquiries", {}],
      [getInq, `/api/v1/admin/inquiries/${inq.publicId}`, { inquiryId: inq.publicId }],
      [listRfq, "/api/v1/admin/rfqs", {}],
      [getRfq, `/api/v1/admin/rfqs/${rfq.publicId}`, { rfqId: rfq.publicId }],
      [listQt, "/api/v1/admin/quotations", {}],
      [getQt, `/api/v1/admin/quotations/${qt.publicId}`, { quotationId: qt.publicId }],
    ];
    for (const [h, path, params] of reads) {
      expect((await call(h, path, { params })).status, path).toBe(401);
      expect((await call(h, path, { params, jar: w.owner.jar })).status, path).toBe(403);
      expect((await call(h, path, { params, jar: w.sales.jar })).status, path).toBe(403);
      expect((await call(h, path, { params, jar: S("finance").jar })).status, path).toBe(403);
      const r = await call(h, path, { params, jar: no2fa.jar });
      expect(r.status, path).toBe(403);
      expect((await json(r)).error.details.reason).toBe("two_factor_required");
      for (const role of VIEW_ROLES) expect((await call(h, path, { params, jar: S(role).jar })).status, `${role} ${path}`).toBe(200);
    }
  });

  it("writes: flag / clear = super_admin, moderator, operations; assign, notes, remove = super_admin, operations", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const flagP = tp("inquiries", inq.publicId);
    for (const role of ["verification", "disputes", "support", "finance"] as StaffRole[]) {
      expect((await post(flagRoute, S(role).jar, flagPath("inquiries", inq.publicId), flagP, { reason: "spam" })).status, role).toBe(403);
    }
    expect((await post(flagRoute, no2fa.jar, flagPath("inquiries", inq.publicId), flagP, { reason: "spam" })).status).toBe(403);
    expect((await post(flagRoute, w.owner.jar, flagPath("inquiries", inq.publicId), flagP, { reason: "spam" })).status).toBe(403);
    const flagIds: string[] = [];
    for (const role of ["super_admin", "moderator", "operations"] as StaffRole[]) {
      const r = await post(flagRoute, S(role).jar, flagPath("inquiries", inq.publicId), flagP, { reason: "abusive" });
      expect(r.status, role).toBe(201);
      flagIds.push((await json(r)).id);
    }
    for (const [i, role] of (["super_admin", "moderator", "operations"] as StaffRole[]).entries()) {
      const id = flagIds[i]!;
      const path = `${flagPath("inquiries", inq.publicId)}/${id}/clear`;
      expect((await post(clearRoute, S("support").jar, path, { ...flagP, flagId: id })).status).toBe(403);
      expect((await post(clearRoute, S(role).jar, path, { ...flagP, flagId: id })).status, role).toBe(200);
    }

    const manage: [typeof flagRoute, string, unknown][] = [
      [assignRoute, `/api/v1/admin/trade/inquiries/${inq.publicId}/assign`, { assigneeUserId: null }],
      [notesRoute, `/api/v1/admin/trade/inquiries/${inq.publicId}/notes`, { body: `Watching ${w.T}` }],
    ];
    for (const [h, path, body] of manage) {
      for (const role of ["moderator", "verification", "disputes", "support", "finance"] as StaffRole[]) {
        expect((await post(h, S(role).jar, path, flagP, body)).status, `${role} ${path}`).toBe(403);
      }
      for (const role of ["super_admin", "operations"] as StaffRole[]) {
        expect([200, 201], `${role} ${path}`).toContain((await post(h, S(role).jar, path, flagP, body)).status);
      }
    }
    const rfq = await makeRfq(w);
    const rp = `/api/v1/admin/rfqs/${rfq.publicId}/remove`;
    expect((await post(removeRfq, S("moderator").jar, rp, { rfqId: rfq.publicId }, { reason: "Policy violation" })).status).toBe(403);
    expect((await post(removeRfq, S("finance").jar, rp, { rfqId: rfq.publicId }, { reason: "Policy violation" })).status).toBe(403);
    expect((await post(removeRfq, S("super_admin").jar, rp, { rfqId: rfq.publicId }, { reason: "Policy violation" })).status).toBe(200);
  });

  it("detail actions follow the caller's keys (moderator flags only; operations manages); finance has no console read", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const get = async (role: StaffRole) =>
      (await json(await call(getInq, `/api/v1/admin/inquiries/${inq.publicId}`, { jar: S(role).jar, params: { inquiryId: inq.publicId } }))).actions;
    expect(await get("moderator")).toEqual({ flag: true, clearFlag: false, assign: false, note: false, escalate: false, remove: false, release: false, closeHeld: false, releaseMessages: false });
    // B-75 approved (FF_TRADE_ESCALATION on): operations may escalate. Off branch kept: production keeps the flag off.
    expect(await get("operations")).toMatchObject({ flag: true, assign: true, note: true, escalate: true, release: false });
    await withFlag("FF_TRADE_ESCALATION", false, async () => {
      expect(await get("operations")).toMatchObject({ flag: true, assign: true, note: true, escalate: false, release: false });
    });
    expect(await get("support")).toMatchObject({ flag: false, assign: false, note: false });
  });
});

// ---- lists, signals, filters --------------------------------------------------------------------------------------

describe("ATRD-01 / 03 / 05 lists, signals and filters", () => {
  it("seeded rows: INQ-3310 is unanswered_48h + flagged (assigned, with a note); RFQ-8828 is zero_quotes_72h", async () => {
    const jar = S("support").jar;
    // Find the seeded rows by their stable uuid, not their public id: the API test run shares one database, and
    // when files that create inquiries / RFQs run before the first runSeed(), the database issues INQ-3310 /
    // RFQ-8828 to those test rows (the counters start below them) and the seed correctly renumbers its own rows.
    const INQ = (await db.inquiry.findUniqueOrThrow({ where: { id: uid("INQ-3310") }, select: { publicId: true } })).publicId;
    const RFQ = (await db.rfq.findUniqueOrThrow({ where: { id: uid("RFQ-8828") }, select: { publicId: true } })).publicId;
    const inq = await json(await list(listInq, "/api/v1/admin/inquiries", jar, `q=${INQ}`));
    const row = (inq.items as Json[]).find((i) => i.id === INQ)!;
    expect(row.signals).toEqual(expect.arrayContaining(["unanswered_48h", "flagged"]));
    expect(row.openFlagCount).toBeGreaterThanOrEqual(1);
    expect(row.case.assignee).not.toBeNull();
    expect(row.heldAt).toBeNull();
    const d = await json(await call(getInq, `/api/v1/admin/inquiries/${INQ}`, { jar, params: { inquiryId: INQ } }));
    expect(d.flags.some((f: Json) => f.source === "staff" && f.reason === "off_platform_payment" && f.status === "open")).toBe(true);
    expect(d.notes.length).toBeGreaterThanOrEqual(1);
    const rfq = await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `q=${RFQ}`));
    expect((rfq.items as Json[]).find((i) => i.id === RFQ)!.signals).toContain("zero_quotes_72h");
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `signal=zero_quotes_72h&limit=100&q=${RFQ}`)))).toContain(RFQ);
  });

  it("inquiries: unanswered_48h only past 48 h without a supplier reply; flagged by staff flag or a message hit; filters, sort, paging", async () => {
    const w = await world();
    const jar = S("operations").jar;
    const old = await makeInquiry(w, { createdAt: new Date(Date.now() - 50 * HOUR) });
    const fresh = await makeInquiry(w, { createdAt: new Date(Date.now() - 2 * HOUR) });
    const answered = await makeInquiry(w, { status: "replied", createdAt: new Date(Date.now() - 60 * HOUR), firstRepliedAt: new Date(Date.now() - 59 * HOUR) });
    const closed = await makeInquiry(w, { status: "closed", createdAt: new Date(Date.now() - 70 * HOUR) });
    // A message rule hit on one inquiry's message flags the inquiry.
    const msg = await db.message.findFirstOrThrow({ where: { threadId: fresh.id } });
    await db.flagHit.create({ data: { targetType: "message", targetId: msg.id, ruleId: null, action: "flag", reason: "Contact sharing", status: "open" } });
    // Internal notes never count.
    await db.message.create({ data: { id: randomUUID(), threadType: "inquiry", threadId: fresh.id, senderId: w.sales.id, body: `secret ${w.T}`, isInternal: true, attachmentFileIds: [] } });

    const q = `q=${w.T}`;
    const all = await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&limit=100`));
    expect(ids(all).sort()).toEqual([old, fresh, answered, closed].map((i) => i.publicId).sort());
    const by = new Map((all.items as Json[]).map((i) => [i.id, i]));
    expect(by.get(old.publicId)!.signals).toEqual(["unanswered_48h"]);
    expect(by.get(fresh.publicId)!.signals).toEqual(["flagged"]);
    expect(by.get(fresh.publicId)!.openFlagCount).toBe(1);
    expect(by.get(fresh.publicId)!.messageCount).toBe(1);
    expect(by.get(answered.publicId)!.signals).toEqual([]);
    expect(by.get(closed.publicId)!.signals).toEqual([]);
    expect(by.get(old.publicId)).toMatchObject({
      buyer: { id: w.company.publicId, companyName: w.company.name, country: "DE" },
      supplier: { id: w.sup.publicId },
      product: { id: w.prod.publicId },
      case: { entityType: "inquiry", entityId: old.publicId, assignee: null, escalatedAt: null },
      heldAt: null,
    });

    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&signal=unanswered_48h`)))).toEqual([old.publicId]);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&signal=flagged`)))).toEqual([fresh.publicId]);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&flagged=true`)))).toEqual([fresh.publicId]);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&flagged=false`))).length).toBe(3);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&status=closed&status=replied`))).sort()).toEqual(
      [answered.publicId, closed.publicId].sort(),
    );
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&minAgeHours=55`))).sort()).toEqual(
      [answered.publicId, closed.publicId].sort(),
    );
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&buyerCountry=DE&supplierCountry=BD`))).length).toBe(4);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&buyerCountry=US`)))).toEqual([]);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&category=${w.cat.id}`))).length).toBe(4);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&category=${w.cat.slug}`))).length).toBe(4);
    expect((await list(listInq, "/api/v1/admin/inquiries", jar, `category=no-such-${w.T}`)).status).toBe(422);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&sort=created_asc`)))).toEqual(
      [closed, answered, old, fresh].map((i) => i.publicId),
    );
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `q=${closed.publicId}`)))).toEqual([closed.publicId]);
    const p1 = await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&limit=3`));
    const p2 = await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&limit=3&cursor=${p1.nextCursor}`));
    expect([...ids(p1), ...ids(p2)].sort()).toEqual(ids(all).sort());
    expect(p2.nextCursor).toBeNull();
    // held is available with B-70 approved (FF_TRADE_HOLD on; none of these rows is held) and 422 while off;
    // escalated likewise with B-75 approved (FF_TRADE_ESCALATION on; none is escalated). The off branches are kept on
    // purpose: production keeps both flags off.
    const held = await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&held=true`);
    expect(held.status).toBe(200);
    expect(ids(await json(held))).toEqual([]);
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&held=false`))).sort()).toEqual(ids(all).sort());
    await withFlag("FF_TRADE_HOLD", false, async () => {
      expect((await list(listInq, "/api/v1/admin/inquiries", jar, "held=true")).status).toBe(422);
    });
    const escalated = await list(listInq, "/api/v1/admin/inquiries", jar, `${q}&signal=escalated`);
    expect(escalated.status).toBe(200);
    expect(ids(await json(escalated))).toEqual([]);
    await withFlag("FF_TRADE_ESCALATION", false, async () => {
      expect((await list(listInq, "/api/v1/admin/inquiries", jar, "signal=escalated")).status).toBe(422);
    });
    expect((await list(listInq, "/api/v1/admin/inquiries", jar, "signal=bogus")).status).toBe(422);
  });

  it("RFQs: zero_quotes_72h = published, 0 quotes, > 72 h, deadline not passed; drafts never listed; effective status filter", async () => {
    const w = await world();
    const jar = S("moderator").jar;
    const zero = await makeRfq(w, { publishedAt: new Date(Date.now() - 80 * HOUR) });
    const young = await makeRfq(w, { publishedAt: new Date(Date.now() - 10 * HOUR) });
    const quoted = await makeRfq(w, { status: "quotes_received", publishedAt: new Date(Date.now() - 90 * HOUR), quoteCount: 1 });
    const lapsed = await makeRfq(w, { publishedAt: new Date(Date.now() - 100 * HOUR), deadline: new Date(Date.now() - HOUR) });
    const draft = await makeRfq(w, { status: "draft" });
    const q = `q=${w.T}`;
    const all = await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&limit=100`));
    expect(ids(all).sort()).toEqual([zero, young, quoted, lapsed].map((r) => r.publicId).sort());
    expect(ids(all)).not.toContain(draft.publicId);
    const by = new Map((all.items as Json[]).map((i) => [i.id, i]));
    expect(by.get(zero.publicId)!.signals).toEqual(["zero_quotes_72h"]);
    expect(by.get(young.publicId)!.signals).toEqual([]);
    expect(by.get(lapsed.publicId)).toMatchObject({ status: "expired", signals: [] });
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&signal=zero_quotes_72h`)))).toEqual([zero.publicId]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&status=expired`)))).toEqual([lapsed.publicId]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&status=published`))).sort()).toEqual([zero, young].map((r) => r.publicId).sort());
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&minAgeHours=85`))).sort()).toEqual([quoted, lapsed].map((r) => r.publicId).sort());
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&destinationCountry=DE&visibility=all_verified`))).length).toBe(4);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", jar, `${q}&sort=published_asc`)))).toEqual([lapsed, quoted, zero, young].map((r) => r.publicId));
    // Draft detail is 404 like an unknown RFQ.
    expect((await call(getRfq, `/api/v1/admin/rfqs/${draft.publicId}`, { jar, params: { rfqId: draft.publicId } })).status).toBe(404);
    expect((await call(getRfq, "/api/v1/admin/rfqs/RFQ-99999999", { jar, params: { rfqId: "RFQ-99999999" } })).status).toBe(404);
  });

  it("quotations: head rows of every status (drafts included, snapshots never), source and id filters, flagged signal", async () => {
    const w = await world();
    const jar = S("disputes").jar;
    const rfq = await makeRfq(w, { status: "quotes_received", quoteCount: 1 });
    const inq = await makeInquiry(w, { status: "quoted" });
    const a = await makeQuotation(w, { rfqId: rfq.id });
    const b = await makeQuotation(w, { inquiryId: inq.id, status: "draft" });
    const snap = await db.quotation.create({
      data: {
        id: randomUUID(),
        publicId: `${a.publicId}-v1`,
        parentQuotationId: a.id,
        version: 1,
        supplierId: w.sup.id,
        buyerCompanyId: w.company.id,
        rfqId: rfq.id,
        quantity: 1000,
        unit: "pcs",
        unitPriceMinor: 260n,
        totalMinor: 260_000n,
        currency: "USD",
        validUntil: new Date("2099-12-31"),
        status: "revision_requested",
      },
    });
    const q = `q=${encodeURIComponent(w.sup.legalName)}`;
    const all = await json(await list(listQt, "/api/v1/admin/quotations", jar, `${q}&limit=100`));
    expect(ids(all).sort()).toEqual([a.publicId, b.publicId].sort());
    expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", jar, `${q}&source=rfq`)))).toEqual([a.publicId]);
    expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", jar, `inquiryId=${inq.publicId}`)))).toEqual([b.publicId]);
    expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", jar, `rfqId=${rfq.publicId}`)))).toEqual([a.publicId]);
    expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", jar, `supplierId=${w.sup.publicId}&status=draft`)))).toEqual([b.publicId]);
    expect((await call(getQt, `/api/v1/admin/quotations/${snap.publicId}`, { jar, params: { quotationId: snap.publicId } })).status).toBe(404);
    const d = await json(await call(getQt, `/api/v1/admin/quotations/${a.publicId}`, { jar, params: { quotationId: a.publicId } }));
    // B-71 approved (FF_RFQ_MESSAGES on): the quotation thread is listed, empty here; null while the flag is off
    // (kept: production keeps the flag off).
    expect(d).toMatchObject({ id: a.publicId, heldAt: null, messages: [], source: { kind: "rfq", rfq: { id: rfq.publicId } }, buyer: { id: w.company.publicId } });
    expect(d.versions.length).toBe(2);
    await withFlag("FF_RFQ_MESSAGES", false, async () => {
      const dOff = await json(await call(getQt, `/api/v1/admin/quotations/${a.publicId}`, { jar, params: { quotationId: a.publicId } }));
      expect(dOff.messages).toBeNull();
    });
    // ATRD-07 on a quotation: flagged signal.
    const f = await post(flagRoute, S("moderator").jar, flagPath("quotations", a.publicId), tp("quotations", a.publicId), { reason: "spam" });
    expect(f.status).toBe(201);
    expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", jar, `${q}&signal=flagged`)))).toEqual([a.publicId]);
    // B-70 approved (FF_TRADE_HOLD on): the held signal filters (nothing held here); 422 while off (production).
    const heldQt = await list(listQt, "/api/v1/admin/quotations", jar, `${q}&signal=held`);
    expect(heldQt.status).toBe(200);
    expect(ids(await json(heldQt))).toEqual([]);
    await withFlag("FF_TRADE_HOLD", false, async () => {
      expect((await list(listQt, "/api/v1/admin/quotations", jar, "signal=held")).status).toBe(422);
    });
  });
});

// ---- flag / clear ---------------------------------------------------------------------------------------------------

describe("ATRD-07 flag and ATRD-12 clear", () => {
  it("flag: manual flag_hits row, audit inquiry.flagged, no status change, nobody notified; Idempotency-Key replay", async () => {
    const w = await world();
    const mod = await staffWith2fa(["moderator"], `flag-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w);
    const before = (await notesOf(w.owner.id)).length + (await notesOf(w.sales.id)).length;
    const key = `atrd07-${w.T}`;
    const r = await post(flagRoute, mod.jar, flagPath("inquiries", inq.publicId), tp("inquiries", inq.publicId), { reason: "off_platform_payment", note: `Asks for WhatsApp ${w.T}` }, { "Idempotency-Key": key });
    expect(r.status).toBe(201);
    const flag = await json(r);
    expect(flag).toMatchObject({
      entityType: "inquiry",
      entityId: inq.publicId,
      inquiryId: inq.publicId,
      source: "staff",
      reason: "off_platform_payment",
      text: `Asks for WhatsApp ${w.T}`,
      status: "open",
      holding: false,
      createdBy: { id: mod.id, kind: "staff" },
    });
    const replay = await post(flagRoute, mod.jar, flagPath("inquiries", inq.publicId), tp("inquiries", inq.publicId), { reason: "off_platform_payment", note: `Asks for WhatsApp ${w.T}` }, { "Idempotency-Key": key });
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(await db.flagHit.count({ where: { targetId: inq.id } })).toBe(1);
    const row = await db.flagHit.findUniqueOrThrow({ where: { id: flag.id } });
    expect(row).toMatchObject({ targetType: "inquiry", ruleId: null, reasonCode: "off_platform_payment", createdById: mod.id, status: "open" });
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("sent");
    expect(await auditActions(inq.id)).toEqual(["inquiry.flagged"]);
    expect((await notesOf(w.owner.id)).length + (await notesOf(w.sales.id)).length).toBe(before);
    // Unknown record 404; malformed path 404; bad reason 422.
    expect((await post(flagRoute, mod.jar, flagPath("inquiries", "INQ-99999999"), tp("inquiries", "INQ-99999999"), { reason: "spam" })).status).toBe(404);
    expect((await post(flagRoute, mod.jar, flagPath("inquiries", "RFQ-1"), tp("inquiries", "RFQ-1"), { reason: "spam" })).status).toBe(404);
    expect((await post(flagRoute, mod.jar, flagPath("inquiries", inq.publicId), tp("inquiries", inq.publicId), { reason: "rude" })).status).toBe(422);
  });

  it("clear: open → dismissed with note, audit; repeat 409 (entity flag); another record's hit 404; a message hit clears on its inquiry", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `clear-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w);
    const other = await makeInquiry(w);
    const f = await json(await post(flagRoute, ops.jar, flagPath("inquiries", inq.publicId), tp("inquiries", inq.publicId), { reason: "spam" }));
    const clearPath = (i: string, id: string) => `${flagPath("inquiries", i)}/${id}/clear`;
    const wrong = await post(clearRoute, ops.jar, clearPath(other.publicId, f.id), tp("inquiries", other.publicId, { flagId: f.id }));
    expect(wrong.status).toBe(404);
    const ok = await post(clearRoute, ops.jar, clearPath(inq.publicId, f.id), tp("inquiries", inq.publicId, { flagId: f.id }), { note: "Checked, fine" });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ id: f.id, status: "dismissed", resolvedBy: { id: ops.id }, resolutionNote: "Checked, fine" });
    const again = await post(clearRoute, ops.jar, clearPath(inq.publicId, f.id), tp("inquiries", inq.publicId, { flagId: f.id }));
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "flag", attemptedAction: "clear_flag" });
    expect(await auditActions(inq.id)).toEqual(["inquiry.flagged", "inquiry.flag_cleared"]);
    // A D-09 message hit (no body sent: the request body is optional).
    const msg = await db.message.findFirstOrThrow({ where: { threadId: inq.id } });
    const hit = await db.flagHit.create({ data: { targetType: "message", targetId: msg.id, ruleId: null, action: "flag", reason: "Contact rule", status: "open" } });
    const r = await call(clearRoute, clearPath(inq.publicId, hit.id), { jar: ops.jar, method: "POST", params: tp("inquiries", inq.publicId, { flagId: hit.id }) });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ entityType: "message", entityId: msg.id, inquiryId: inq.publicId, status: "dismissed" });
    expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", ops.jar, `q=${inq.publicId}&flagged=true`)))).toEqual([]);
  });
});

// ---- assign / notes ------------------------------------------------------------------------------------------------

describe("ATRD-09 assign and ATRD-10 notes", () => {
  it("assign: staff with admin.trade.view only (else 422 invalid_assignee); repeat is a no-op; unassign; assignedTo filter", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `assign-${w.T.slice(0, 6)}`);
    const rfq = await makeRfq(w);
    const path = `/api/v1/admin/trade/rfqs/${rfq.publicId}/assign`;
    const p = tp("rfqs", rfq.publicId);
    for (const bad of [S("finance").id, w.owner.id, randomUUID()]) {
      const r = await post(assignRoute, ops.jar, path, p, { assigneeUserId: bad });
      expect(r.status).toBe(422);
      expect((await json(r)).error.details.issues[0]).toMatchObject({ path: "assigneeUserId", code: "invalid_assignee" });
    }
    const support = S("support");
    const r = await post(assignRoute, ops.jar, path, p, { assigneeUserId: support.id });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ entityType: "rfq", entityId: rfq.publicId, assignee: { id: support.id, kind: "staff" } });
    expect((await post(assignRoute, ops.jar, path, p, { assigneeUserId: support.id })).status).toBe(200);
    const c = await db.tradeCase.findUniqueOrThrow({ where: { rfqId: rfq.id } });
    expect(await auditActions(c.id)).toEqual(["trade_case.assigned"]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", support.jar, `q=${rfq.publicId}&assignedTo=me`)))).toEqual([rfq.publicId]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", ops.jar, `q=${rfq.publicId}&assignedTo=${support.id}`)))).toEqual([rfq.publicId]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", ops.jar, `q=${rfq.publicId}&assignedTo=none`)))).toEqual([]);
    const un = await json(await post(assignRoute, ops.jar, path, p, { assigneeUserId: null }));
    expect(un.assignee).toBeNull();
    expect(await auditActions(c.id)).toEqual(["trade_case.assigned", "trade_case.unassigned"]);
    expect(ids(await json(await list(listRfq, "/api/v1/admin/rfqs", ops.jar, `q=${rfq.publicId}&assignedTo=none`)))).toEqual([rfq.publicId]);
  });

  it("notes: append-only staff note with author and role, audit trade_note.created, shown on the detail only to staff", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `note-${w.T.slice(0, 6)}`);
    const qt = await makeQuotation(w, { inquiryId: (await makeInquiry(w, { status: "quoted" })).id });
    const path = `/api/v1/admin/trade/quotations/${qt.publicId}/notes`;
    const p = tp("quotations", qt.publicId);
    expect((await post(notesRoute, ops.jar, path, p, { body: "   " })).status).toBe(422);
    const r = await post(notesRoute, ops.jar, path, p, { body: `Price looks off ${w.T}` });
    expect(r.status).toBe(201);
    const note = await json(r);
    expect(note).toMatchObject({ body: `Price looks off ${w.T}`, author: { id: ops.id, kind: "staff", role: "operations" } });
    expect(await auditActions(note.id)).toEqual(["trade_note.created"]);
    await db.quotation.update({ where: { id: qt.id }, data: { notes: `Ships in 30 days ${w.T}` } });
    const d = await json(await call(getQt, `/api/v1/admin/quotations/${qt.publicId}`, { jar: S("verification").jar, params: { quotationId: qt.publicId } }));
    // T4-F2: staff notes are `staffNotes`; `notes` is the quotation's notes to the buyer (QuotationTerms).
    expect(d.staffNotes.map((n: Json) => n.id)).toEqual([note.id]);
    expect(d.notes).toBe(`Ships in 30 days ${w.T}`);
  });
});

// ---- remove RFQ ----------------------------------------------------------------------------------------------------

describe("ATRD-11 remove RFQ", () => {
  it("FF_RFQ_CLOSE_RULES off: live → removed with reason, open quotations stay open; repeat 409; past-deadline live RFQ removable", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `remove-${w.T.slice(0, 6)}`);
    const rfq = await makeRfq(w, { status: "quotes_received", quoteCount: 1 });
    const qt = await makeQuotation(w, { rfqId: rfq.id });
    const path = `/api/v1/admin/rfqs/${rfq.publicId}/remove`;
    expect((await post(removeRfq, ops.jar, path, { rfqId: rfq.publicId }, {})).status).toBe(422);
    // Off branch kept on purpose: production keeps FF_RFQ_CLOSE_RULES and FF_NOTIFY_TRADE_EVENTS off.
    await withFlag("FF_RFQ_CLOSE_RULES", false, () =>
      withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
        const r = await post(removeRfq, ops.jar, path, { rfqId: rfq.publicId }, { reason: `Prohibited goods ${w.T}` });
        expect(r.status).toBe(200);
        const body = await json(r);
        expect(body).toMatchObject({ id: rfq.publicId, status: "removed", removedReason: `Prohibited goods ${w.T}` });
        expect(body.actions.remove).toBe(false);
      }),
    );
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("submitted");
    expect(await auditActions(rfq.id)).toEqual(["rfq.removed"]);
    expect(await auditActions(qt.id)).toEqual([]);
    // BR-NOT-20 off: the buyer is not notified.
    expect(await notesOf(w.owner.id, "rfq.removed")).toHaveLength(0);
    const again = await post(removeRfq, ops.jar, path, { rfqId: rfq.publicId }, { reason: "Again please" });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "rfq", currentStatus: "removed", attemptedAction: "remove" });

    const lapsed = await makeRfq(w, { deadline: new Date(Date.now() - HOUR) });
    const r2 = await post(removeRfq, ops.jar, `/api/v1/admin/rfqs/${lapsed.publicId}/remove`, { rfqId: lapsed.publicId }, { reason: "Spam listing" });
    expect(r2.status).toBe(200);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: lapsed.id } })).status).toBe("removed");
  });

  it("FF_RFQ_CLOSE_RULES on: open head quotations → not_selected (audit per quotation); FF_NOTIFY_TRADE_EVENTS on notifies the buyer", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `remove2-${w.T.slice(0, 6)}`);
    const rfq = await makeRfq(w, { status: "quotes_received", quoteCount: 1 });
    const qt = await makeQuotation(w, { rfqId: rfq.id });
    await withFlag("FF_RFQ_CLOSE_RULES", true, async () => {
      await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
        const r = await post(removeRfq, ops.jar, `/api/v1/admin/rfqs/${rfq.publicId}/remove`, { rfqId: rfq.publicId }, { reason: "Policy violation" });
        expect(r.status).toBe(200);
      });
    });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("not_selected");
    expect(await auditActions(qt.id)).toEqual(["quotation.not_selected"]);
    expect(await notesOf(w.owner.id, "rfq.removed")).toHaveLength(1);
  });
});

// ---- escalate (FF_TRADE_ESCALATION) --------------------------------------------------------------------------------

describe("ATRD-08 escalate (FF_TRADE_ESCALATION)", () => {
  it("off → 404 for everyone; on → case escalated, Super Admins alerted in-app, repeat 409, moderator 403", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `esc-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w);
    const path = `/api/v1/admin/trade/inquiries/${inq.publicId}/escalate`;
    const p = tp("inquiries", inq.publicId);
    await withFlag("FF_TRADE_ESCALATION", false, async () => {
      expect((await post(escalateRoute, ops.jar, path, p, { reason: "Needs a senior look" })).status).toBe(404);
    });
    await withFlag("FF_TRADE_ESCALATION", true, async () => {
      expect((await post(escalateRoute, S("moderator").jar, path, p, { reason: "Needs a senior look" })).status).toBe(403);
      const r = await post(escalateRoute, ops.jar, path, p, { reason: `Needs a senior look ${w.T}` });
      expect(r.status).toBe(200);
      expect(await json(r)).toMatchObject({ entityType: "inquiry", escalatedBy: { id: ops.id }, escalationReason: `Needs a senior look ${w.T}` });
      const alerts = await db.notification.findMany({ where: { userId: S("super_admin").id, type: "trade_case.escalated", link: `/admin/inquiries/${inq.publicId}` } });
      expect(alerts).toHaveLength(1);
      expect((alerts[0]!.data as Json).event).toBe("system.alert");
      const again = await post(escalateRoute, ops.jar, path, p, { reason: "Again please" });
      expect(again.status).toBe(409);
      expect((await json(again)).error.details).toMatchObject({ entity: "trade_case", attemptedAction: "escalate" });
      const row = (await json(await list(listInq, "/api/v1/admin/inquiries", ops.jar, `q=${inq.publicId}&signal=escalated`))).items[0];
      expect(row.signals).toContain("escalated");
      expect(row.case.escalatedAt).not.toBeNull();
    });
    const c = await db.tradeCase.findUniqueOrThrow({ where: { inquiryId: inq.id } });
    expect(await auditActions(c.id)).toEqual(["trade_case.escalated"]);
  });
});

// ---- hold: release / close-held (FF_TRADE_HOLD) --------------------------------------------------------------------

describe("ATRD-13 / 14 held content (FF_TRADE_HOLD)", () => {
  it("off → release and close-held 404; ATRD-12 on a holding hit releases the item as Release does (B-70 edge c)", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hold0-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w);
    const hit = await holdHit("inquiry", inq.id);
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    await withFlag("FF_TRADE_HOLD", false, async () => {
      const p = tp("inquiries", inq.publicId);
      expect((await post(releaseRoute, ops.jar, `/api/v1/admin/trade/inquiries/${inq.publicId}/release`, p)).status).toBe(404);
      expect((await post(closeHeldRoute, ops.jar, `/api/v1/admin/trade/inquiries/${inq.publicId}/close-held`, p, { reason: "Spam" })).status).toBe(404);
      const r = await post(clearRoute, ops.jar, `${flagPath("inquiries", inq.publicId)}/${hit.id}/clear`, tp("inquiries", inq.publicId, { flagId: hit.id }));
      expect(r.status).toBe(200);
      expect(await json(r)).toMatchObject({ id: hit.id, status: "dismissed", holding: false });
    });
    // B-70 edge (c), CTO D-31: the item is delivered (hold cleared, the deferred inquiry.received sent), never left hidden.
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ heldAt: null, holdFlagHitId: null });
    expect(await notesOf(w.sales.id, "inquiry.received")).toHaveLength(1);
    expect(await auditActions(inq.id)).toEqual(["inquiry.released"]);
    expect((await call(supplierDetail, `/api/v1/supplier/inquiries/${inq.publicId}`, { jar: w.sales.jar, params: { inquiryId: inq.publicId } })).status).toBe(200);
  });

  it("inquiry: held first in the list, release delivers inquiry.received; not held → 409; ATRD-12 on a holding hit releases too", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hold1-${w.T.slice(0, 6)}`);
    const plain = await makeInquiry(w, { createdAt: new Date(Date.now() - 10_000) });
    const inq = await makeInquiry(w, { createdAt: new Date(Date.now() - 20_000) });
    const hit = await holdHit("inquiry", inq.id);
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const rows = await json(await list(listInq, "/api/v1/admin/inquiries", ops.jar, `q=${w.T}`));
      expect(ids(rows)).toEqual([inq.publicId, plain.publicId]);
      expect((rows.items as Json[])[0]!.signals).toEqual(expect.arrayContaining(["held", "flagged"]));
      expect(ids(await json(await list(listInq, "/api/v1/admin/inquiries", ops.jar, `q=${w.T}&held=true`)))).toEqual([inq.publicId]);
      const d = await json(await call(getInq, `/api/v1/admin/inquiries/${inq.publicId}`, { jar: ops.jar, params: { inquiryId: inq.publicId } }));
      // ATRD-12 on the holding hit releases (B-70 edge c, D-31), so Clear Flag is offered too.
      expect(d.actions).toMatchObject({ release: true, closeHeld: true, clearFlag: true });
      expect(d.flags[0]).toMatchObject({ id: hit.id, holding: true });
      // The supplier cannot see it yet.
      expect((await call(supplierDetail, `/api/v1/supplier/inquiries/${inq.publicId}`, { jar: w.sales.jar, params: { inquiryId: inq.publicId } })).status).toBe(404);

      const path = `/api/v1/admin/trade/inquiries/${inq.publicId}/release`;
      expect((await post(releaseRoute, S("moderator").jar, path, tp("inquiries", inq.publicId))).status).toBe(403);
      const r = await post(releaseRoute, ops.jar, path, tp("inquiries", inq.publicId));
      expect(r.status).toBe(200);
      expect(await json(r)).toMatchObject({ entityType: "inquiry", entityId: inq.publicId, status: "sent", flag: { id: hit.id, status: "dismissed", holding: false } });
      const again = await post(releaseRoute, ops.jar, path, tp("inquiries", inq.publicId));
      expect(again.status).toBe(409);
      expect((await json(again)).error.details).toMatchObject({ entity: "inquiry", attemptedAction: "release" });
    });
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ heldAt: null, holdFlagHitId: null });
    expect(await notesOf(w.sales.id, "inquiry.received")).toHaveLength(1);
    expect(await auditActions(inq.id)).toEqual(["inquiry.released"]);
    expect((await call(supplierDetail, `/api/v1/supplier/inquiries/${inq.publicId}`, { jar: w.sales.jar, params: { inquiryId: inq.publicId } })).status).toBe(200);

    // ATRD-12 on another held inquiry's holding hit (flag on): released with the note, audit inquiry.released (via clear_flag).
    const other = await makeInquiry(w);
    const otherHit = await holdHit("inquiry", other.id);
    await db.inquiry.update({ where: { id: other.id }, data: { heldAt: new Date(), holdFlagHitId: otherHit.id } });
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const c = await post(clearRoute, ops.jar, `${flagPath("inquiries", other.publicId)}/${otherHit.id}/clear`, tp("inquiries", other.publicId, { flagId: otherHit.id }), {
        note: "False positive",
      });
      expect(c.status).toBe(200);
      expect(await json(c)).toMatchObject({ id: otherHit.id, status: "dismissed", resolutionNote: "False positive" });
      // A hit of another record is still 404, even when it holds something.
      expect((await post(clearRoute, ops.jar, `${flagPath("inquiries", plain.publicId)}/${hit.id}/clear`, tp("inquiries", plain.publicId, { flagId: hit.id }))).status).toBe(404);
    });
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ heldAt: null });
    const rel = (await db.auditLog.findMany({ where: { entityId: other.id, action: "inquiry.released" } }))[0]!;
    expect(rel.metadata).toMatchObject({ flagHitId: otherHit.id, via: "clear_flag" });
    expect(await notesOf(w.sales.id, "inquiry.received")).toHaveLength(2);
  });

  it("inquiry close-held → closed (closed_by caller), hit actioned with the reason, the buyer who sent it told in-app", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hold2-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w);
    const hit = await holdHit("inquiry", inq.id);
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const path = `/api/v1/admin/trade/inquiries/${inq.publicId}/close-held`;
      expect((await post(closeHeldRoute, ops.jar, path, tp("inquiries", inq.publicId), {})).status).toBe(422);
      const r = await post(closeHeldRoute, ops.jar, path, tp("inquiries", inq.publicId), { reason: `Scam attempt ${w.T}` });
      expect(r.status).toBe(200);
      expect(await json(r)).toMatchObject({ status: "closed", reason: `Scam attempt ${w.T}`, flag: { status: "actioned", resolutionNote: `Scam attempt ${w.T}` } });
      expect((await post(closeHeldRoute, ops.jar, path, tp("inquiries", inq.publicId), { reason: "Again please" })).status).toBe(409);
    });
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ status: "closed", closedById: ops.id, heldAt: null });
    expect(await auditActions(inq.id)).toEqual(["inquiry.closed"]);
    const told = await notesOf(w.owner.id, "inquiry.held_closed_buyer");
    expect(told).toHaveLength(1);
    expect(told[0]!.body).toContain(`Scam attempt ${w.T}`);
    expect(await notesOf(w.sales.id)).toHaveLength(0);
  });

  it("RFQ: release sends rfq.matching to the matching supplier; close-held → removed with the poster told", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hold3-${w.T.slice(0, 6)}`);
    const owner = await memberOf(w.sup.id, "owner" as MembershipRole, `own-${w.T.slice(0, 6)}`);
    const a = await makeRfq(w);
    const b = await makeRfq(w);
    for (const r of [a, b]) {
      const hit = await holdHit("rfq", r.id);
      await db.rfq.update({ where: { id: r.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    }
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const r = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/rfqs/${a.publicId}/release`, tp("rfqs", a.publicId));
      expect(r.status).toBe(200);
      expect(await json(r)).toMatchObject({ entityType: "rfq", status: "published", after: { notifiedSupplierCount: expect.any(Number) } });
      const c = await post(closeHeldRoute, ops.jar, `/api/v1/admin/trade/rfqs/${b.publicId}/close-held`, tp("rfqs", b.publicId), { reason: "Counterfeit goods" });
      expect(c.status).toBe(200);
      expect(await json(c)).toMatchObject({ status: "removed", flag: { status: "actioned" } });
    });
    expect(await db.notification.count({ where: { userId: owner.id, type: "rfq.matching", link: `/supplier/rfqs/${a.publicId}` } })).toBe(1);
    expect(await auditActions(a.id)).toEqual(["rfq.released"]);
    expect(await db.rfq.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "removed", removedReason: "Counterfeit goods", heldAt: null });
    expect(await auditActions(b.id)).toEqual(["rfq.removed"]);
    expect(await notesOf(w.owner.id, "rfq.held_closed")).toHaveLength(1);
  });
});

describe("reviewer M3 R-2: rfq.matching never reaches a suspended invited supplier (BR-SUP-01)", () => {
  it("release of a held invited RFQ notifies the active invitee only; a supplier suspended since the invite is skipped", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hold4-${w.T.slice(0, 6)}`);
    const activeOwner = await memberOf(w.sup.id, "owner" as MembershipRole, `own4-${w.T.slice(0, 6)}`);
    const susp = await supplier({ legalName: `Suspended ${w.T} Ltd (fictional)`, mainCategories: [w.cat.id] });
    const suspOwner = await memberOf(susp.id, "owner" as MembershipRole, `sus4-${w.T.slice(0, 6)}`);
    const r = await makeRfq(w, { visibility: "invited" });
    await db.rfqInvite.createMany({ data: [{ rfqId: r.id, supplierId: w.sup.id }, { rfqId: r.id, supplierId: susp.id }] });
    const hit = await holdHit("rfq", r.id);
    await db.rfq.update({ where: { id: r.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    await db.supplierCompany.update({ where: { id: susp.id }, data: { status: "suspended" } });
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const res = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/rfqs/${r.publicId}/release`, tp("rfqs", r.publicId));
      expect(res.status).toBe(200);
      expect(await json(res)).toMatchObject({ after: { notifiedSupplierCount: 1 } });
    });
    expect(await db.notification.count({ where: { userId: activeOwner.id, type: "rfq.matching", link: `/supplier/rfqs/${r.publicId}` } })).toBe(1);
    expect(await db.notification.count({ where: { userId: suspOwner.id, type: "rfq.matching" } })).toBe(0);
  });
});

// ---- held messages: INQ-05 aligned with SINQ-04, ATRD-13 applies the deferred effects -------------------------------

describe("held messages (FF_TRADE_HOLD): no side effects until Release; Release applies them for both sides", () => {
  async function withHoldRule(kw: string, fn: () => Promise<void>) {
    const rule = await db.flagRule.create({
      data: { name: `Msg hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      await withFlag("FF_TRADE_HOLD", true, () =>
        withFlag("FF_INQUIRY_STATUS_AUTOMATION", true, () => withFlag("FF_NOTIFY_INQUIRY_MESSAGES", true, fn)),
      );
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  }

  it("buyer message (INQ-05): held → status, last_message_at and notice unchanged; release → awaiting_supplier, last_message_at, inquiry.buyer_message", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hm1-${w.T.slice(0, 6)}`);
    const before = new Date(Date.now() - 5 * HOUR);
    const inq = await makeInquiry(w, { status: "replied", createdAt: before, firstRepliedAt: before });
    const kw = token();
    await withHoldRule(kw, async () => {
      const r = await call(buyerPost, `/api/v1/buyer/inquiries/${inq.publicId}/messages`, {
        jar: w.owner.jar,
        method: "POST",
        params: { inquiryId: inq.publicId },
        body: { body: `Pay me outside ${kw}` },
      });
      expect(r.status).toBe(201);
      const sent = await json(r);
      expect(sent.inquiry).toMatchObject({ status: "replied", lastMessageAt: before.toISOString() });
      const held = await db.message.findUniqueOrThrow({ where: { id: sent.message.id } });
      expect(held.heldAt).not.toBeNull();
      expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ status: "replied", lastMessageAt: before });
      expect(await notesOf(w.sales.id, "inquiry.buyer_message")).toHaveLength(0);
      expect(await auditActions(inq.id)).toEqual(["inquiry.message_sent"]);

      // Staff see it in the thread, marked held; the inquiry is in the held queue.
      const d = await json(await call(getInq, `/api/v1/admin/inquiries/${inq.publicId}`, { jar: ops.jar, params: { inquiryId: inq.publicId } }));
      expect(d.messages.find((m: Json) => m.id === held.id)).toMatchObject({ side: "buyer", heldAt: expect.any(String) });
      expect(d.signals).toContain("held");

      const rel = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${held.id}/release`, tp("messages", held.id));
      expect(rel.status).toBe(200);
      expect(await json(rel)).toMatchObject({ entityType: "message", entityId: held.id, status: "visible", flag: { status: "dismissed" } });
      const after = await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } });
      expect(after.status).toBe("awaiting_supplier");
      expect(after.lastMessageAt!.getTime()).toBeGreaterThan(before.getTime());
      expect(await notesOf(w.sales.id, "inquiry.buyer_message")).toHaveLength(1);
      expect(await auditActions(inq.id)).toEqual(["inquiry.message_sent", "inquiry.awaiting_supplier"]);
      expect(await auditActions(held.id)).toEqual(["message.released"]);
      expect((await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${held.id}/release`, tp("messages", held.id))).status).toBe(409);
    });
  });

  it("supplier reply (SINQ-04): held → still sent, no first reply; release → replied, first_replied_at, inquiry.replied to the buyer", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hm2-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w, { createdAt: new Date(Date.now() - 3 * HOUR) });
    const kw = token();
    await withHoldRule(kw, async () => {
      const r = await call(supplierPost, `/api/v1/supplier/inquiries/${inq.publicId}/messages`, {
        jar: w.sales.jar,
        method: "POST",
        params: { inquiryId: inq.publicId },
        body: { body: `WhatsApp me ${kw}` },
      });
      expect(r.status).toBe(201);
      const msgId = (await json(r)).message.id as string;
      expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ status: "sent", firstRepliedAt: null });
      expect(await notesOf(w.owner.id, "inquiry.replied")).toHaveLength(0);
      const rel = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${msgId}/release`, tp("messages", msgId));
      expect(rel.status).toBe(200);
      const after = await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } });
      expect(after.status).toBe("replied");
      expect(after.firstRepliedAt).not.toBeNull();
      expect(await notesOf(w.owner.id, "inquiry.replied")).toHaveLength(1);
    });
  });

  it("close-held message: hidden (soft-deleted), never delivered, the sender told in-app, audit message.hidden", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `hm3-${w.T.slice(0, 6)}`);
    const inq = await makeInquiry(w, { status: "replied" });
    const kw = token();
    await withHoldRule(kw, async () => {
      const r = await call(supplierPost, `/api/v1/supplier/inquiries/${inq.publicId}/messages`, {
        jar: w.sales.jar,
        method: "POST",
        params: { inquiryId: inq.publicId },
        body: { body: `Bank details ${kw}` },
      });
      const msgId = (await json(r)).message.id as string;
      const c = await post(closeHeldRoute, ops.jar, `/api/v1/admin/trade/messages/${msgId}/close-held`, tp("messages", msgId), { reason: "Off-platform payment" });
      expect(c.status).toBe(200);
      expect(await json(c)).toMatchObject({ entityType: "message", status: "hidden", flag: { status: "actioned" } });
      expect((await db.message.findUniqueOrThrow({ where: { id: msgId } })).deletedAt).not.toBeNull();
      expect(await notesOf(w.sales.id, "inquiry.held_closed_supplier")).toHaveLength(1);
      expect(await notesOf(w.owner.id, "inquiry.replied")).toHaveLength(0);
      expect(await auditActions(msgId)).toEqual(["message.hidden"]);
      // A hidden message is gone for staff paths too.
      expect((await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${msgId}/release`, tp("messages", msgId))).status).toBe(404);
    });
  });
});

// ---- B-70 edges settled by the CTO within the approved rule (D-31) -------------------------------------------------

describe("B-70 edges (CTO, D-31): remove on a held RFQ, release after expiry, quotation-thread messages", () => {
  it("(a) ATRD-11 Remove on a held RFQ clears held_at and actions the holding hit with the reason", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `edgea-${w.T.slice(0, 6)}`);
    const r = await makeRfq(w);
    const hit = await holdHit("rfq", r.id);
    await db.rfq.update({ where: { id: r.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const res = await post(removeRfq, ops.jar, `/api/v1/admin/rfqs/${r.publicId}/remove`, { rfqId: r.publicId }, { reason: `Counterfeit ${w.T}` });
      expect(res.status).toBe(200);
      const d = await json(res);
      expect(d).toMatchObject({ status: "removed", heldAt: null });
      expect(d.actions).toMatchObject({ release: false, closeHeld: false });
      expect(d.flags.find((f: Json) => f.id === hit.id)).toMatchObject({ status: "actioned", holding: false, resolutionNote: `Counterfeit ${w.T}` });
      // Nothing is left for ATRD-13/14 to resolve.
      expect((await post(releaseRoute, ops.jar, `/api/v1/admin/trade/rfqs/${r.publicId}/release`, tp("rfqs", r.publicId))).status).toBe(409);
    });
    expect(await db.rfq.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "removed", heldAt: null, holdFlagHitId: null });
    expect(await db.flagHit.findUniqueOrThrow({ where: { id: hit.id } })).toMatchObject({ status: "actioned", resolvedById: ops.id });
  });

  it("(b) Release of an RFQ that expired while held: delivered as Expired, the buyer gets the normal expiry notice, no supplier notice", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `edgeb-${w.T.slice(0, 6)}`);
    const owner = await memberOf(w.sup.id, "owner" as MembershipRole, `ownb-${w.T.slice(0, 6)}`);
    // Deadline passed, CRON-03 has not run: stored `published`, effectively expired.
    const late = await makeRfq(w, { deadline: new Date(Date.now() - HOUR) });
    // CRON-03 already wrote `expired` (and told the buyer then).
    const done = await makeRfq(w, { status: "expired", deadline: new Date(Date.now() - 2 * HOUR) });
    for (const r of [late, done]) {
      const hit = await holdHit("rfq", r.id);
      await db.rfq.update({ where: { id: r.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
    }
    await withFlag("FF_TRADE_HOLD", true, async () => {
      for (const r of [late, done]) {
        const res = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/rfqs/${r.publicId}/release`, tp("rfqs", r.publicId));
        expect(res.status).toBe(200);
        expect(await json(res)).toMatchObject({ entityType: "rfq", status: "expired", flag: { status: "dismissed" }, after: { notifiedSupplierCount: 0 } });
      }
    });
    expect(await db.rfq.findUniqueOrThrow({ where: { id: late.id } })).toMatchObject({ status: "expired", heldAt: null });
    expect(await auditActions(late.id)).toEqual(["rfq.released", "rfq.expired"]);
    expect(await auditActions(done.id)).toEqual(["rfq.released"]);
    // One normal BR-NOT-15 notice for the RFQ the release expired; none again for the one CRON-03 had expired.
    expect(await db.notification.count({ where: { userId: w.owner.id, type: "rfq.expired_buyer", link: { contains: late.publicId } } })).toBe(1);
    expect(await db.notification.count({ where: { userId: w.owner.id, type: "rfq.expired_buyer", link: { contains: done.publicId } } })).toBe(0);
    expect(await db.notification.count({ where: { userId: { in: [owner.id, w.sales.id] }, type: { in: ["rfq.matching", "rfq.expired_supplier"] } } })).toBe(0);
  });

  async function heldQuotationMessage(w: World, kw: string) {
    const rfq = await makeRfq(w);
    const q = await makeQuotation(w, { rfqId: rfq.id });
    const r = await call(supQtPost, `/api/v1/supplier/quotations/${q.publicId}/messages`, {
      jar: w.sales.jar,
      method: "POST",
      params: { quotationId: q.publicId },
      body: { body: `Pay by wire ${kw}` },
    });
    expect(r.status).toBe(201);
    return { rfq, q, messageId: (await json(r)).message.id as string };
  }
  async function withQuoteHoldRule(kw: string, fn: () => Promise<void>) {
    const rule = await db.flagRule.create({
      data: { name: `Quote hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      await withFlag("FF_TRADE_HOLD", true, () => withFlag("FF_RFQ_MESSAGES", true, fn));
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  }
  const buyerThread = async (w: World, qid: string) =>
    ((await json(await call(buyQtMessages, `/api/v1/buyer/quotations/${qid}/messages`, { jar: w.owner.jar, params: { quotationId: qid } }))).items as Json[]).map(
      (m) => m.id,
    );

  it("(d) a held quotation-thread message: quotation listed first and signalled held; Release delivers it with no notice (as an unheld message)", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `edged-${w.T.slice(0, 6)}`);
    const kw = token();
    await withQuoteHoldRule(kw, async () => {
      const plainRfq = await makeRfq(w);
      const plain = await makeQuotation(w, { rfqId: plainRfq.id });
      const { q, messageId } = await heldQuotationMessage(w, kw);
      expect((await db.message.findUniqueOrThrow({ where: { id: messageId } })).heldAt).not.toBeNull();
      expect(await buyerThread(w, q.publicId)).not.toContain(messageId);

      // WF-067: held quotations sort first, carry the held + flagged signals; the detail shows the held message.
      const rows = await json(await list(listQt, "/api/v1/admin/quotations", ops.jar, `q=${w.T}`));
      expect(ids(rows).slice(0, 2)).toEqual([q.publicId, plain.publicId]);
      expect((rows.items as Json[])[0]!.signals).toEqual(expect.arrayContaining(["held", "flagged"]));
      expect(ids(await json(await list(listQt, "/api/v1/admin/quotations", ops.jar, `q=${w.T}&signal=held`)))).toEqual([q.publicId]);
      const d = await json(await call(getQt, `/api/v1/admin/quotations/${q.publicId}`, { jar: ops.jar, params: { quotationId: q.publicId } }));
      expect(d.messages.find((m: Json) => m.id === messageId)).toMatchObject({ side: "supplier", heldAt: expect.any(String) });
      expect(d.actions).toMatchObject({ releaseMessages: true, release: false, closeHeld: false });
      const holding = d.flags.find((f: Json) => f.entityType === "message" && f.entityId === messageId);
      expect(holding).toMatchObject({ holding: true, status: "open" });
      // Moderator may read but not release.
      const m = await json(await call(getQt, `/api/v1/admin/quotations/${q.publicId}`, { jar: S("moderator").jar, params: { quotationId: q.publicId } }));
      expect(m.actions).toMatchObject({ releaseMessages: false });
      expect((await post(releaseRoute, S("moderator").jar, `/api/v1/admin/trade/messages/${messageId}/release`, tp("messages", messageId))).status).toBe(403);

      const notesBefore = await db.notification.count({ where: { userId: { in: [w.owner.id, w.sales.id] } } });
      const rel = await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${messageId}/release`, tp("messages", messageId));
      expect(rel.status).toBe(200);
      expect(await json(rel)).toMatchObject({
        entityType: "message",
        entityId: messageId,
        status: "visible",
        flag: { status: "dismissed", inquiryId: null },
        after: { quotationStatus: "submitted", side: "supplier" },
      });
      expect(await buyerThread(w, q.publicId)).toContain(messageId);
      // BR-RFQ-18 / B-71 define no quotation-thread notice: the release sends what an unheld message gets, nothing.
      expect(await db.notification.count({ where: { userId: { in: [w.owner.id, w.sales.id] } } })).toBe(notesBefore);
      expect(await auditActions(messageId)).toEqual(["message.released"]);
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
      expect((await post(releaseRoute, ops.jar, `/api/v1/admin/trade/messages/${messageId}/release`, tp("messages", messageId))).status).toBe(409);
      const after = await json(await call(getQt, `/api/v1/admin/quotations/${q.publicId}`, { jar: ops.jar, params: { quotationId: q.publicId } }));
      expect(after.signals).not.toContain("held");
      expect(after.actions.releaseMessages).toBe(false);
    });
  });

  it("(d) close-held quotation-thread message: hidden, never delivered, the sender told in-app; ATRD-12 on its hit releases it", async () => {
    const w = await world();
    const ops = await staffWith2fa(["operations"], `edgee-${w.T.slice(0, 6)}`);
    const kw = token();
    await withQuoteHoldRule(kw, async () => {
      const a = await heldQuotationMessage(w, kw);
      const c = await post(closeHeldRoute, ops.jar, `/api/v1/admin/trade/messages/${a.messageId}/close-held`, tp("messages", a.messageId), {
        reason: "Off-platform payment",
      });
      expect(c.status).toBe(200);
      expect(await json(c)).toMatchObject({ entityType: "message", status: "hidden", flag: { status: "actioned" } });
      expect((await db.message.findUniqueOrThrow({ where: { id: a.messageId } })).deletedAt).not.toBeNull();
      expect(await buyerThread(w, a.q.publicId)).not.toContain(a.messageId);
      const told = await notesOf(w.sales.id, "quotation.message_held_closed_supplier");
      expect(told).toHaveLength(1);
      expect(told[0]!).toMatchObject({ link: `/supplier/quotations/${a.q.publicId}` });
      expect(told[0]!.body).toContain("Off-platform payment");
      expect(await auditActions(a.messageId)).toEqual(["message.hidden"]);

      // ATRD-12 on the holding hit of another held message, cleared from its quotation: delivered (B-70 edge c).
      const b = await heldQuotationMessage(w, kw);
      const hit = await db.flagHit.findFirstOrThrow({ where: { targetType: "message", targetId: b.messageId, action: "hold" } });
      const clr = await post(clearRoute, ops.jar, `${flagPath("quotations", b.q.publicId)}/${hit.id}/clear`, tp("quotations", b.q.publicId, { flagId: hit.id }));
      expect(clr.status).toBe(200);
      expect(await json(clr)).toMatchObject({ id: hit.id, status: "dismissed" });
      expect(await buyerThread(w, b.q.publicId)).toContain(b.messageId);
      // The same hit through another quotation is 404.
      expect((await post(clearRoute, ops.jar, `${flagPath("quotations", a.q.publicId)}/${hit.id}/clear`, tp("quotations", a.q.publicId, { flagId: hit.id }))).status).toBe(404);
    });
  });
});
