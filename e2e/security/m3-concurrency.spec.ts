// M3 QA review: races and retries through the running app (real HTTP, real parallel requests, one database), the
// cases tests/api does not reach because it calls the handlers in-process:
//   1. BQT-06 on an INQUIRY quotation (no RFQ row to serialise on): the buyer Owner and Manager accept the same
//      quotation at the same moment with different Idempotency-Keys → one 200, one 409 invalid_state_transition;
//      exactly one order, one quotation.accepted and one order.created audit row, one BR-NOT-06 notice per member;
//   2. BQT-06 double submit with the SAME Idempotency-Key in parallel (a double click / client retry) → exactly one
//      order; the second answer is the replay (200, same order) or 409 idempotency_in_progress, and a later retry
//      replays the same order (API_REFERENCE "Idempotency");
//   3. BQT-06 accept racing SQT-06 withdraw on an RFQ quotation → exactly one wins and the records agree with it
//      (accepted + RFQ awarded + one order, or withdrawn + RFQ unchanged + no order); never both, never a 500;
//   4. CRON-02 and CRON-03 overlapping runs (a scheduler retry while the first run is still going) → every due row is
//      expired once: one system audit row, one BR-NOT-15 notice, never listed by two runs.
// Authorization and data, not layout: runs once (1280 px). Own fictional fixtures (16-letter tokens); the cron
// fixtures live in a private 1993 window that no other spec's clock reaches before (the J2 cron step runs at a 1996
// clock and may legitimately expire them first, so the assertions are about "exactly once", not about which run did
// it). Skips remotely: direct DB fixtures and the cron `now` clock (test/dev only).
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { TEST_PASSWORD, createUser, db } from "../auth/helpers";
import { NEEDS_DB, REMOTE, authPost } from "../remote";

const ONCE = "chromium-1280";
const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_DB);
  test.skip(test.info().project.name !== ONCE, "server-side races, one width is enough");
});

const contexts: APIRequestContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.dispose()));
});

async function newCtx(): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": ip(), origin: new URL(use.baseURL!).origin },
  });
  contexts.push(ctx);
  return ctx;
}
async function userCtx(email: string) {
  const ctx = await newCtx();
  const r = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(r.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

interface Res {
  status: number;
  reason: string | null;
  replayed: boolean;
  body: Record<string, unknown> | null;
}
async function post(ctx: APIRequestContext, url: string, data: unknown = {}, headers: Record<string, string> = {}): Promise<Res> {
  const res = await ctx.post(url, { data, headers });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const reason = (body?.error as { details?: { reason?: string } } | undefined)?.details?.reason ?? null;
  return { status: res.status(), reason, replayed: res.headers()["idempotent-replayed"] === "true", body };
}
const accept = (ctx: APIRequestContext, qt: string, key: string = randomUUID()) =>
  post(ctx, `/api/v1/buyer/quotations/${qt}/accept`, {}, { "idempotency-key": key });
const orderIdOf = (r: Res) => (r.body?.order as { id?: string } | undefined)?.id ?? null;

// ---- fixtures ------------------------------------------------------------------------------------------------------

async function parties() {
  const t = token();
  const buyerCompany = await db.buyerCompany.create({
    data: { id: randomUUID(), name: `Race Buyer ${t} GmbH (fictional)`, businessType: "importer", country: "DE", city: "Hamburg" },
  });
  const owner = await createUser({ tag: `m3race-bo-${t.slice(0, 6)}`, name: "Race buyer owner (fictional)" });
  const manager = await createUser({ tag: `m3race-bm-${t.slice(0, 6)}`, name: "Race buyer manager (fictional)" });
  for (const [u, role] of [
    [owner, "owner"],
    [manager, "manager"],
  ] as const) {
    await db.membership.create({ data: { id: randomUUID(), userId: u.id, companyKind: "buyer", buyerCompanyId: buyerCompany.id, role } });
  }
  const supplier = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Race Supplier ${t} Ltd (fictional)`,
      brandName: `Race ${t}`,
      slug: `m3-race-${t}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  const supOwner = await createUser({ tag: `m3race-so-${t.slice(0, 6)}`, name: "Race supplier owner (fictional)" });
  await db.membership.create({ data: { id: randomUUID(), userId: supOwner.id, companyKind: "supplier", supplierCompanyId: supplier.id, role: "owner" } });
  return { t, buyerCompanyId: buyerCompany.id, owner, manager, supplierId: supplier.id, supOwner };
}
type Parties = Awaited<ReturnType<typeof parties>>;

async function rfq(p: Parties, o: { status?: string; deadline?: Date } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: p.buyerCompanyId,
      createdById: p.owner.id,
      title: `Race jute totes ${token()} (fictional)`,
      description: "<p>Natural jute, 40 x 35 cm (fictional).</p>",
      quantity: 2000,
      unit: "pcs",
      incoterm: "FOB",
      currency: "USD",
      destinationCountry: "DE",
      destinationPort: "Hamburg",
      deadline: o.deadline ?? new Date(Date.now() + 10 * 86_400_000),
      status: (o.status ?? "quotes_received") as never,
      publishedAt: new Date(),
    },
  });
}
async function inquiry(p: Parties) {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId: p.buyerCompanyId, supplierId: p.supplierId, createdById: p.owner.id, status: "quoted" },
  });
}
async function quotation(p: Parties, o: { rfqId?: string; inquiryId?: string; validUntil?: Date; status?: "submitted" | "revised" }) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: p.supplierId,
      buyerCompanyId: p.buyerCompanyId,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 2000,
      unit: "pcs",
      unitPriceMinor: 150n,
      totalMinor: 300_000n,
      currency: "USD",
      moq: 500,
      leadTimeDays: 30,
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% deposit, 70% before shipment",
      validUntil: o.validUntil ?? new Date("2099-12-31"),
      status: o.status ?? "submitted",
      submittedAt: new Date(),
    },
  });
}
const ordersOf = (quotationId: string) => db.order.findMany({ where: { quotationId } });
const actionsOf = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);

