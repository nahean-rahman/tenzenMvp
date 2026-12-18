// Support console tickets TKT-01…16 (T5-11; WF-077…080; ADR-011 items 1, 8, 10; BR-TKT-01…12/15, BR-NOT-13).
// Every endpoint: role checks per staff role, the verification / moderator category scope (moderator on a ticket outside
// Product listing → 404), cross-tenant requesters, 409 outside WORKFLOWS, audit + ticket_events rows in the same
// transaction, and the read-only "view as" overlay (403 impersonation_read_only + `impersonation.write_refused`).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@tenzen/db";
import { supportTicketMessagePageSchema, supportTicketMessageSchema, supportTicketPageSchema, supportTicketSchema, TICKET_CATEGORIES, ticketEscalationSchema, ticketScopeKey, type StaffRole } from "@tenzen/shared";
import { DELETE as endImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as myTicket } from "../../apps/web/src/app/api/v1/me/tickets/[ticketId]/route";
import { GET as dashboard } from "../../apps/web/src/app/api/v1/support/dashboard/route";
import { POST as closeEsc } from "../../apps/web/src/app/api/v1/support/escalations/[escalationId]/close/route";
import { GET as listEsc } from "../../apps/web/src/app/api/v1/support/escalations/route";
import { GET as lookup } from "../../apps/web/src/app/api/v1/support/lookup/route";
import { POST as assign } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/assign/route";
import { POST as unassign } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/unassign/route";
import { POST as escalate } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/escalate/route";
import { POST as merge } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/merge/route";
import { GET as listMsgs, POST as postMsg } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/messages/route";
import { POST as reopen } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/reopen/route";
import { GET as getTicket, PATCH as patchTicket } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/route";
import { POST as setStatus } from "../../apps/web/src/app/api/v1/support/tickets/[ticketId]/status/route";
import { POST as bulk } from "../../apps/web/src/app/api/v1/support/tickets/bulk/route";
import { GET as list, POST as create } from "../../apps/web/src/app/api/v1/support/tickets/route";
import { slaDueDates } from "../../apps/web/src/server/services/ticket-sla";
import { TICKET_SCOPE_KEY_SQL } from "../../apps/web/src/server/services/ticket-state/category-sql";
import { ticketCategoryInSql, ticketCategoryOf } from "../../apps/web/src/server/services/tickets";
import { call, createUser, db, json, type Jar } from "./_helpers";
import { staffWithout2fa } from "./_staff";
import { withFlag } from "./_verification";
import { ALL_STAFF, auditOf, makeOrder, makeTicket, requesters, staffByRole, ticketUpload, type Staff } from "./_support";

afterAll(async () => db.$disconnect());

const T = "/api/v1/support/tickets";
const DAY = 86_400_000;
const RUN = randomUUID().slice(0, 8);

let staff: Record<StaffRole, Staff>;
let req: Awaited<ReturnType<typeof requesters>>;

beforeAll(async () => {
  staff = await staffByRole(`tkt-${RUN}`);
  req = await requesters(`tkt-${RUN}`);
});

const g = (h: Parameters<typeof call>[0], path: string, jar: Jar | undefined, params: Record<string, string> = {}) => call(h, path, { jar, params });
const p = (h: Parameters<typeof call>[0], path: string, jar: Jar | undefined, body: unknown, params: Record<string, string> = {}) =>
  call(h, path, { jar, body, params, method: "POST" });
const tp = (id: string) => ({ ticketId: id });

const buyerTicket = (o: Partial<Parameters<typeof makeTicket>[0]> = {}) =>
  makeTicket({ requesterId: req.buyer.id, companyKind: "buyer", buyerCompanyId: req.buyer.company.id, subject: `Ticket ${RUN} ${randomUUID().slice(0, 6)}`, ...o });

// ---- TKT-02 / TKT-04 scope ----------------------------------------------------------------------------------------------

