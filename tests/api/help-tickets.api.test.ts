// HELP-01/02 (published help articles), RTKT-01..04 (requester tickets, WF-030 /buyer/support) and CONT-01 (Contact Us,
// FF_CONTACT_FORM_TICKETS). Ticket rules: BR-TKT-01/02/05/06/08/13 (B-30), BR-TKT-18 (FF_TICKET_CUSTOMER_REOPEN, B-64),
// channel `web` (CTO decision D6), BR-NOT-13 notifications, BR-FILE-03 attachments, audit rows on every state change.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as listArticles } from "../../apps/web/src/app/api/v1/help/articles/route";
import { GET as getArticle } from "../../apps/web/src/app/api/v1/help/articles/[slug]/route";
import { GET as listTickets, POST as createTicket } from "../../apps/web/src/app/api/v1/me/tickets/route";
import { GET as getTicket } from "../../apps/web/src/app/api/v1/me/tickets/[ticketId]/route";
import { POST as reply } from "../../apps/web/src/app/api/v1/me/tickets/[ticketId]/messages/route";
import { POST as contact } from "../../apps/web/src/app/api/v1/contact-requests/route";
import { slaDueDates } from "../../apps/web/src/server/services/ticket-sla";
import { shiftedResolutionDue } from "../../apps/web/src/server/services/ticket-state";
import { type Jar, call, createBuyer, createSupplier, db, freshIp, json } from "./_helpers";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";
import { buyerTeam, makeTicketUpload } from "./_buyer";

afterAll(async () => db.$disconnect());

// ---- HELP ------------------------------------------------------------------------------------------------------------

async function article(category: string, over: { status?: "draft" | "published" | "archived"; title?: string; body?: string; tags?: string[]; deleted?: boolean; daysAgo?: number } = {}) {
  const slug = `help-${randomUUID().slice(0, 8)}`;
  return db.kbArticle.create({
    data: {
      slug,
      title: over.title ?? `How to ${slug}`,
      body: over.body ?? "<p>DRAFT help text restating approved rules.</p>",
      category,
      tags: over.tags ?? [],
      status: over.status ?? "published",
      publishedAt: over.status === "draft" ? null : new Date(Date.now() - (over.daysAgo ?? 1) * 86_400_000),
      deletedAt: over.deleted ? new Date() : null,
    },
  });
}

const H = "/api/v1/help/articles";
const categoryOf = () => `Cat ${randomUUID().slice(0, 6)}`;