// ---- 1-3. BQT-06 races ---------------------------------------------------------------------------------------------

test.describe("@WF-019 @WF-018 @WF-118 BQT-06 accept under concurrency", () => {
  test("@WF-019 Owner and Manager accept the same inquiry quotation at once: one 200, one 409, exactly one order", async () => {
    const p = await parties();
    const [ownerApi, managerApi] = await Promise.all([userCtx(p.owner.email), userCtx(p.manager.email)]);
    for (let round = 0; round < 3; round += 1) {
      const inq = await inquiry(p);
      const q = await quotation(p, { inquiryId: inq.id });
      const results = await Promise.all([accept(ownerApi, q.publicId), accept(managerApi, q.publicId)]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses, JSON.stringify(results.map((r) => r.body))).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.reason).toBe("invalid_state_transition");

      const orders = await ordersOf(q.id);
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ status: "pending_supplier_acceptance", buyerCompanyId: p.buyerCompanyId, supplierId: p.supplierId });
      expect(orders[0]!.totalMinor).toBe(300_000n);
      expect(orderIdOf(results.find((r) => r.status === 200)!)).toBe(orders[0]!.publicId);
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("accepted");
      expect(await actionsOf(q.id)).toEqual(["quotation.accepted"]);
      expect((await actionsOf(orders[0]!.id)).filter((a) => a === "order.created")).toHaveLength(1);
      // BR-NOT-06: one order-created notice per buyer member and one for the supplier member, not one per request.
      for (const userId of [p.owner.id, p.manager.id]) {
        const n = await db.notification.count({
          where: { userId, type: "order.created_buyer", data: { path: ["orderId"], equals: orders[0]!.publicId } },
        });
        expect(n, `order.created_buyer for ${userId}`).toBe(1);
      }
      expect(
        await db.notification.count({
          where: { userId: p.supOwner.id, type: "order.created_supplier", data: { path: ["orderId"], equals: orders[0]!.publicId } },
        }),
      ).toBe(1);
    }
  });

  test("@WF-018 the same Idempotency-Key sent twice at once creates one order; a later retry replays it", async () => {
    const p = await parties();
    const ownerApi = await userCtx(p.owner.email);
    for (let round = 0; round < 3; round += 1) {
      const r = await rfq(p);
      const q = await quotation(p, { rfqId: r.id });
      const key = `race-${token()}`;
      const results = await Promise.all([accept(ownerApi, q.publicId, key), accept(ownerApi, q.publicId, key)]);
      for (const res of results) {
        // The duplicate either waits for nothing (409 in progress) or finds the stored answer (200 replay).
        expect(
          res.status === 200 || (res.status === 409 && res.reason === "idempotency_in_progress"),
          `${res.status} ${res.reason}`,
        ).toBe(true);
      }
      expect(results.filter((res) => res.status === 200 && !res.replayed)).toHaveLength(1);
      const orders = await ordersOf(q.id);
      expect(orders).toHaveLength(1);
      for (const res of results.filter((x) => x.status === 200)) expect(orderIdOf(res)).toBe(orders[0]!.publicId);
      expect(await actionsOf(q.id)).toEqual(["quotation.accepted"]);
      expect((await actionsOf(r.id)).filter((a) => a === "rfq.awarded")).toHaveLength(1);

      const retry = await accept(ownerApi, q.publicId, key);
      expect(retry.status).toBe(200);
      expect(retry.replayed).toBe(true);
      expect(orderIdOf(retry)).toBe(orders[0]!.publicId);
      expect(await ordersOf(q.id)).toHaveLength(1);
    }
  });

  test("@WF-018 @WF-048 accept racing the supplier's withdraw: exactly one wins and the records agree", async () => {
    const p = await parties();
    const [ownerApi, supApi] = await Promise.all([userCtx(p.owner.email), userCtx(p.supOwner.email)]);
    for (let round = 0; round < 4; round += 1) {
      const r = await rfq(p);
      const q = await quotation(p, { rfqId: r.id });
      const [acc, wd] = await Promise.all([
        accept(ownerApi, q.publicId),
        post(supApi, `/api/v1/supplier/quotations/${q.publicId}/withdraw`, { reason: "Capacity booked (fictional)" }),
      ]);
      const detail = JSON.stringify({ accept: [acc.status, acc.reason], withdraw: [wd.status, wd.reason] });
      expect([acc.status, wd.status].sort(), detail).toEqual([200, 409]);
      const loser = acc.status === 409 ? acc : wd;
      expect(loser.reason, detail).toBe("invalid_state_transition");

      const qNow = await db.quotation.findUniqueOrThrow({ where: { id: q.id } });
      const rNow = await db.rfq.findUniqueOrThrow({ where: { id: r.id } });
      const orders = await ordersOf(q.id);
      if (acc.status === 200) {
        expect(qNow.status).toBe("accepted");
        expect(qNow.withdrawnAt).toBeNull();
        expect(rNow.status).toBe("awarded");
        expect(orders).toHaveLength(1);
        expect(await actionsOf(q.id)).toEqual(["quotation.accepted"]);
      } else {
        expect(qNow.status).toBe("withdrawn");
        expect(rNow.status).toBe("quotes_received");
        expect(rNow.awardedQuotationId).toBeNull();
        expect(orders).toHaveLength(0);
        expect(await actionsOf(q.id)).toEqual(["quotation.withdrawn"]);
      }
    }
  });
});