describe("TKT-02 / TKT-04 list, detail and category scope", () => {
  it("every staff role lists within scope; verification and moderator are category-scoped; escalations widen the scope", async () => {
    const tag = `scope-${randomUUID().slice(0, 6)}`;
    const ver = await buyerTicket({ category: "verification", subject: `${tag} verification` });
    const pl = await buyerTicket({ category: "product_listing", subject: `${tag} listing` });
    const ord = await buyerTicket({ category: "order", subject: `${tag} order` });
    const escalated = await buyerTicket({ category: "payment_settlement", subject: `${tag} escalated` });
    await db.ticketEscalation.create({ data: { ticketId: escalated.id, targetTeam: "verification", reason: "Check the trade licence (fictional)." } });
    const ids = async (role: StaffRole) => {
      const res = await g(list, `${T}?q=${tag}&limit=50`, staff[role].jar);
      expect(res.status, role).toBe(200);
      const body = supportTicketPageSchema.parse(await json(res));
      return body.items.map((i) => i.id).sort();
    };
    const all = [ver, pl, ord, escalated].map((t) => t.publicId).sort();
    for (const role of ["super_admin", "support", "operations", "finance", "disputes"] as const) expect(await ids(role), role).toEqual(all);
    expect(await ids("verification")).toEqual([ver.publicId, escalated.publicId].sort());
    expect(await ids("moderator")).toEqual([pl.publicId]);

    // TKT-04: moderator on a ticket outside Product listing → 404 (T5-11 AC); verification reads the escalated one.
    expect((await g(getTicket, `${T}/${ord.publicId}`, staff.moderator.jar, tp(ord.publicId))).status).toBe(404);
    expect((await g(getTicket, `${T}/${pl.publicId}`, staff.moderator.jar, tp(pl.publicId))).status).toBe(200);
    expect((await g(getTicket, `${T}/${escalated.publicId}`, staff.verification.jar, tp(escalated.publicId))).status).toBe(200);
    expect((await g(getTicket, `${T}/${ord.publicId}`, staff.verification.jar, tp(ord.publicId))).status).toBe(404);
    expect((await g(getTicket, `${T}/TKT-99999999`, staff.support.jar, tp("TKT-99999999"))).status).toBe(404);
    expect((await g(getTicket, `${T}/nope`, staff.support.jar, tp("nope"))).status).toBe(404);
  });

  it("S-12: a ticket's previousTickets list only the requester's tickets inside the caller's scope (category or escalated to their team)", async () => {
    const tag = `prev-${randomUUID().slice(0, 6)}`;
    const requester = await createUser({ name: `Prev ${tag}` });
    const mk = (category: string) => makeTicket({ requesterId: requester.id, category, subject: `${tag} ${category}` });
    const current = await mk("verification");
    const otherVer = await mk("Verification");
    const payment = await mk("payment");
    const dispute = await mk("dispute");
    const escalated = await mk("order");
    await db.ticketEscalation.create({ data: { ticketId: escalated.id, targetTeam: "verification", reason: "Check the licence (fictional)." } });
    const prev = async (role: StaffRole) => {
      const r = await g(getTicket, `${T}/${current.publicId}`, staff[role].jar, tp(current.publicId));
      expect(r.status, role).toBe(200);
      return supportTicketSchema.parse(await json(r)).previousTickets.map((x) => x.id).sort();
    };
    // Verification: its category (display case included) plus the ticket escalated to its team; never payment or dispute.
    expect(await prev("verification")).toEqual([otherVer.publicId, escalated.publicId].sort());
    // Unscoped readers keep the full history.
    expect(await prev("support")).toEqual([otherVer.publicId, payment.publicId, dispute.publicId, escalated.publicId].sort());
  });

  it("WF-078: display-case stored categories (seed 'Verification', 'Product Listing') stay in scope, in the filter, queue and views", async () => {
    const tag = `case-${randomUUID().slice(0, 6)}`;
    const ver = await buyerTicket({ category: "Verification", subject: `${tag} verification` });
    const pl = await buyerTicket({ category: "Product Listing", subject: `${tag} listing` });
    const plDash = await buyerTicket({ category: " product-listing ", subject: `${tag} listing dash` });
    const pay = await buyerTicket({ category: "Payment & settlement", subject: `${tag} payment` });
    const near = await buyerTicket({ category: "Verifications", subject: `${tag} near miss` });
    const ids = async (role: StaffRole, qs = "") => {
      const res = await g(list, `${T}?q=${tag}&limit=50${qs}`, staff[role].jar);
      expect(res.status, `${role} ${qs}`).toBe(200);
      return supportTicketPageSchema.parse(await json(res)).items.map((i) => i.id).sort();
    };
    // Scope = exactly what the detail check (`can()`) opens: list and detail agree for every row.
    expect(await ids("verification")).toEqual([ver.publicId]);
    expect(await ids("moderator")).toEqual([pl.publicId, plDash.publicId].sort());
    for (const [role, t, ok] of [
      ["verification", ver, true],
      ["verification", near, false],
      ["verification", pl, false],
      ["moderator", pl, true],
      ["moderator", plDash, true],
      ["moderator", ver, false],
      ["moderator", pay, false],
    ] as const) {
      expect((await g(getTicket, `${T}/${t.publicId}`, staff[role].jar, tp(t.publicId))).status, `${role} ${t.category}`).toBe(ok ? 200 : 404);
    }
    // The DTO category is the normalised value.
    const verBody = supportTicketSchema.parse(await json(await g(getTicket, `${T}/${ver.publicId}`, staff.verification.jar, tp(ver.publicId))));
    expect(verBody.category).toBe("verification");

    // `category=` filter matches the DTO category (`ticketCategoryOf`), whatever the stored case or label.
    expect(await ids("support", "&category=verification")).toEqual([ver.publicId]);
    expect(await ids("support", "&category=product_listing")).toEqual([pl.publicId, plDash.publicId].sort());
    expect(await ids("support", "&category=payment_settlement")).toEqual([pay.publicId]);
    expect(await ids("support", "&category=other")).toEqual([near.publicId]);
    expect(await ids("support", "&category=order")).toEqual([]);
    // Filter inside a scope never widens it.
    expect(await ids("moderator", "&category=verification")).toEqual([]);
    expect(await ids("verification", "&category=verification")).toEqual([ver.publicId]);

    // Saved-view counts and the WF-080 queue use the same scope.
    const body = await json(await g(list, `${T}?view=queue&q=${tag}`, staff.verification.jar));
    expect(body.items.map((i: { id: string }) => i.id)).toEqual([ver.publicId]);
    expect(body.queue.byCategory.map((c: { category: string }) => c.category)).not.toContain("product_listing");
    expect(body.queue.byCategory).toContainEqual({ category: "verification", unassigned: expect.any(Number) });
  });

  it("the SQL category keys equal their TypeScript counterparts (`ticketScopeKey`, `ticketCategoryOf`) on every label shape", async () => {
    const labels = ["Verification", " verification ", "VERIFICATION", "Product Listing", "product-listing", "Product  -  listing", "product_listing",
      "Payment & settlement", "Account & login", "Inquiry / RFQ", "Dispute-related", "Technical issue", "Verifications", "", "  ", "-x-", "Other"];
    for (const label of labels) {
      const [row] = await db.$queryRaw<{ scope: string }[]>(Prisma.sql`SELECT ${TICKET_SCOPE_KEY_SQL} AS scope FROM (SELECT ${label}::text AS category) t`);
      expect(row!.scope, JSON.stringify(label)).toBe(ticketScopeKey(label));
      for (const value of TICKET_CATEGORIES) {
        const [hit] = await db.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT ${ticketCategoryInSql([value])} AS ok FROM (SELECT ${label}::text AS category) t`);
        expect(hit!.ok, `${JSON.stringify(label)} in ${value}`).toBe(ticketCategoryOf(label) === value);
      }
    }
  });

  it("401 without a session, 403 for buyers, suppliers and staff without 2FA; 422 for bad filters", async () => {
    expect((await g(list, T, undefined)).status).toBe(401);
    expect((await g(list, T, req.buyer.jar)).status).toBe(403);
    expect((await g(list, T, req.supplier.jar)).status).toBe(403);
    const no2fa = await staffWithout2fa(["support"], `tkt-no2fa-${RUN}`);
    expect((await json(await g(list, T, no2fa.jar))).error.details.reason).toBe("two_factor_required");
    for (const qs of ["view=nope", "limit=0", "sort=random", "priority=extreme", "cursor=garbage"]) expect((await g(list, `${T}?${qs}`, staff.support.jar)).status, qs).toBe(422);
  });

  it("saved views, viewCounts and the WF-080 queue (unassigned by category, agent load); sla_at_risk computed at read time", async () => {
    const tag = `views-${randomUUID().slice(0, 6)}`;
    const unassigned = await buyerTicket({ subject: `${tag} unassigned` });
    const mine = await buyerTicket({ subject: `${tag} mine`, status: "assigned", assigneeId: staff.support.id });
    // High priority created 2 days ago: first response (4 h) long overdue → breached, no CRON-07 needed.
    const late = await buyerTicket({ subject: `${tag} late`, priority: "high", createdAt: new Date(Date.now() - 2 * DAY) });
    const view = async (v: string) => {
      const body = await json(await g(list, `${T}?view=${v}&q=${tag}`, staff.support.jar));
      return { ids: body.items.map((i: { id: string }) => i.id).sort(), body };
    };
    expect((await view("unassigned")).ids).toEqual([late.publicId, unassigned.publicId].sort());
    expect((await view("my_open")).ids).toEqual([mine.publicId]);
    const risk = await view("sla_at_risk");
    expect(risk.ids).toContain(late.publicId);
    expect(risk.body.items.find((i: { id: string }) => i.id === late.publicId).sla).toMatchObject({ indicator: "breached", firstResponseBreached: true });
    const q = await view("queue");
    expect(q.body.queue.byCategory).toContainEqual(expect.objectContaining({ category: "order" }));
    expect(q.body.queue.agentLoad).toContainEqual({ agent: { id: staff.support.id, name: expect.any(String), kind: "staff" }, open: expect.any(Number) });
    expect(Object.keys(q.body.viewCounts).sort()).toEqual(["all", "my_open", "pending_customer", "queue", "resolved_7d", "sla_at_risk", "unassigned", "urgent"]);
    const sorted = await json(await g(list, `${T}?q=${tag}&sort=sla_asc`, staff.support.jar));
    expect(sorted.items[0].id).toBe(late.publicId);
  });

  it("TKT-04 detail: requester card, related order total only (no payment / settlement amounts), timeline, actions per role", async () => {
    const order = await makeOrder(req.buyer.company.id, req.supplier.company.id, req.buyer.id);
    const tk = await buyerTicket({ relatedOrderId: order.id });
    const res = await g(getTicket, `${T}/${tk.publicId}`, staff.support.jar, tp(tk.publicId));
    expect(res.status).toBe(200);
    const body = supportTicketSchema.parse(await json(res));
    expect(body.requesterDetail).toMatchObject({ userId: req.buyer.id, kind: "buyer", company: { name: req.buyer.company.name } });
    expect(body.related).toMatchObject({ type: "order", id: order.publicId, amount: { amountMinor: 1_050_000, currency: "USD" } });
    expect(JSON.stringify(body)).not.toMatch(/netMinor|grossMinor|receivedAmount|refundAmount|bankLast4/);
    expect(body.actions).toMatchObject({ assign: true, close: true, merge: true, reply: true, escalate: true, resolve: false });
    const ops = supportTicketSchema.parse(await json(await g(getTicket, `${T}/${tk.publicId}`, staff.operations.jar, tp(tk.publicId))));
    expect(ops.actions).toMatchObject({ assign: false, close: false, merge: false, reply: true, escalate: true, changePriority: false });
  });
});

// ---- TKT-03 ---------------------------------------------------------------------------------------------------------

describe("TKT-03 create on behalf", () => {
  const body = (o: Record<string, unknown> = {}) => ({
    requesterUserId: req.buyer.id,
    workspace: "buyer",
    channel: "phone",
    category: "order",
    subject: "Called about the booking date",
    description: "The buyer called: the booking date needs to move (fictional).",
    ...o,
  });

  it("Super Admin and Support create (Open, BR-TKT-02 dues, audit, timeline, requester notified); other staff 403", async () => {
    const order = await makeOrder(req.buyer.company.id, req.supplier.company.id, req.buyer.id);
    const file = await ticketUpload(staff.support.id);
    const res = await p(create, T, staff.support.jar, body({ channel: "internal", priority: "high", related: { type: "order", id: order.publicId }, attachmentUploadIds: [file.id] }));
    expect(res.status).toBe(201);
    const t = supportTicketSchema.parse(await json(res));
    expect(t).toMatchObject({ status: "open", channel: "internal", priority: "high", related: { id: order.publicId }, requester: { kind: "buyer" } });
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    expect(row.firstResponseDue!.getTime() - row.createdAt.getTime()).toBe(4 * 3_600_000);
    expect(await auditOf(row.id)).toEqual(["ticket.created"]);
    expect(await db.ticketEvent.count({ where: { ticketId: row.id, kind: "status_changed", fromStatus: null, toStatus: "open" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: req.buyer.id, type: "ticket.updated_buyer", link: { contains: t.id } } })).toBe(1);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: file.id } })).attachedId).toBe(row.id);

    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect((await p(create, T, staff[role].jar, body())).status, role).toBe(403);
    }
    expect((await p(create, T, req.buyer.jar, body())).status).toBe(403);
    const sa = await p(create, T, staff.super_admin.jar, body({ assigneeId: staff.support.id }));
    expect(sa.status).toBe(201);
    const saT = await json(sa);
    expect(saT).toMatchObject({ status: "assigned", assignee: { id: staff.support.id } });
    const saRow = await db.ticket.findUniqueOrThrow({ where: { publicId: saT.id } });
    expect(await auditOf(saRow.id)).toEqual(["ticket.created", "ticket.assigned"]);
  });

  it("422: unknown or inactive requester, workspace without membership, another company's order, unassignable assignee, web channel", async () => {
    const otherOrder = await makeOrder(req.otherBuyer.company.id, req.supplier.company.id, req.otherBuyer.id);
    const inactive = await createUser({ status: "suspended" });
    const cases: [string, Record<string, unknown>][] = [
      ["requesterUserId", { requesterUserId: randomUUID() }],
      ["requesterUserId", { requesterUserId: inactive.id }],
      ["workspace", { workspace: "supplier" }],
      ["related.id", { related: { type: "order", id: otherOrder.publicId } }],
      ["related.id", { related: { type: "rfq", id: "RFQ-99999999" } }],
      ["assigneeId", { assigneeId: staff.moderator.id }],
      ["assigneeId", { assigneeId: req.buyer.id }],
      ["channel", { channel: "web" }],
    ];
    for (const [path, over] of cases) {
      const res = await p(create, T, staff.support.jar, body(over));
      expect(res.status, JSON.stringify(over)).toBe(422);
      expect((await json(res)).error.details.issues[0].path, JSON.stringify(over)).toBe(path);
    }
  });
});

// ---- TKT-05 / TKT-06 / TKT-07 -------------------------------------------------------------------------------------------

describe("TKT-05 update, TKT-06 assign, TKT-07 status", () => {
  it("TKT-06: Open → Assigned (BR-TKT-10), same assignee is a no-op, reassignment audited, Resolved → 409, other staff 403", async () => {
    const tk = await buyerTicket();
    const r1 = await p(assign, `${T}/${tk.publicId}/assign`, staff.support.jar, { assigneeId: staff.operations.id }, tp(tk.publicId));
    expect(r1.status).toBe(200);
    expect(await json(r1)).toMatchObject({ status: "assigned", assignee: { id: staff.operations.id }, version: 2 });
    expect(await db.notification.count({ where: { userId: staff.operations.id, type: "ticket.updated_agent" } })).toBeGreaterThanOrEqual(1);
    expect((await p(assign, `${T}/${tk.publicId}/assign`, staff.support.jar, { assigneeId: staff.operations.id }, tp(tk.publicId))).status).toBe(200);
    expect(await auditOf(tk.id)).toEqual(["ticket.assigned"]);
    const r3 = await p(assign, `${T}/${tk.publicId}/assign`, staff.super_admin.jar, { assigneeId: staff.support.id }, tp(tk.publicId));
    expect(await json(r3)).toMatchObject({ status: "assigned", assignee: { id: staff.support.id }, version: 3 });
    expect(await auditOf(tk.id)).toEqual(["ticket.assigned", "ticket.assigned"]);
    expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "assigned" } })).toBe(2);
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect((await p(assign, `${T}/${tk.publicId}/assign`, staff[role].jar, { assigneeId: staff.support.id }, tp(tk.publicId))).status, role).toBe(403);
    }
    const done = await buyerTicket({ status: "resolved" });
    const r4 = await p(assign, `${T}/${done.publicId}/assign`, staff.support.jar, { assigneeId: staff.support.id }, tp(done.publicId));
    expect(r4.status).toBe(409);
    expect((await json(r4)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "ticket", currentStatus: "resolved" });
    // A moderator cannot work an Order ticket: not assignable.
    expect((await p(assign, `${T}/${tk.publicId}/assign`, staff.support.jar, { assigneeId: staff.moderator.id }, tp(tk.publicId))).status).toBe(422);
  });

  it("TKT-17 (B-30, approved D-31): Assigned → Open back to the queue, assignee cleared, audited; manage only; 409 from any other status", async () => {
    const tk = await buyerTicket({ status: "assigned", assigneeId: staff.operations.id });
    const before = supportTicketSchema.parse(await json(await g(getTicket, `${T}/${tk.publicId}`, staff.support.jar, tp(tk.publicId))));
    expect(before.actions.unassign).toBe(true);
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect((await p(unassign, `${T}/${tk.publicId}/unassign`, staff[role].jar, {}, tp(tk.publicId))).status, role).toBe(403);
    }
    const r = await p(unassign, `${T}/${tk.publicId}/unassign`, staff.support.jar, { note: "Back to the queue for the shipping team." }, tp(tk.publicId));
    expect(r.status).toBe(200);
    const body = supportTicketSchema.parse(await json(r));
    expect(body).toMatchObject({ status: "open", assignee: null });
    expect(body.actions).toMatchObject({ unassign: false, assign: true });
    expect(await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).toMatchObject({ status: "open", assigneeId: null });
    expect(await auditOf(tk.id)).toEqual(["ticket.unassigned"]);
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: tk.id, action: "ticket.unassigned" } });
    expect(row).toMatchObject({ actorId: staff.support.id, before: expect.objectContaining({ status: "assigned", assigneeId: staff.operations.id }) });
    expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "status_changed", fromStatus: "assigned", toStatus: "open" } })).toBe(1);
    // Back in the queue: a manager assigns it again.
    expect(await json(await p(assign, `${T}/${tk.publicId}/assign`, staff.super_admin.jar, { assigneeId: staff.support.id }, tp(tk.publicId)))).toMatchObject({ status: "assigned", assignee: { id: staff.support.id } });
    // Only from Assigned (the five statuses are fixed; Open, Pending, Resolved and Closed have no unassign).
    for (const status of ["open", "pending", "resolved", "closed"] as const) {
      const other = await buyerTicket({ status, ...(status === "open" ? {} : { assigneeId: staff.support.id }) });
      const res = await p(unassign, `${T}/${other.publicId}/unassign`, staff.support.jar, {}, tp(other.publicId));
      expect(res.status, status).toBe(409);
      expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "ticket", currentStatus: status });
    }
    expect((await p(unassign, `${T}/${tk.publicId}/unassign`, staff.support.jar, { note: "" }, tp(tk.publicId))).status).toBe(422);
  });

  it("TKT-07: pending pauses, resume pushes, resolve needs type + summary (BR-TKT-04), close needs manage; 409 outside WORKFLOWS", async () => {
    const tk = await buyerTicket({ status: "assigned", assigneeId: staff.support.id });
    const st = (jar: Jar, b: unknown) => p(setStatus, `${T}/${tk.publicId}/status`, jar, b, tp(tk.publicId));
    expect((await st(staff.operations.jar, { to: "pending", note: "Waiting for the buyer's packing list." })).status).toBe(200);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).slaPausedAt).not.toBeNull();
    const detail = supportTicketSchema.parse(await json(await g(getTicket, `${T}/${tk.publicId}`, staff.support.jar, tp(tk.publicId))));
    expect(detail.sla.indicator).toBe("paused");
    expect((await st(staff.support.jar, { to: "assigned" })).status).toBe(200);
    const resolveBad = await st(staff.support.jar, { to: "resolved", resolutionType: "answered" });
    expect(resolveBad.status).toBe(422);
    expect((await json(resolveBad)).error.details.issues[0].path).toBe("resolutionSummary");
    const ok = await st(staff.support.jar, { to: "resolved", resolutionType: "fixed", resolutionSummary: "Booking moved to 24 Nov 2026 (fictional)." });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ status: "resolved", resolution: { type: "fixed" }, sla: { indicator: "stopped" } });
    expect(await auditOf(tk.id)).toEqual(["ticket.pending", "ticket.resumed", "ticket.resolved"]);
    expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "status_changed" } })).toBe(3);
    expect(await db.notification.count({ where: { userId: req.buyer.id, type: "ticket.updated_buyer", link: { contains: tk.publicId } } })).toBe(3);
    // Resolved → Closed is the job's (auto_close) or merge; a staff close is 409.
    const closeResolved = await st(staff.support.jar, { to: "closed" });
    expect(closeResolved.status).toBe(409);

    const open = await buyerTicket();
    const so = (jar: Jar, b: unknown) => p(setStatus, `${T}/${open.publicId}/status`, jar, b, tp(open.publicId));
    expect((await so(staff.support.jar, { to: "pending" })).status).toBe(409);
    expect((await so(staff.operations.jar, { to: "closed" })).status).toBe(403);
    expect((await so(staff.moderator.jar, { to: "closed" })).status).toBe(404);
    expect((await so(staff.support.jar, { to: "closed", note: "Duplicate of a phone call (fictional)." })).status).toBe(200);
    expect(await auditOf(open.id)).toEqual(["ticket.closed"]);
    expect((await so(staff.support.jar, { to: "open" })).status).toBe(422);
  });

  it("TKT-05: priority needs manage (403 with fields), re-derives dues; category / related need work; stale version 409; closed 409", async () => {
    const tk = await buyerTicket({ category: "verification" });
    const path = `${T}/${tk.publicId}`;
    const patch = (jar: Jar, b: unknown) => call(patchTicket, path, { jar, body: b, method: "PATCH", params: tp(tk.publicId) });
    const denied = await patch(staff.verification.jar, { priority: "urgent", category: "account_login", version: 1 });
    expect(denied.status).toBe(403);
    expect((await json(denied)).error.details).toMatchObject({ reason: "missing_permission", fields: ["priority"] });
    const ok = await patch(staff.support.jar, { priority: "urgent", version: 1 });
    expect(ok.status).toBe(200);
    const row = await db.ticket.findUniqueOrThrow({ where: { id: tk.id } });
    expect(row.resolutionDue).toEqual(slaDueDates("urgent", row.createdAt).resolutionDue);
    expect(row.version).toBe(2);
    expect((await patch(staff.support.jar, { priority: "low", version: 1 })).status).toBe(409);
    const cat = await patch(staff.verification.jar, { category: "account_login", version: 2 });
    expect(cat.status).toBe(200);
    expect(await auditOf(tk.id)).toEqual(["ticket.updated", "ticket.updated"]);
    expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "priority_changed" } })).toBe(1);
    // Now outside the verification scope.
    expect((await patch(staff.verification.jar, { category: "verification", version: 3 })).status).toBe(404);
    expect((await patch(staff.support.jar, { related: { type: "order", id: "ORD-99999999" }, version: 3 })).status).toBe(422);
    // T5-28 (review R7): as TKT-03, only a record of the ticket's company links (cross-tenant → 422 unavailable).
    const otherOrder = await makeOrder(req.otherBuyer.company.id, req.supplier.company.id, req.otherBuyer.id);
    const cross = await patch(staff.support.jar, { related: { type: "order", id: otherOrder.publicId }, version: 3 });
    expect(cross.status).toBe(422);
    expect((await json(cross)).error.details.issues[0]).toMatchObject({ path: "related.id", code: "unavailable" });
    const ownOrder = await makeOrder(req.buyer.company.id, req.supplier.company.id, req.buyer.id);
    const own = await patch(staff.support.jar, { related: { type: "order", id: ownOrder.publicId }, version: 3 });
    expect(own.status).toBe(200);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).relatedId).toBe(ownOrder.id);
    const closed = await buyerTicket({ status: "closed" });
    const c = await call(patchTicket, `${T}/${closed.publicId}`, { jar: staff.support.jar, body: { priority: "high", version: 1 }, method: "PATCH", params: tp(closed.publicId) });
    expect(c.status).toBe(409);
  });
});

// ---- TKT-08 / TKT-09 ------------------------------------------------------------------------------------------------

describe("TKT-08 / TKT-09 conversation", () => {
  it("reply sets the first response and notifies the requester; internal notes stay staff-only (BR-TKT-08) and notify nobody", async () => {
    const tk = await buyerTicket({ status: "assigned", assigneeId: staff.support.id });
    const path = `${T}/${tk.publicId}/messages`;
    const before = await db.notification.count({ where: { userId: req.buyer.id } });
    const note = await p(postMsg, path, staff.support.jar, { body: "Internal: supplier confirmed by phone.", internal: true }, tp(tk.publicId));
    expect(note.status).toBe(201);
    expect(supportTicketMessageSchema.parse(await json(note))).toMatchObject({ internal: true, author: { kind: "agent" } });
    expect(await db.notification.count({ where: { userId: req.buyer.id } })).toBe(before);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).firstRespondedAt).toBeNull();
    const file = await ticketUpload(staff.support.id);
    const reply = await p(postMsg, path, staff.support.jar, { body: "We moved the booking (fictional).", attachmentUploadIds: [file.id] }, tp(tk.publicId));
    expect(reply.status).toBe(201);
    expect((await json(reply)).attachments[0].uploadId).toBe(file.id);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).firstRespondedAt).not.toBeNull();
    expect(await db.notification.count({ where: { userId: req.buyer.id, type: "ticket.updated_buyer" } })).toBeGreaterThan(0);
    expect(await auditOf((await db.ticketMessage.findFirstOrThrow({ where: { ticketId: tk.id, isInternal: true } })).id)).toEqual(["ticket_message.created"]);
    expect((await db.ticketEvent.findMany({ where: { ticketId: tk.id }, orderBy: { occurredAt: "asc" } })).map((e) => [e.kind, e.visibility])).toEqual([
      ["internal_note", "staff"],
      ["replied", "parties"],
    ]);

    const staffView = await json(await g(listMsgs, path, staff.support.jar, tp(tk.publicId)));
    expect(staffView.items.map((m: { internal: boolean }) => m.internal)).toEqual([false, true, false]);
    const mine = await json(await g(myTicket, `/api/v1/me/tickets/${tk.publicId}`, req.buyer.jar, tp(tk.publicId)));
    expect(mine.messages.map((m: { body: string }) => m.body)).not.toContain("Internal: supplier confirmed by phone.");
  });

  it("scope: moderator 404, verification reading an escalated ticket may not reply (403); closed 409; another user's upload 422", async () => {
    const tk = await buyerTicket({ category: "order" });
    await db.ticketEscalation.create({ data: { ticketId: tk.id, targetTeam: "verification", reason: "Licence check (fictional)." } });
    const path = `${T}/${tk.publicId}/messages`;
    expect((await g(listMsgs, path, staff.moderator.jar, tp(tk.publicId))).status).toBe(404);
    expect((await p(postMsg, path, staff.moderator.jar, { body: "x" }, tp(tk.publicId))).status).toBe(404);
    expect((await g(listMsgs, path, staff.verification.jar, tp(tk.publicId))).status).toBe(200);
    expect((await p(postMsg, path, staff.verification.jar, { body: "x" }, tp(tk.publicId))).status).toBe(403);
    const foreign = await ticketUpload(req.buyer.id);
    expect((await p(postMsg, path, staff.support.jar, { body: "x", attachmentUploadIds: [foreign.id] }, tp(tk.publicId))).status).toBe(422);
    const closed = await buyerTicket({ status: "closed" });
    const r = await p(postMsg, `${T}/${closed.publicId}/messages`, staff.support.jar, { body: "x" }, tp(closed.publicId));
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "ticket", attemptedAction: "reply" });
  });
});

// ---- TKT-10 / TKT-15 / TKT-16 ---------------------------------------------------------------------------------------------

describe("TKT-10 escalate, TKT-15 list, TKT-16 close", () => {
  // The on-behaviour (B-96 approved, the default) is the next describe; this test keeps the off branch, which
  // production still runs: the case is recorded and listed, nobody is notified.
  it("escalation is a non-status linked case visible to the target team; one open per team; closed by the team with a note (FF_ESCALATION_ROUTING off)", () =>
    withFlag("FF_ESCALATION_ROUTING", false, async () => {
      const tk = await buyerTicket({ status: "assigned", assigneeId: staff.support.id });
      const path = `${T}/${tk.publicId}/escalate`;
      const r = await p(escalate, path, staff.support.jar, { targetTeam: "finance", reason: "Payout question needs Finance." }, tp(tk.publicId));
      expect(r.status).toBe(201);
      const e = ticketEscalationSchema.parse(await json(r));
      expect(e).toMatchObject({ targetTeam: "finance", status: "open", ticket: { id: tk.publicId, status: "assigned" } });
      expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).status).toBe("assigned");
      expect((await p(escalate, path, staff.support.jar, { targetTeam: "finance", reason: "Again" }, tp(tk.publicId))).status).toBe(409);
      expect((await p(escalate, path, staff.support.jar, { targetTeam: "finance", reason: "x" }, tp(tk.publicId))).status).toBe(422);
      expect(await auditOf(tk.id)).toEqual(["ticket.escalated"]);
      expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "escalated", visibility: "staff" } })).toBe(1);
      // FF_ESCALATION_ROUTING off (B-96): nobody is notified.
      expect(await db.notification.count({ where: { userId: staff.finance.id, type: "ticket.escalated_staff" } })).toBe(0);

      const seen = async (role: StaffRole) => (await json(await g(listEsc, `/api/v1/support/escalations?ticketId=${tk.publicId}`, staff[role].jar))).items.map((x: { id: string }) => x.id);
      expect(await seen("finance")).toEqual([e.id]);
      expect(await seen("support")).toEqual([e.id]);
      expect(await seen("super_admin")).toEqual([e.id]);
      expect(await seen("operations")).toEqual([]);
      expect(await seen("moderator")).toEqual([]);
      expect((await g(listEsc, "/api/v1/support/escalations", req.buyer.jar)).status).toBe(403);

      const close = (jar: Jar, body: unknown) => p(closeEsc, `/api/v1/support/escalations/${e.id}/close`, jar, body, { escalationId: e.id });
      expect((await close(staff.operations.jar, { note: "Not ours." })).status).toBe(404);
      expect((await close(staff.support.jar, { note: "Closing for Finance." })).status).toBe(403);
      expect((await close(staff.finance.jar, { note: "x" })).status).toBe(422);
      const ok = await close(staff.finance.jar, { note: "Payout confirmed for 24 Nov 2026 (fictional)." });
      expect(ok.status).toBe(200);
      expect(await json(ok)).toMatchObject({ status: "closed", closedBy: { id: staff.finance.id }, closeNote: "Payout confirmed for 24 Nov 2026 (fictional)." });
      const again = await close(staff.finance.jar, { note: "Twice" });
      expect(again.status).toBe(409);
      expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "close_escalation" });
      expect(await auditOf(tk.id)).toEqual(["ticket.escalated", "ticket.escalation_closed"]);
      // FF_ESCALATION_ROUTING off (B-96): the assignee is not told the escalation closed either.
      expect(await db.notification.count({ where: { userId: staff.support.id, type: "ticket.escalation_closed_agent" } })).toBe(0);
      expect((await g(listEsc, `/api/v1/support/escalations?status=closed&ticketId=${tk.publicId}`, staff.finance.jar)).status).toBe(200);
      // A resolved ticket cannot be escalated.
      const done = await buyerTicket({ status: "resolved" });
      expect((await p(escalate, `${T}/${done.publicId}/escalate`, staff.support.jar, { targetTeam: "operations", reason: "Too late" }, tp(done.publicId))).status).toBe(409);
    }));
});

describe("TKT-10 / TKT-16 with FF_ESCALATION_ROUTING on (B-96 approved by D-31: on by default)", () => {
  it("escalating alerts the target team; closing tells the ticket's assignee (in-app only)", async () => {
    const tk = await buyerTicket({ status: "assigned", assigneeId: staff.support.id });
    const r = await p(escalate, `${T}/${tk.publicId}/escalate`, staff.support.jar, { targetTeam: "finance", reason: "Payout question needs Finance." }, tp(tk.publicId));
    expect(r.status).toBe(201);
    const e = ticketEscalationSchema.parse(await json(r));
    expect(await db.notification.count({ where: { userId: staff.finance.id, type: "ticket.escalated_staff", link: { contains: tk.publicId } } })).toBe(1);
    const ok = await p(closeEsc, `/api/v1/support/escalations/${e.id}/close`, staff.finance.jar, { note: "Payout confirmed (fictional)." }, { escalationId: e.id });
    expect(ok.status).toBe(200);
    const notes = await db.notification.findMany({ where: { type: "ticket.escalation_closed_agent", link: { contains: tk.publicId } } });
    expect(notes.map((n) => n.userId)).toEqual([staff.support.id]);
    expect(notes[0]!.title).toBe(`Escalation of ${tk.publicId} to finance closed`);
    expect(notes[0]!.body).toContain("Payout confirmed (fictional).");
  });
});

// ---- TKT-11 / TKT-12 / TKT-13 ---------------------------------------------------------------------------------------------

describe("TKT-11 merge, TKT-12 reopen, TKT-13 bulk", () => {
  it("merge closes the source as Duplicate, lists its messages on the target; closed / self / merged targets 409; manage only", async () => {
    const a = await buyerTicket();
    const b = await buyerTicket({ status: "assigned", assigneeId: staff.support.id });
    const m = (jar: Jar, src: string, target: string) => p(merge, `${T}/${src}/merge`, jar, { targetTicketId: target }, tp(src));
    expect((await m(staff.operations.jar, a.publicId, b.publicId)).status).toBe(403);
    const r = await m(staff.support.jar, a.publicId, b.publicId);
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ status: "closed", mergedInto: b.publicId, resolution: { type: "duplicate" } });
    expect(await auditOf(a.id)).toEqual(["ticket.merged"]);
    expect(await db.ticketEvent.count({ where: { ticketId: b.id, kind: "merged" } })).toBe(1);
    const msgs = supportTicketMessagePageSchema.parse(await json(await g(listMsgs, `${T}/${b.publicId}/messages`, staff.support.jar, tp(b.publicId))));
    expect(msgs.items).toHaveLength(2);
    // Each message names the ticket it came from (TKT-08, T5-13): the merged source, or null for the target's own.
    const fromA = (await db.ticketMessage.findMany({ where: { ticketId: a.id }, select: { id: true } })).map((x) => x.id);
    for (const item of msgs.items) expect(item.sourceTicketId).toBe(fromA.includes(item.id) ? a.publicId : null);
    expect(msgs.items.map((x) => x.sourceTicketId).sort()).toEqual([a.publicId, null].sort());
    const target = supportTicketSchema.parse(await json(await g(getTicket, `${T}/${b.publicId}`, staff.support.jar, tp(b.publicId))));
    expect(target.mergedTicketIds).toEqual([a.publicId]);
    const c = await buyerTicket();
    expect((await m(staff.support.jar, c.publicId, a.publicId)).status).toBe(409);
    expect((await m(staff.support.jar, c.publicId, c.publicId)).status).toBe(409);
    expect((await m(staff.support.jar, c.publicId, "TKT-99999999")).status).toBe(404);
    // A merged ticket cannot be reopened.
    expect((await p(reopen, `${T}/${a.publicId}/reopen`, staff.support.jar, {}, tp(a.publicId))).status).toBe(409);
  });

  it("T5-28 S5: a scoped reader never sees a merged-in ticket outside its scope; a merge target must be readable (404)", async () => {
    // Support merges an Order ticket into a Product listing ticket: the moderator reads the target, not the source.
    const src = await buyerTicket({ category: "order" });
    const tgt = await buyerTicket({ category: "product_listing" });
    const m = (jar: Jar, a: string, b: string) => p(merge, `${T}/${a}/merge`, jar, { targetTicketId: b }, tp(a));
    expect((await m(staff.support.jar, src.publicId, tgt.publicId)).status).toBe(200);
    const read = async (jar: Jar) =>
      supportTicketMessagePageSchema.parse(await json(await g(listMsgs, `${T}/${tgt.publicId}/messages`, jar, tp(tgt.publicId)))).items;
    expect((await read(staff.support.jar)).map((i) => i.sourceTicketId).sort()).toEqual([src.publicId, null].sort());
    const mod = await read(staff.moderator.jar);
    expect(mod).toHaveLength(1);
    expect(mod[0]!.sourceTicketId).toBeNull();
    // A moderator holding `support.tickets.manage` through a custom role cannot merge into a ticket it cannot read.
    const role = await db.customRole.create({
      data: { name: `Merge probe ${RUN} ${randomUUID().slice(0, 6)}`, createdById: staff.super_admin.id, permissions: { create: [{ permissionKey: "support.tickets.manage" }] } },
    });
    await db.customRoleAssignment.create({ data: { userId: staff.moderator.id, customRoleId: role.id, grantedById: staff.super_admin.id } });
    try {
      const mine = await buyerTicket({ category: "product_listing" });
      const other = await buyerTicket({ category: "order" });
      expect((await m(staff.moderator.jar, mine.publicId, other.publicId)).status).toBe(404);
      expect((await db.ticket.findUniqueOrThrow({ where: { id: mine.id } })).mergedIntoId).toBeNull();
      const inScope = await buyerTicket({ category: "product_listing" });
      expect((await m(staff.moderator.jar, mine.publicId, inScope.publicId)).status).toBe(200);
    } finally {
      await db.customRoleAssignment.deleteMany({ where: { customRoleId: role.id } });
    }
  });

  it("reopen: Resolved and Closed ≤ 30 days → Assigned; Closed > 30 days → new linked ticket (201); Open 409; manage only", async () => {
    const resolved = await buyerTicket({ status: "resolved" });
    const recent = await buyerTicket({ status: "closed", closedAt: new Date(Date.now() - 5 * DAY), assigneeId: staff.operations.id });
    const old = await buyerTicket({ status: "closed", closedAt: new Date(Date.now() - 31 * DAY) });
    const open = await buyerTicket();
    const ro = (jar: Jar, id: string, body?: unknown) => call(reopen, `${T}/${id}/reopen`, { jar, method: "POST", params: tp(id), ...(body ? { body } : {}) });
    expect((await ro(staff.operations.jar, resolved.publicId)).status).toBe(403);
    const r1 = await ro(staff.support.jar, resolved.publicId);
    expect(r1.status).toBe(200);
    expect(await json(r1)).toMatchObject({ status: "assigned", assignee: { id: staff.support.id }, resolution: null });
    const r2 = await ro(staff.support.jar, recent.publicId, { reason: "Buyer called back." });
    expect(await json(r2)).toMatchObject({ status: "assigned", assignee: { id: staff.operations.id } });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: recent.id } })).reopenedCount).toBe(1);
    expect(await auditOf(recent.id)).toEqual(["ticket.reopened"]);
    const r3 = await ro(staff.support.jar, old.publicId);
    expect(r3.status).toBe(201);
    const linked = await json(r3);
    expect(linked).toMatchObject({ status: "open", linkedTicket: old.publicId, subject: old.subject });
    expect(linked.id).not.toBe(old.publicId);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("closed");
    expect((await ro(staff.support.jar, open.publicId)).status).toBe(409);
  });

  it("bulk runs each ticket alone and reports per-ticket results; missing fields 422 before anything; manage only", async () => {
    const a = await buyerTicket();
    const b = await buyerTicket({ status: "resolved" });
    const c = await buyerTicket({ category: "product_listing" });
    const B = "/api/v1/support/tickets/bulk";
    expect((await p(bulk, B, staff.support.jar, { ticketIds: [a.publicId], action: "assign" })).status).toBe(422);
    expect((await p(bulk, B, staff.operations.jar, { ticketIds: [a.publicId], action: "close" })).status).toBe(403);
    const r = await p(bulk, B, staff.support.jar, { ticketIds: [a.publicId, b.publicId, "TKT-99999999"], action: "assign", assigneeId: staff.support.id });
    expect(r.status).toBe(200);
    expect((await json(r)).results).toEqual([
      { ticketId: a.publicId, ok: true, error: null },
      { ticketId: b.publicId, ok: false, error: { code: "CONFLICT", reason: "invalid_state_transition" } },
      { ticketId: "TKT-99999999", ok: false, error: { code: "NOT_FOUND", reason: null } },
    ]);
    const pr = await json(await p(bulk, B, staff.support.jar, { ticketIds: [a.publicId, c.publicId], action: "set_priority", priority: "urgent" }));
    expect(pr.results.every((x: { ok: boolean }) => x.ok)).toBe(true);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: c.id } })).priority).toBe("urgent");
    const cl = await json(await p(bulk, B, staff.super_admin.jar, { ticketIds: [c.publicId], action: "close", note: "Spam (fictional)." }));
    expect(cl.results[0].ok).toBe(true);
    expect(await auditOf(c.id)).toEqual(["ticket.updated", "ticket.closed"]);
  });
});

// ---- TKT-01 / TKT-14 ------------------------------------------------------------------------------------------------

describe("TKT-01 dashboard and TKT-14 lookup", () => {
  it("dashboard for Super Admin and Support only: KPIs, my queue, trend, escalations awaiting me", async () => {
    const tk = await buyerTicket({ status: "assigned", assigneeId: staff.support.id, priority: "urgent" });
    await db.ticketEscalation.create({ data: { ticketId: tk.id, targetTeam: "operations", reason: "Needs a carrier call (fictional)." } });
    const res = await g(dashboard, "/api/v1/support/dashboard?days=7", staff.support.jar);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.kpis.open).toBeGreaterThan(0);
    expect(body.kpis.csat).toBeNull();
    expect(body.myQueue.map((t: { id: string }) => t.id)).toContain(tk.publicId);
    expect(body.trend).toHaveLength(7);
    expect(body.escalationsAwaitingMe.map((e: { ticket: { id: string } }) => e.ticket.id)).toContain(tk.publicId);
    expect((await g(dashboard, "/api/v1/support/dashboard", staff.super_admin.jar)).status).toBe(200);
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect((await g(dashboard, "/api/v1/support/dashboard", staff[role].jar)).status, role).toBe(403);
    }
    expect((await g(dashboard, "/api/v1/support/dashboard?days=3", staff.support.jar)).status).toBe(422);
  });

  it("lookup groups buyers, users and tickets without amounts; Super Admin and Support only", async () => {
    const tk = await buyerTicket();
    const L = (q: string, jar: Jar) => g(lookup, `/api/v1/support/lookup?q=${encodeURIComponent(q)}`, jar);
    const byCompany = await json(await L(req.buyer.company.name, staff.support.jar));
    expect(byCompany.groups.find((x: { type: string }) => x.type === "buyer").items[0]).toMatchObject({ id: req.buyer.company.publicId });
    const byTicket = await json(await call(lookup, `/api/v1/support/lookup?q=${tk.publicId}&types=ticket`, { jar: staff.super_admin.jar }));
    expect(byTicket.groups).toEqual([{ type: "ticket", items: [expect.objectContaining({ id: tk.publicId, link: `/support/tickets/${tk.publicId}` })] }]);
    const byEmail = await json(await L(req.buyer.email, staff.support.jar));
    expect(byEmail.groups.find((x: { type: string }) => x.type === "user").items[0]).toMatchObject({ id: req.buyer.id, sublabel: req.buyer.email });
    expect(JSON.stringify(byCompany)).not.toMatch(/Minor|amount/i);
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) expect((await L("abc", staff[role].jar)).status, role).toBe(403);
    expect((await L("a", staff.support.jar)).status).toBe(422);
  });
});

// ---- Impersonation (ADR-011 item 10, CTO D13) -----------------------------------------------------------------------------

describe("view-as overlay on the support console", () => {
  it("every support write answers 403 impersonation_read_only and is audit-logged; reads are staff-only (403)", async () => {
    const tk = await buyerTicket();
    const viewer = staff.support;
    const started = await json(await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: req.supplier.id, reason: "Fictional support case 77" } }));
    try {
      const writes: [Parameters<typeof call>[0], string, unknown, Record<string, string>][] = [
        [create, T, { requesterUserId: req.buyer.id, channel: "phone", category: "order", subject: "Imp test", description: "Impersonated write (fictional)." }, {}],
        [postMsg, `${T}/${tk.publicId}/messages`, { body: "x" }, tp(tk.publicId)],
        [assign, `${T}/${tk.publicId}/assign`, { assigneeId: viewer.id }, tp(tk.publicId)],
        [setStatus, `${T}/${tk.publicId}/status`, { to: "closed" }, tp(tk.publicId)],
        [escalate, `${T}/${tk.publicId}/escalate`, { targetTeam: "finance", reason: "Imp test" }, tp(tk.publicId)],
        [bulk, `${T}/bulk`, { ticketIds: [tk.publicId], action: "close" }, {}],
      ];
      for (const [h, path, body, params] of writes) {
        const r = await p(h, path, viewer.jar, body, params);
        expect(r.status, path).toBe(403);
        expect((await json(r)).error.details.reason, path).toBe("impersonation_read_only");
      }
      expect(await db.auditLog.count({ where: { entityId: started.id, action: "impersonation.write_refused" } })).toBe(writes.length);
      expect((await g(list, T, viewer.jar)).status).toBe(403);
      expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).status).toBe("open");
    } finally {
      await call(endImp, "/api/v1/admin/impersonation", { method: "DELETE", jar: viewer.jar });
    }
  });
});

it("every staff role is covered by these fixtures", () => {
  expect(Object.keys(staff).sort()).toEqual([...ALL_STAFF].sort());
});