describe("HELP-01 list articles", () => {
  it("lists published, non-deleted articles only, newest first, with category counts; no session needed; no-store", async () => {
    const cat = categoryOf();
    const older = await article(cat, { daysAgo: 5 });
    const newer = await article(cat, { daysAgo: 1 });
    await article(cat, { status: "draft" });
    await article(cat, { status: "archived" });
    await article(cat, { deleted: true });
    const res = await call(listArticles, `${H}?category=${encodeURIComponent(cat)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body.items.map((a: { slug: string }) => a.slug)).toEqual([newer.slug, older.slug]);
    expect(body.items[0]).toMatchObject({ id: newer.publicId, title: newer.title, category: cat, excerpt: "DRAFT help text restating approved rules." });
    expect(body.items[0].excerpt).not.toContain("<p>");
    expect(body.categories).toContainEqual({ name: cat, articleCount: 2 });
  });

  it("searches title and body (case-insensitive, typo-tolerant on the title), filters by tag and paginates", async () => {
    const cat = categoryOf();
    const a = await article(cat, { title: "Shipping your verification documents", tags: ["faq"] });
    const b = await article(cat, { body: "<p>Use the PAYMENT schedule page.</p>", tags: ["faq"] });
    await article(cat, { title: "Something else" });
    const q = async (qs: string) => (await json(await call(listArticles, `${H}?category=${encodeURIComponent(cat)}&${qs}`))).items.map((x: { id: string }) => x.id);
    expect(await q("q=verification")).toEqual([a.publicId]);
    expect(await q("q=payment%20schedule")).toEqual([b.publicId]);
    expect(await q("q=verificaton")).toEqual([a.publicId]);
    expect((await q("tag=faq")).sort()).toEqual([a.publicId, b.publicId].sort());
    expect(await q("q=%25")).toEqual([]);
    const p1 = await json(await call(listArticles, `${H}?category=${encodeURIComponent(cat)}&limit=2`));
    expect(p1.items).toHaveLength(2);
    const p2 = await json(await call(listArticles, `${H}?category=${encodeURIComponent(cat)}&limit=2&cursor=${p1.nextCursor}`));
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
  });

  it("422 for invalid parameters", async () => {
    for (const qs of ["tag=Not%20A%20Slug", "limit=0", "limit=101", "cursor=garbage", `q=${"x".repeat(201)}`]) {
      expect((await call(listArticles, `${H}?${qs}`)).status, qs).toBe(422);
    }
  });
});

describe("HELP-02 article by slug", () => {
  it("returns a published article with sanitized body and up to 5 related articles of its category", async () => {
    const cat = categoryOf();
    const main = await article(cat, { body: '<p>Safe</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>' });
    for (let i = 0; i < 6; i += 1) await article(cat);
    await article(cat, { status: "draft" });
    const res = await call(getArticle, `${H}/${main.slug}`, { params: { slug: main.slug } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ id: main.publicId, slug: main.slug, category: cat });
    expect(body.body).toContain("<p>Safe</p>");
    expect(body.body).not.toContain("<script");
    expect(body.body).not.toContain("javascript:");
    expect(body.related).toHaveLength(5);
    expect(body.related.map((r: { slug: string }) => r.slug)).not.toContain(main.slug);
  });

  it("404 for drafts, archived, deleted, unknown and malformed slugs", async () => {
    const cat = categoryOf();
    for (const over of [{ status: "draft" as const }, { status: "archived" as const }, { deleted: true }]) {
      const a = await article(cat, over);
      expect((await call(getArticle, `${H}/${a.slug}`, { params: { slug: a.slug } })).status).toBe(404);
    }
    expect((await call(getArticle, `${H}/no-such-article`, { params: { slug: "no-such-article" } })).status).toBe(404);
    expect((await call(getArticle, `${H}/Bad%20Slug`, { params: { slug: "Bad Slug" } })).status).toBe(404);
  });
});

// ---- RTKT ------------------------------------------------------------------------------------------------------------

const TK = "/api/v1/me/tickets";
const tkPath = (id: string) => `${TK}/${id}`;
const newTicket = (over: Record<string, unknown> = {}) => ({
  category: "shipment",
  subject: "Container booking question",
  description: "Our consolidated order needs an FCL quote, please check.",
  ...over,
});

async function openTicket(jar: Jar, over: Record<string, unknown> = {}) {
  const res = await call(createTicket, TK, { jar, body: newTicket(over) });
  expect(res.status).toBe(201);
  return json(res);
}

const replyTo = (jar: Jar | undefined, id: string, body: unknown) => call(reply, `${tkPath(id)}/messages`, { jar, params: { ticketId: id }, body });

describe("RTKT-02 create a ticket", () => {
  it("creates an Open, Medium, channel web ticket with BR-TKT-02 due dates, a first message and an audit row", async () => {
    const { company, viewer } = await buyerTeam();
    const before = Date.now();
    const body = await openTicket(viewer.jar);
    expect(body).toMatchObject({
      subject: "Container booking question",
      category: "shipment",
      status: "open",
      workspace: "buyer",
      relatedOrderId: null,
      canReply: true,
      description: "Our consolidated order needs an FCL quote, please check.",
    });
    expect(body.id).toMatch(/^TKT-\d{4,8}$/);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]).toMatchObject({ author: { kind: "requester" }, body: body.description, attachments: [] });
    expect(JSON.stringify(body)).not.toMatch(/firstResponseDue|resolutionDue|priority|channel/);
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: body.id } });
    expect(row).toMatchObject({ requesterId: viewer.id, companyKind: "buyer", buyerCompanyId: company.id, channel: "web", priority: "medium", status: "open" });
    const expected = slaDueDates("medium", row.createdAt);
    expect(row.firstResponseDue).toEqual(expected.firstResponseDue);
    expect(row.resolutionDue).toEqual(expected.resolutionDue);
    expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "ticket.created" } });
    expect(a.after).toMatchObject({ status: "open", channel: "web", priority: "medium" });
    expect(a.actorRole).toBe("buyer:viewer");
    expect(await db.notification.count({ where: { data: { path: ["entity", "id"], equals: body.id } } })).toBe(0);
  });

  it("attaches the caller's own ready ticket_attachment uploads; anything else is 422 and nothing is created", async () => {
    const b = await createBuyer("tkt-files");
    const other = await createBuyer("tkt-files-other");
    const mine = await makeTicketUpload(b.id);
    const body = await openTicket(b.jar, { attachmentUploadIds: [mine.id] });
    expect(body.messages[0].attachments).toEqual([
      { uploadId: mine.id, fileName: "packing-list.pdf", sizeBytes: 2048, contentUrl: `/api/v1/uploads/${mine.id}/content` },
    ]);
    const stored = await db.fileObject.findUniqueOrThrow({ where: { id: mine.id } });
    expect(stored).toMatchObject({ status: "attached", attachedType: "Ticket" });
    const count = await db.ticket.count({ where: { requesterId: b.id } });
    const foreign = await makeTicketUpload(other.id);
    const wrongPurpose = await makeTicketUpload(b.id, { purpose: "inquiry_attachment" });
    const pending = await makeTicketUpload(b.id, { status: "pending" });
    for (const id of [foreign.id, wrongPurpose.id, pending.id, mine.id, randomUUID()]) {
      const res = await call(createTicket, TK, { jar: b.jar, body: newTicket({ attachmentUploadIds: [id] }) });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0].path).toBe("attachmentUploadIds");
    }
    expect(await db.ticket.count({ where: { requesterId: b.id } })).toBe(count);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: foreign.id } })).attachedId).toBeNull();
  });

  it("422 for invalid bodies and an order the caller can't read", async () => {
    const b = await createBuyer("tkt-bad");
    for (const body of [
      newTicket({ category: "billing" }),
      newTicket({ subject: "ab" }),
      newTicket({ description: "short" }),
      newTicket({ channel: "email" }),
      newTicket({ priority: "urgent" }),
      newTicket({ relatedOrderId: "24018" }),
      newTicket({ attachmentUploadIds: Array.from({ length: 6 }, () => randomUUID()) }),
    ]) {
      expect((await call(createTicket, TK, { jar: b.jar, body })).status, JSON.stringify(body)).toBe(422);
    }
    const res = await call(createTicket, TK, { jar: b.jar, body: newTicket({ relatedOrderId: "ORD-99999999" }) });
    expect(res.status).toBe(422);
    expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "relatedOrderId", code: "unavailable" });
  });

  it("supplier members raise tickets from the supplier workspace; staff-only 403; no session 401", async () => {
    const s = await createSupplier("tkt-sup", "sales");
    const body = await openTicket(s.jar, { category: "verification" });
    expect(body.workspace).toBe("supplier");
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: body.id } })).supplierCompanyId).toBe(s.company.id);
    const staff = await staffWith2fa(["support"], "tkt");
    const r = await call(createTicket, TK, { jar: staff.jar, body: newTicket() });
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("missing_permission");
    expect((await call(createTicket, TK, { body: newTicket() })).status).toBe(401);
  });
});

describe("RTKT-01 list my tickets", () => {
  it("lists only tickets the caller requested (not teammates'), newest activity first, with workspace and status filters", async () => {
    const { owner, manager } = await buyerTeam();
    const t1 = await openTicket(owner.jar, { subject: "First owner ticket" });
    const t2 = await openTicket(owner.jar, { subject: "Second owner ticket" });
    const teammate = await openTicket(manager.jar);
    await db.ticket.update({ where: { publicId: t1.id }, data: { status: "pending" } });
    const res = await call(listTickets, TK, { jar: owner.jar });
    expect(res.status).toBe(200);
    const body = await json(res);
    const ids = body.items.map((t: { id: string }) => t.id);
    expect(ids).toEqual([t1.id, t2.id]);
    expect(ids).not.toContain(teammate.id);
    expect(body.items[0]).toMatchObject({ subject: "First owner ticket", status: "pending", workspace: "buyer", category: "shipment" });
    expect(body.items[0].lastMessageAt).toBeTruthy();
    const pendOnly = await json(await call(listTickets, `${TK}?status=pending`, { jar: owner.jar }));
    expect(pendOnly.items.map((t: { id: string }) => t.id)).toEqual([t1.id]);
    const both = await json(await call(listTickets, `${TK}?status=pending&status=open`, { jar: owner.jar }));
    expect(both.items).toHaveLength(2);
    expect((await json(await call(listTickets, `${TK}?workspace=supplier`, { jar: owner.jar }))).items).toHaveLength(0);
    const page = await json(await call(listTickets, `${TK}?limit=1`, { jar: owner.jar }));
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeTruthy();
  });

  it("422 for bad filters; 401; staff-only 403", async () => {
    const b = await createBuyer("tkt-list-bad");
    for (const qs of ["status=waiting", "status=open&status=open", "workspace=admin", "limit=500", "cursor=garbage"]) {
      expect((await call(listTickets, `${TK}?${qs}`, { jar: b.jar })).status, qs).toBe(422);
    }
    expect((await call(listTickets, TK)).status).toBe(401);
    expect((await call(listTickets, TK, { jar: (await staffWith2fa(["support"], "tkt-list")).jar })).status).toBe(403);
  });
});

describe("RTKT-03 ticket detail", () => {
  it("shows the public conversation only: internal notes never leave the server; agents by display name", async () => {
    const b = await createBuyer("tkt-detail");
    const agent = await staffWith2fa(["support"], "tkt-agent");
    await db.user.update({ where: { id: agent.id }, data: { name: "Mitu (Support)" } });
    const t = await openTicket(b.jar);
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    await db.ticketMessage.create({ data: { ticketId: row.id, senderId: agent.id, body: "Internal: check the FCL threshold", isInternal: true, createdAt: new Date(Date.now() + 1000) } });
    await db.ticketMessage.create({ data: { ticketId: row.id, senderId: agent.id, body: "We are checking the rate.", createdAt: new Date(Date.now() + 2000) } });
    const res = await call(getTicket, tkPath(t.id), { jar: b.jar, params: { ticketId: t.id } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.messages.map((m: { author: { kind: string } }) => m.author.kind)).toEqual(["requester", "agent"]);
    expect(body.messages[1].author.name).toBe("Mitu (Support)");
    expect(JSON.stringify(body)).not.toContain("Internal: check");
  });

  it("another user's ticket is 404, also a teammate's in the same company (IDOR); malformed id 404; 401", async () => {
    const { owner, manager } = await buyerTeam();
    const stranger = await createBuyer("tkt-stranger");
    const t = await openTicket(owner.jar);
    for (const jar of [manager.jar, stranger.jar]) {
      expect((await call(getTicket, tkPath(t.id), { jar, params: { ticketId: t.id } })).status).toBe(404);
      expect((await replyTo(jar, t.id, { body: "Let me in" })).status).toBe(404);
    }
    expect(await db.ticketMessage.count({ where: { ticket: { publicId: t.id } } })).toBe(1);
    expect((await call(getTicket, tkPath("123"), { jar: owner.jar, params: { ticketId: "123" } })).status).toBe(404);
    expect((await call(getTicket, tkPath(t.id), { params: { ticketId: t.id } })).status).toBe(401);
  });
});

describe("RTKT-04 reply", () => {
  it("on Open the status is unchanged; the message is audited and Support plus the assignee are notified (BR-NOT-13)", async () => {
    const b = await createBuyer("tkt-reply");
    const agent = await staffWith2fa(["support"], "tkt-reply-agent");
    const t = await openTicket(b.jar);
    await db.ticket.update({ where: { publicId: t.id }, data: { assigneeId: agent.id } });
    const file = await makeTicketUpload(b.id);
    const res = await replyTo(b.jar, t.id, { body: "Here is the packing list.", attachmentUploadIds: [file.id] });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.message).toMatchObject({ body: "Here is the packing list.", author: { kind: "requester" } });
    expect(body.message.attachments[0].uploadId).toBe(file.id);
    expect(body.ticket).toMatchObject({ id: t.id, status: "open" });
    expect(body.ticket.messages).toHaveLength(2);
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    expect(await db.auditLog.count({ where: { entityPublicId: t.id, action: "ticket_message.created" } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: row.id, action: { in: ["ticket.reopened", "ticket.resumed"] } } })).toBe(0);
    expect(await db.notification.count({ where: { userId: agent.id, type: "ticket.requester_replied", link: `/support/tickets/${t.id}` } })).toBe(1);
    expect(await db.notification.count({ where: { userId: b.id, type: "ticket.requester_replied" } })).toBe(0);
    expect(await db.emailOutbox.count({ where: { toEmail: agent.email, template: "notification" } })).toBe(1);
  });

  it("the assignee's ticket.status switches are honoured (no in-app, no e-mail)", async () => {
    const b = await createBuyer("tkt-pref");
    const agent = await staffWith2fa(["finance"], "tkt-pref-agent");
    await db.notificationPreference.create({ data: { userId: agent.id, eventKey: "ticket.status", inAppEnabled: false, emailEnabled: false } });
    const t = await openTicket(b.jar);
    await db.ticket.update({ where: { publicId: t.id }, data: { assigneeId: agent.id, status: "assigned" } });
    expect((await replyTo(b.jar, t.id, { body: "Any news?" })).status).toBe(201);
    expect(await db.notification.count({ where: { userId: agent.id } })).toBe(0);
    expect(await db.emailOutbox.count({ where: { toEmail: agent.email } })).toBe(0);
  });

  it("Pending → Assigned (ticket.resumed) and the SLA timer resumes", async () => {
    const b = await createBuyer("tkt-pending");
    const t = await openTicket(b.jar);
    const pausedAt = new Date(Date.now() - 3_600_000);
    const row = await db.ticket.update({ where: { publicId: t.id }, data: { status: "pending", slaPausedAt: pausedAt } });
    const res = await replyTo(b.jar, t.id, { body: "Here is the information you asked for." });
    expect(res.status).toBe(201);
    expect((await json(res)).ticket.status).toBe("assigned");
    const after = await db.ticket.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.slaPausedAt).toBeNull();
    expect(Number(after.slaPausedMs)).toBeGreaterThanOrEqual(3_590_000);
    // ADR-011 item 8 (T5-11): the resume now goes through the ticket state service, which pushes a business-day target
    // (Medium: 3 business days) by the paused WORKING time on the B-30 calendar, not by the wall-clock pause.
    const resumedAt = new Date(pausedAt.getTime() + Number(after.slaPausedMs));
    expect(after.resolutionDue!.getTime()).toBe(shiftedResolutionDue("medium", row.resolutionDue!, pausedAt, resumedAt).getTime());
    expect(await db.ticketEvent.count({ where: { ticketId: row.id, kind: "status_changed", fromStatus: "pending", toStatus: "assigned" } })).toBe(1);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "ticket.resumed" } });
    expect(a.before).toMatchObject({ status: "pending" });
    expect(a.after).toMatchObject({ status: "assigned" });
    expect(a.metadata).toMatchObject({ trigger: "customer_reply" });
  });

  it("Resolved → Assigned (BR-TKT-05, ticket.reopened) with reopened_count + 1", async () => {
    const b = await createBuyer("tkt-resolved");
    const t = await openTicket(b.jar);
    const row = await db.ticket.update({ where: { publicId: t.id }, data: { status: "resolved", resolvedAt: new Date(), resolutionType: "answered", resolutionSummary: "Explained the FCL threshold." } });
    const res = await replyTo(b.jar, t.id, { body: "This is not fixed yet." });
    expect(res.status).toBe(201);
    expect((await json(res)).ticket).toMatchObject({ status: "assigned", resolvedAt: null });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: row.id } })).reopenedCount).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "ticket.reopened" } })).toBe(1);
    // Reviewer R-11: the requester's reply drives a system/support transition, so the row says why.
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "ticket.reopened" } });
    expect(a).toMatchObject({ actorId: b.id, metadata: expect.objectContaining({ trigger: "customer_reply" }) });
  });

  it("Closed is read-only while FF_TICKET_CUSTOMER_REOPEN is off: 409 invalid_state_transition, nothing stored", async () => {
    const b = await createBuyer("tkt-closed");
    const t = await openTicket(b.jar);
    await db.ticket.update({ where: { publicId: t.id }, data: { status: "closed", closedAt: new Date() } });
    await withFlag("FF_TICKET_CUSTOMER_REOPEN", false, async () => {
      const detail = await json(await call(getTicket, tkPath(t.id), { jar: b.jar, params: { ticketId: t.id } }));
      expect(detail.canReply).toBe(false);
      const res = await replyTo(b.jar, t.id, { body: "Reopen please" });
      expect(res.status).toBe(409);
      expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed" });
    });
    expect(await db.ticketMessage.count({ where: { ticket: { publicId: t.id } } })).toBe(1);
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } })).status).toBe("closed");
  });

  it("with FF_TICKET_CUSTOMER_REOPEN on: within 30 days reopens (BR-TKT-18); later starts a new linked ticket (BR-TKT-06)", async () => {
    const b = await createBuyer("tkt-reopen");
    const recent = await openTicket(b.jar);
    const old = await openTicket(b.jar, { subject: "Old closed question" });
    await db.ticket.update({ where: { publicId: recent.id }, data: { status: "closed", closedAt: new Date(Date.now() - 5 * 86_400_000) } });
    await db.ticket.update({ where: { publicId: old.id }, data: { status: "closed", closedAt: new Date(Date.now() - 31 * 86_400_000) } });
    await withFlag("FF_TICKET_CUSTOMER_REOPEN", true, async () => {
      const r1 = await replyTo(b.jar, recent.id, { body: "Same issue again" });
      expect(r1.status).toBe(201);
      expect((await json(r1)).ticket).toMatchObject({ id: recent.id, status: "assigned", closedAt: null, canReply: true });
      expect(await db.auditLog.count({ where: { entityPublicId: recent.id, action: "ticket.reopened" } })).toBe(1);
      const reopened = await db.auditLog.findFirstOrThrow({ where: { entityPublicId: recent.id, action: "ticket.reopened" } });
      expect(reopened.metadata).toMatchObject({ trigger: "customer_reply" });

      const r2 = await replyTo(b.jar, old.id, { body: "Following up on the old question" });
      expect(r2.status).toBe(201);
      const linked = (await json(r2)).ticket;
      expect(linked.id).not.toBe(old.id);
      expect(linked).toMatchObject({ status: "open", linkedTicketId: old.id, subject: "Old closed question" });
      expect(linked.messages.map((m: { body: string }) => m.body)).toEqual(["Following up on the old question"]);
      expect((await db.ticket.findUniqueOrThrow({ where: { publicId: old.id } })).status).toBe("closed");
      expect(await db.auditLog.count({ where: { entityPublicId: linked.id, action: "ticket.created" } })).toBe(1);
    });
  });

  it("422 for an empty body or a foreign attachment; 401; staff-only 403", async () => {
    const b = await createBuyer("tkt-reply-bad");
    const other = await createBuyer("tkt-reply-bad-other");
    const t = await openTicket(b.jar);
    expect((await replyTo(b.jar, t.id, { body: "" })).status).toBe(422);
    expect((await replyTo(b.jar, t.id, { body: "x", internal: true })).status).toBe(422);
    const foreign = await makeTicketUpload(other.id);
    expect((await replyTo(b.jar, t.id, { body: "x", attachmentUploadIds: [foreign.id] })).status).toBe(422);
    expect(await db.ticketMessage.count({ where: { ticket: { publicId: t.id } } })).toBe(1);
    expect((await replyTo(undefined, t.id, { body: "x" })).status).toBe(401);
    expect((await replyTo((await staffWith2fa(["support"], "tkt-r")).jar, t.id, { body: "x" })).status).toBe(403);
  });
});

// ---- CONT-01 ---------------------------------------------------------------------------------------------------------

const C = "/api/v1/contact-requests";
const contactBody = (over: Record<string, unknown> = {}) => ({
  name: "Fictional Visitor",
  email: `visitor.${randomUUID().slice(0, 8)}@example.test`,
  subject: "Partnership",
  message: "We would like to learn more about sourcing from Bangladesh.",
  ...over,
});
const contactAs = (body: unknown, jar?: Jar) => call(contact, C, { body, jar, headers: { "x-forwarded-for": jar?.ip ?? freshIp() } });

describe("CONT-01 contact form (FF_CONTACT_FORM_TICKETS)", () => {
  it("404 for everyone while the flag is off, and nothing is stored", async () => {
    const b = await createBuyer("contact-off");
    await withFlag("FF_CONTACT_FORM_TICKETS", false, async () => {
      const body = contactBody();
      expect((await contactAs(body)).status).toBe(404);
      expect((await contactAs(contactBody(), b.jar)).status).toBe(404);
      expect((await contactAs({})).status).toBe(404);
      expect(await db.contactMessage.count({ where: { email: body.email } })).toBe(0);
    });
  });

  it("with the flag on: a guest's message is stored (no ticket) and acknowledged by e-mail", async () => {
    await withFlag("FF_CONTACT_FORM_TICKETS", true, async () => {
      const body = contactBody();
      const res = await contactAs(body);
      expect(res.status).toBe(202);
      expect(await json(res)).toEqual({ received: true, ticketId: null });
      const cm = await db.contactMessage.findFirstOrThrow({ where: { email: body.email } });
      expect(cm).toMatchObject({ name: body.name, subject: "Partnership", status: "new" });
      expect(await db.auditLog.count({ where: { entityId: cm.id, action: "contact_message.created" } })).toBe(1);
      expect(await db.emailOutbox.count({ where: { toEmail: body.email, template: "notification" } })).toBe(1);
    });
  });

  it("with the flag on: a signed-in buyer becomes the requester of an Open, email-channel ticket (B-35 default)", async () => {
    const b = await createBuyer("contact-on");
    await withFlag("FF_CONTACT_FORM_TICKETS", true, async () => {
      const res = await contactAs(contactBody({ email: b.email }), b.jar);
      expect(res.status).toBe(202);
      const out = await json(res);
      expect(out.ticketId).toMatch(/^TKT-\d+$/);
      const t = await db.ticket.findUniqueOrThrow({ where: { publicId: out.ticketId } });
      expect(t).toMatchObject({ requesterId: b.id, channel: "email", category: "other", priority: "medium", status: "open", companyKind: "buyer" });
      expect(t.firstResponseDue).not.toBeNull();
      expect(await db.auditLog.count({ where: { entityId: t.id, action: "ticket.created" } })).toBe(1);
      const mine = await json(await call(listTickets, TK, { jar: b.jar }));
      expect(mine.items.map((x: { id: string }) => x.id)).toContain(out.ticketId);
    });
  });

  it("a filled honeypot answers 202 and stores nothing; 422 for invalid bodies; rate class contact (5 per hour per IP)", async () => {
    await withFlag("FF_CONTACT_FORM_TICKETS", true, async () => {
      const bot = contactBody({ website: "http://spam.example" });
      expect(await json(await contactAs(bot))).toEqual({ received: true, ticketId: null });
      expect(await db.contactMessage.count({ where: { email: bot.email } })).toBe(0);
      for (const body of [contactBody({ email: "nope" }), contactBody({ message: "short" }), contactBody({ name: "" }), contactBody({ extra: 1 })]) {
        expect((await contactAs(body)).status, JSON.stringify(body)).toBe(422);
      }
      const ip = freshIp();
      const statuses: number[] = [];
      for (let i = 0; i < 6; i += 1) statuses.push((await call(contact, C, { body: contactBody(), headers: { "x-forwarded-for": ip } })).status);
      expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
    });
  });
});