// ---- 4. overlapping cron runs --------------------------------------------------------------------------------------

test.describe("@WF-016 @WF-048 CRON-02 / CRON-03 overlapping runs", () => {
  test("@WF-016 @WF-048 three overlapping runs of each job expire every due quotation and RFQ exactly once", async () => {
    test.setTimeout(90_000);
    const p = await parties();
    const cronAuth = { authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` };
    const NOW = "1993-06-15T06:00:00.000Z";
    const due = new Date("1993-06-01T00:00:00.000Z");

    // CRON-03 targets: live RFQs past their deadline, one with an open quotation (BR-NOT-15 to the supplier).
    const rfqs = [];
    for (const status of ["published", "quotes_received", "shortlisted", "quotes_received"]) {
      rfqs.push(await rfq(p, { status, deadline: due }));
    }
    // CRON-02 targets: open quotations past their validity, on an inquiry (an RFQ source would be expired by CRON-03).
    const quotes = [];
    for (const status of ["submitted", "revised", "submitted", "revised", "submitted"] as const) {
      const inq = await inquiry(p);
      quotes.push(await quotation(p, { inquiryId: inq.id, status, validUntil: due }));
    }
    await quotation(p, { rfqId: rfqs[1]!.id, validUntil: new Date("2099-12-31") });

    const app = await newCtx();
    const run = async (path: string) => {
      const res = await app.get(`${path}?now=${NOW}`, { headers: cronAuth });
      expect(res.status(), await res.text()).toBe(200);
      return ((await res.json()) as { affectedIds: string[] }).affectedIds;
    };
    const [q1, q2, q3, r1, r2, r3] = await Promise.all([
      run("/api/cron/quotations-expire"),
      run("/api/cron/quotations-expire"),
      run("/api/cron/quotations-expire"),
      run("/api/cron/rfqs-expire"),
      run("/api/cron/rfqs-expire"),
      run("/api/cron/rfqs-expire"),
    ]);

    // Never listed twice across the overlapping runs.
    for (const q of quotes) expect([q1, q2, q3].flat().filter((id) => id === q.publicId).length, q.publicId).toBeLessThanOrEqual(1);
    for (const r of rfqs) expect([r1, r2, r3].flat().filter((id) => id === r.publicId).length, r.publicId).toBeLessThanOrEqual(1);

    // Each row expired once: one system audit row and (RFQs) one BR-NOT-15 notice per recipient.
    for (const q of quotes) {
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("expired");
      const rows = await db.auditLog.findMany({ where: { entityId: q.id } });
      expect(rows.map((a) => [a.action, a.actorRole])).toEqual([["quotation.expired", "system"]]);
    }
    for (const r of rfqs) {
      expect((await db.rfq.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("expired");
      const rows = await db.auditLog.findMany({ where: { entityId: r.id } });
      expect(rows.map((a) => [a.action, a.actorRole])).toEqual([["rfq.expired", "system"]]);
      expect(
        await db.notification.count({ where: { userId: p.owner.id, type: "rfq.expired_buyer", data: { path: ["rfqId"], equals: r.publicId } } }),
        `rfq.expired_buyer ${r.publicId}`,
      ).toBe(1);
    }
    expect(
      await db.notification.count({
        where: { userId: p.supOwner.id, type: "rfq.expired_supplier", data: { path: ["rfqId"], equals: rfqs[1]!.publicId } },
      }),
    ).toBe(1);

    // A run after the overlap finds nothing of ours left.
    const after = [...(await run("/api/cron/quotations-expire")), ...(await run("/api/cron/rfqs-expire"))];
    for (const x of [...quotes, ...rfqs]) expect(after).not.toContain(x.publicId);
  });
});
