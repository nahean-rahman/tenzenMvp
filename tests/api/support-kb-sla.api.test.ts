// Support console KB-01…11 (knowledge base, canned responses; FF_KB_EDITOR D-10), SLA-01/02/04…07 (BR-TKT-02 read-only,
// escalation rules behind FF_SLA_ESCALATION_RULES; SLA-03 not served, B-101), SSET-01…04 (FF_SUPPORT_SETTINGS) and
// CRON-07 ticket SLA with the controllable clock (BR-TKT-03 stamps once, BR-TKT-05 auto-close after 5 days, D-10 rules
// at most once per ticket). Role checks per staff role, flag-off 404s, audit rows, the view-as overlay.
//
// CRON-07 runs against the whole database, so its tests use clock windows in 1998 (far before any other test's rows):
// only the tickets created inside a window can be due at that `at`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { escalationRuleSchema, kbArticleSchema, slaPolicyListSchema, supportSettingsSchema, supportTeamSchema, type StaffRole } from "@tenzen/shared";
import { GET as cron } from "../../apps/web/src/app/api/cron/ticket-sla/route";
import { DELETE as endImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as helpArticle } from "../../apps/web/src/app/api/v1/help/articles/[slug]/route";
import { POST as myTickets } from "../../apps/web/src/app/api/v1/me/tickets/route";
import { DELETE as delCanned, PATCH as patchCanned } from "../../apps/web/src/app/api/v1/support/canned-responses/[responseId]/route";
import { GET as listCanned, POST as createCanned } from "../../apps/web/src/app/api/v1/support/canned-responses/route";
import { POST as archiveArticle } from "../../apps/web/src/app/api/v1/support/kb/articles/[articleId]/archive/route";
import { POST as publishArticle } from "../../apps/web/src/app/api/v1/support/kb/articles/[articleId]/publish/route";
import { GET as getArticle, PATCH as patchArticle } from "../../apps/web/src/app/api/v1/support/kb/articles/[articleId]/route";
import { GET as listArticles, POST as createArticle } from "../../apps/web/src/app/api/v1/support/kb/articles/route";
import { GET as suggest } from "../../apps/web/src/app/api/v1/support/kb/suggestions/route";
import { GET as getSettings, PUT as putSettings } from "../../apps/web/src/app/api/v1/support/settings/route";
import { PATCH as patchAgent } from "../../apps/web/src/app/api/v1/support/settings/team/[userId]/route";
import { GET as getTeam } from "../../apps/web/src/app/api/v1/support/settings/team/route";
import { GET as slaDash } from "../../apps/web/src/app/api/v1/support/sla/dashboard/route";
import { DELETE as delRule, PATCH as patchRule } from "../../apps/web/src/app/api/v1/support/sla/escalation-rules/[ruleId]/route";
import { GET as listRules, POST as createRule } from "../../apps/web/src/app/api/v1/support/sla/escalation-rules/route";
import { GET as policies } from "../../apps/web/src/app/api/v1/support/sla/policies/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { call, db, json, type Jar } from "./_helpers";
import { withFlag } from "./_products";
import { auditOf, makeTicket, requesters, staffByRole, type Staff } from "./_support";

afterAll(async () => db.$disconnect());

const RUN = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const DAY = 86_400_000;
const OTHERS = ["verification", "moderator", "operations", "finance", "disputes"] as const;

let staff: Record<StaffRole, Staff>;
let req: Awaited<ReturnType<typeof requesters>>;

beforeAll(async () => {
  staff = await staffByRole(`kb-${RUN}`);
  req = await requesters(`kb-${RUN}`);
});

const g = (h: Parameters<typeof call>[0], path: string, jar: Jar | undefined, params: Record<string, string> = {}) => call(h, path, { jar, params });
const send = (h: Parameters<typeof call>[0], method: string, path: string, jar: Jar | undefined, body?: unknown, params: Record<string, string> = {}) =>
  call(h, path, { jar, method, params, ...(body === undefined ? {} : { body }) });

// ---- KB-01…07 ---------------------------------------------------------------------------------------------------------

describe("KB-01…07 knowledge base", () => {
  const A = "/api/v1/support/kb/articles";
  const article = (o: Record<string, unknown> = {}) => ({
    title: `Booking a container ${RUN} ${randomUUID().slice(0, 4)}`,
    body: "<p>DRAFT: how a container booking works (fictional).</p><script>alert(1)</script>",
    category: "Shipping & Delivery",
    tags: ["booking"],
    ...o,
  });

  it("create (draft, sanitized) → edit → publish (help center) → archive; Super Admin and Support only; slug clash 409", async () => {
    for (const role of OTHERS) expect((await send(createArticle, "POST", A, staff[role].jar, article())).status, role).toBe(403);
    const res = await send(createArticle, "POST", A, staff.support.jar, article());
    expect(res.status).toBe(201);
    const a = kbArticleSchema.parse(await json(res));
    expect(a).toMatchObject({ status: "draft", helpCenterPath: null });
    expect(a.publicId).toMatch(/^KB-/);
    expect(a.body).not.toContain("<script");
    expect((await send(createArticle, "POST", A, staff.super_admin.jar, article({ slug: a.slug }))).status).toBe(409);

    const pa = (h: Parameters<typeof call>[0], method: string, path: string, body?: unknown, jar = staff.support.jar) => send(h, method, path, jar, body, { articleId: a.id });
    const edited = await pa(patchArticle, "PATCH", `${A}/${a.id}`, { title: `Container bookings ${RUN}` });
    expect(edited.status).toBe(200);
    expect((await pa(patchArticle, "PATCH", `${A}/${a.id}`, { title: "Nope" }, staff.operations.jar)).status).toBe(403);
    const pub = await pa(publishArticle, "POST", `${A}/${a.id}/publish`);
    expect(pub.status).toBe(200);
    expect(await json(pub)).toMatchObject({ status: "published", helpCenterPath: `/help/${a.slug}` });
    expect((await pa(publishArticle, "POST", `${A}/${a.id}/publish`)).status).toBe(409);
    expect((await g(helpArticle, `/api/v1/help/articles/${a.slug}`, undefined, { slug: a.slug })).status).toBe(200);
    expect((await pa(archiveArticle, "POST", `${A}/${a.id}/archive`)).status).toBe(200);
    expect((await g(helpArticle, `/api/v1/help/articles/${a.slug}`, undefined, { slug: a.slug })).status).toBe(404);
    expect((await pa(archiveArticle, "POST", `${A}/${a.id}/archive`)).status).toBe(409);
    expect((await pa(patchArticle, "PATCH", `${A}/${a.id}`, { title: "Archived edit" })).status).toBe(409);
    expect(await auditOf(a.id)).toEqual(["kb_article.created", "kb_article.updated", "kb_article.published", "kb_article.archived"]);
    // Re-publishing keeps the first publish time.
    expect(await json(await pa(publishArticle, "POST", `${A}/${a.id}/publish`))).toMatchObject({ status: "published" });
  });

  it("list and detail for all seven staff roles (any status), filters; buyers 403; unknown / malformed id 404", async () => {
    const draft = await db.kbArticle.create({ data: { slug: `kb-draft-${RUN}`, title: `Draft ${RUN}`, body: "<p>DRAFT text (fictional).</p>", category: "Verification & Trust", tags: ["kyc"], status: "draft" } });
    for (const role of [...OTHERS, "super_admin", "support"] as const) {
      const r = await g(listArticles, `${A}?q=${RUN}&status=draft`, staff[role].jar);
      expect(r.status, role).toBe(200);
      expect((await json(r)).items.map((x: { id: string }) => x.id), role).toContain(draft.id);
      expect((await g(getArticle, `${A}/${draft.id}`, staff[role].jar, { articleId: draft.id })).status, role).toBe(200);
    }
    expect((await json(await g(listArticles, `${A}?q=kyc&status=published`, staff.support.jar))).items.map((x: { id: string }) => x.id)).not.toContain(draft.id);
    expect((await g(listArticles, A, req.buyer.jar)).status).toBe(403);
    expect((await g(getArticle, `${A}/${randomUUID()}`, staff.support.jar, { articleId: randomUUID() })).status).toBe(404);
    expect((await g(getArticle, `${A}/x`, staff.support.jar, { articleId: "x" })).status).toBe(404);
    await db.kbArticle.update({ where: { id: draft.id }, data: { deletedAt: new Date() } });
    expect((await g(getArticle, `${A}/${draft.id}`, staff.support.jar, { articleId: draft.id })).status).toBe(404);
  });

  it("KB-07 suggestions: published articles of the ticket's category first; the ticket must be in the caller's scope", async () => {
    const pub = await db.kbArticle.create({
      data: { slug: `kb-ship-${RUN}`, title: `Shipping help ${RUN}`, body: "<p>DRAFT (fictional).</p>", category: "Shipping & Delivery", tags: [], status: "published", publishedAt: new Date(), helpfulYes: 100000 },
    });
    const tk = await makeTicket({ requesterId: req.buyer.id, companyKind: "buyer", buyerCompanyId: req.buyer.company.id, category: "shipment" });
    const S = (jar: Jar, extra = "") => g(suggest, `/api/v1/support/kb/suggestions?ticketId=${tk.publicId}${extra}`, jar);
    const r = await json(await S(staff.operations.jar));
    expect(r.items.map((x: { id: string }) => x.id)).toContain(pub.id);
    expect(r.items.length).toBeLessThanOrEqual(5);
    expect((await S(staff.moderator.jar)).status).toBe(404);
    expect((await g(suggest, "/api/v1/support/kb/suggestions?ticketId=TKT-99999999", staff.support.jar)).status).toBe(404);
    expect((await g(suggest, "/api/v1/support/kb/suggestions", staff.support.jar)).status).toBe(422);
  });

  it("editor endpoints answer 404 while FF_KB_EDITOR is off", async () => {
    await withFlag("FF_KB_EDITOR", false, async () => {
      expect((await send(createArticle, "POST", A, staff.support.jar, article())).status).toBe(404);
      expect((await send(createCanned, "POST", "/api/v1/support/canned-responses", staff.support.jar, { title: "Hello", body: "Hi" })).status).toBe(404);
      expect((await g(listArticles, A, staff.support.jar)).status).toBe(200);
    });
  });
});

// ---- KB-08…11 --------------------------------------------------------------------------------------------------------

describe("KB-08…11 canned responses", () => {
  const C = "/api/v1/support/canned-responses";
  it("published for all staff, drafts for kb.manage; create / edit / soft-delete audited; second delete 404", async () => {
    const res = await send(createCanned, "POST", C, staff.support.jar, { title: `Greeting ${RUN}`, body: "Thank you for contacting Tenzen.shop.", category: "order" });
    expect(res.status).toBe(201);
    const c = await json(res);
    expect(c).toMatchObject({ status: "draft", category: "order" });
    for (const role of OTHERS) {
      expect((await send(createCanned, "POST", C, staff[role].jar, { title: "Nope", body: "x" })).status, role).toBe(403);
      expect((await g(listCanned, `${C}?status=draft`, staff[role].jar)).status, role).toBe(403);
      expect((await json(await g(listCanned, `${C}?q=${RUN}`, staff[role].jar))).items, role).toEqual([]);
    }
    expect((await json(await g(listCanned, `${C}?status=draft&q=${RUN}`, staff.support.jar))).items.map((x: { id: string }) => x.id)).toEqual([c.id]);
    const pc = (method: string, body?: unknown, jar = staff.support.jar) => send(method === "DELETE" ? delCanned : patchCanned, method, `${C}/${c.id}`, jar, body, { responseId: c.id });
    expect((await pc("PATCH", { status: "published" })).status).toBe(200);
    expect((await json(await g(listCanned, `${C}?q=${RUN}&category=order`, staff.finance.jar))).items.map((x: { id: string }) => x.id)).toEqual([c.id]);
    expect((await pc("PATCH", { title: "x" })).status).toBe(422);
    expect((await pc("DELETE", undefined, staff.operations.jar)).status).toBe(403);
    expect((await pc("DELETE")).status).toBe(204);
    expect((await pc("DELETE")).status).toBe(404);
    expect((await json(await g(listCanned, `${C}?q=${RUN}`, staff.support.jar))).items).toEqual([]);
    expect(await auditOf(c.id)).toEqual(["canned_response.created", "canned_response.updated", "canned_response.deleted"]);
  });
});

// ---- SLA-01 / SLA-02 / SLA-04…07 -------------------------------------------------------------------------------------

describe("SLA policies, dashboard and escalation rules", () => {
  it("SLA-02: BR-TKT-02 targets read-only (Medium 3 business days), calendar; Super Admin and Support only", async () => {
    const r = await g(policies, "/api/v1/support/sla/policies", staff.support.jar);
    expect(r.status).toBe(200);
    const body = slaPolicyListSchema.parse(await json(r));
    expect(body.items).toEqual([
      { priority: "urgent", firstResponseMinutes: 60, resolutionMinutes: 480, resolutionBusinessDays: null, editable: false },
      { priority: "high", firstResponseMinutes: 240, resolutionMinutes: 1440, resolutionBusinessDays: null, editable: false },
      { priority: "medium", firstResponseMinutes: 480, resolutionMinutes: null, resolutionBusinessDays: 3, editable: false },
      { priority: "low", firstResponseMinutes: 1440, resolutionMinutes: null, resolutionBusinessDays: 5, editable: false },
    ]);
    expect(body.calendar).toMatchObject({ timezone: "Asia/Dhaka", days: ["sun", "mon", "tue", "wed", "thu"], start: "09:00", end: "18:00" });
    for (const role of OTHERS) expect((await g(policies, "/x", staff[role].jar)).status, role).toBe(403);
  });

  it("SLA-01: dashboard for Super Admin and Support; 404 while FF_SLA_ESCALATION_RULES is off", async () => {
    await makeTicket({ requesterId: req.buyer.id, priority: "urgent", createdAt: new Date(Date.now() - 3 * HOUR) });
    const r = await g(slaDash, "/api/v1/support/sla/dashboard?days=7", staff.super_admin.jar);
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body.byPriority.map((x: { priority: string }) => x.priority)).toEqual(["urgent", "high", "medium", "low"]);
    expect(body.breached).toBeGreaterThan(0);
    expect(body.recentBreaches.length).toBeGreaterThan(0);
    for (const role of OTHERS) expect((await g(slaDash, "/x", staff[role].jar)).status, role).toBe(403);
    await withFlag("FF_SLA_ESCALATION_RULES", false, async () => {
      expect((await g(slaDash, "/x", staff.super_admin.jar)).status).toBe(404);
      expect((await g(listRules, "/x", staff.super_admin.jar)).status).toBe(404);
    });
  });

  it("SLA-04…07: Super Admin CRUD with field-combination checks (422) and audit; Support 403", async () => {
    const R = "/api/v1/support/sla/escalation-rules";
    const good = { name: `Breach notify ${RUN}`, trigger: "sla_breached", action: "notify", notifyRoles: ["support"], enabled: false };
    expect((await send(createRule, "POST", R, staff.support.jar, good)).status).toBe(403);
    const bad: Record<string, unknown>[] = [
      { ...good, thresholdPercent: 50 },
      { ...good, trigger: "sla_at_risk" },
      { ...good, trigger: "open_for_hours" },
      { ...good, notifyRoles: [] },
      { ...good, action: "escalate" },
      { ...good, targetTeam: "finance" },
      { ...good, notifyRoles: ["finance"] },
    ];
    for (const b of bad) expect((await send(createRule, "POST", R, staff.super_admin.jar, b)).status, JSON.stringify(b)).toBe(422);
    const res = await send(createRule, "POST", R, staff.super_admin.jar, good);
    expect(res.status).toBe(201);
    const rule = escalationRuleSchema.parse(await json(res));
    expect((await json(await g(listRules, R, staff.super_admin.jar))).items.map((x: { id: string }) => x.id)).toContain(rule.id);
    const pr = (h: Parameters<typeof call>[0], method: string, body?: unknown, jar = staff.super_admin.jar) => send(h, method, `${R}/${rule.id}`, jar, body, { ruleId: rule.id });
    expect((await pr(patchRule, "PATCH", { action: "escalate" })).status).toBe(422);
    const up = await pr(patchRule, "PATCH", { action: "escalate", targetTeam: "operations", notifyRoles: [] });
    expect(up.status).toBe(200);
    expect(await json(up)).toMatchObject({ action: "escalate", targetTeam: "operations", updatedBy: { id: staff.super_admin.id } });
    expect((await pr(patchRule, "PATCH", { name: "Nope" }, staff.support.jar)).status).toBe(403);
    expect((await pr(delRule, "DELETE")).status).toBe(204);
    expect((await pr(delRule, "DELETE")).status).toBe(404);
    expect(await auditOf(rule.id)).toEqual(["escalation_rule.created", "escalation_rule.updated", "escalation_rule.deleted"]);
  });
});

// ---- SSET-01…04 ---------------------------------------------------------------------------------------------------------

describe("SSET-01…04 support settings and team", () => {
  it("team for Super Admin and Support; agent profile updates by Super Admin only (audited); non-agents 404", async () => {
    const r = await g(getTeam, "/api/v1/support/settings/team", staff.support.jar);
    expect(r.status).toBe(200);
    const team = supportTeamSchema.parse(await json(r));
    expect(team.items.find((a) => a.user.id === staff.moderator.id)).toMatchObject({ roles: ["moderator"], queues: [], available: true, maxLoad: null });
    for (const role of OTHERS) expect((await g(getTeam, "/x", staff[role].jar)).status, role).toBe(403);
    const T = `/api/v1/support/settings/team/${staff.operations.id}`;
    const patch = (jar: Jar, body: unknown, id = staff.operations.id) => send(patchAgent, "PATCH", T, jar, body, { userId: id });
    expect((await patch(staff.support.jar, { available: false })).status).toBe(403);
    const ok = await patch(staff.super_admin.jar, { queues: ["order", "shipment"], maxLoad: 25, available: false });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ queues: ["order", "shipment"], maxLoad: 25, available: false });
    expect(await auditOf(staff.operations.id)).toContain("support_agent.updated");
    expect((await patch(staff.super_admin.jar, { available: true }, req.buyer.id)).status).toBe(404);
    expect((await patch(staff.super_admin.jar, { maxLoad: 0 })).status).toBe(422);
  });

  it("settings: hours read-only, auto-reply needs subject + body, auto routing needs FF_TICKET_AUTO_ROUTING; the auto-reply is sent on RTKT-02", async () => {
    const S = "/api/v1/support/settings";
    const cur = supportSettingsSchema.parse(await json(await g(getSettings, S, staff.support.jar)));
    expect(cur.hours).toMatchObject({ timezone: "Asia/Dhaka", editable: false });
    const put = (jar: Jar, body: unknown) => send(putSettings, "PUT", S, jar, body);
    expect((await put(staff.support.jar, { routing: { mode: "manual" } })).status).toBe(403);
    expect((await put(staff.super_admin.jar, { hours: { start: "08:00" } })).status).toBe(422);
    expect((await put(staff.super_admin.jar, { autoReply: { enabled: true, subject: "Thanks" } })).status).toBe(422);
    expect((await put(staff.super_admin.jar, { routing: { mode: "auto" } })).status).toBe(422);
    try {
      const ok = await put(staff.super_admin.jar, { autoReply: { enabled: true, subject: "We received your request", body: "Our team replies within one business day (fictional)." } });
      expect(ok.status).toBe(200);
      expect(await json(ok)).toMatchObject({ autoReply: { enabled: true }, routing: { mode: "manual" } });
      const before = await db.emailOutbox.count({ where: { toEmail: req.supplier.email } });
      const t = await call(myTickets, "/api/v1/me/tickets", { jar: req.supplier.jar, body: { category: "shipment", subject: "Booking date question", description: "When can the container be booked? (fictional)" } });
      expect(t.status).toBe(201);
      expect(await db.emailOutbox.count({ where: { toEmail: req.supplier.email } })).toBe(before + 1);
    } finally {
      await put(staff.super_admin.jar, { autoReply: { enabled: false } });
    }
    expect(await db.auditLog.count({ where: { entityPublicId: "support.settings", action: "support_settings.updated" } })).toBeGreaterThanOrEqual(2);
    await withFlag("FF_SUPPORT_SETTINGS", false, async () => {
      expect((await g(getSettings, S, staff.super_admin.jar)).status).toBe(404);
      expect((await g(getTeam, "/x", staff.super_admin.jar)).status).toBe(404);
    });
  });

  it("writes during a view-as session are refused and audit-logged", async () => {
    const started = await json(await call(startImp, "/api/v1/admin/impersonation", { jar: staff.super_admin.jar, body: { targetUserId: req.buyer.id, reason: "Fictional support case 78" } }));
    try {
      const r = await send(createArticle, "POST", "/api/v1/support/kb/articles", staff.super_admin.jar, { title: "Impersonated", body: "<p>DRAFT text (fictional).</p>", category: "Other" });
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("impersonation_read_only");
      expect((await send(putSettings, "PUT", "/api/v1/support/settings", staff.super_admin.jar, { routing: { mode: "manual" } })).status).toBe(403);
      expect(await db.auditLog.count({ where: { entityId: started.id, action: "impersonation.write_refused" } })).toBe(2);
    } finally {
      await call(endImp, "/x", { method: "DELETE", jar: staff.super_admin.jar });
    }
  });
});

// ---- CRON-07 -------------------------------------------------------------------------------------------------------------

describe("CRON-07 ticket SLA job (controllable clock)", () => {
  const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
  let windowNo = 0;
  const nextWindow = () => new Date(Date.UTC(1998, 6, 1) - (windowNo += 1) * 60 * DAY);
  const run = async (at: Date) => {
    const res = await call(cron, `/api/cron/ticket-sla?now=${at.toISOString()}`, { origin: null, headers: auth });
    expect(res.status).toBe(200);
    return json(res);
  };

  it("401 without the cron secret", async () => {
    expect((await call(cron, "/api/cron/ticket-sla", { origin: null })).status).toBe(401);
    expect((await call(cron, "/api/cron/ticket-sla", { origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
  });

  it("stamps at risk, breached and first-response breached once, with system timeline + audit rows; Pending is paused", async () => {
    await withFlag("FF_SLA_ESCALATION_RULES", false, async () => {
      const W = nextWindow();
      const tk = await makeTicket({ requesterId: req.buyer.id, priority: "high", createdAt: W });
      const paused = await makeTicket({ requesterId: req.buyer.id, priority: "high", createdAt: W, status: "pending", slaPausedAt: new Date(W.getTime() + HOUR) });
      // First response due W + 4 h: at W + 3.5 h 12.5 % is left → at risk.
      const r1 = await run(new Date(W.getTime() + 3.5 * HOUR));
      expect(r1).toMatchObject({ job: "ticket-sla" });
      expect(r1.affectedIds).toContain(tk.publicId);
      expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).slaAtRiskAt).not.toBeNull();
      const again = await run(new Date(W.getTime() + 3.6 * HOUR));
      expect(again.affectedIds ?? []).not.toContain(tk.publicId);
      await run(new Date(W.getTime() + 5 * HOUR));
      const row = await db.ticket.findUniqueOrThrow({ where: { id: tk.id } });
      expect(row).toMatchObject({ firstResponseBreached: true, status: "open" });
      expect(row.slaBreachedAt).not.toBeNull();
      await run(new Date(W.getTime() + 6 * HOUR));
      expect(await auditOf(tk.id)).toEqual(["ticket.sla_at_risk", "ticket.sla_breached", "ticket.first_response_breached"]);
      const events = await db.ticketEvent.findMany({ where: { ticketId: tk.id }, orderBy: { occurredAt: "asc" } });
      expect(events.map((e) => [e.kind, e.actorKind, e.visibility])).toEqual([
        ["sla_at_risk", "system", "staff"],
        ["sla_breached", "system", "staff"],
        ["first_response_breached", "system", "staff"],
      ]);
      expect(await auditOf(paused.id)).toEqual([]);
    });
  });

  it("auto-closes Resolved tickets 5 days after resolution without a requester reply (BR-TKT-05); the requester is notified", async () => {
    await withFlag("FF_SLA_ESCALATION_RULES", false, async () => {
      const W = nextWindow();
      const due = await makeTicket({ requesterId: req.buyer.id, companyKind: "buyer", buyerCompanyId: req.buyer.company.id, status: "resolved", createdAt: new Date(W.getTime() - 10 * DAY), resolvedAt: new Date(W.getTime() - 5 * DAY) });
      const fresh = await makeTicket({ requesterId: req.buyer.id, status: "resolved", createdAt: new Date(W.getTime() - 10 * DAY), resolvedAt: new Date(W.getTime() - 4 * DAY) });
      const replied = await makeTicket({ requesterId: req.buyer.id, status: "resolved", createdAt: new Date(W.getTime() - 10 * DAY), resolvedAt: new Date(W.getTime() - 6 * DAY) });
      await db.ticketMessage.create({ data: { ticketId: replied.id, senderId: req.buyer.id, body: "Still waiting (fictional).", createdAt: new Date(W.getTime() - 2 * DAY) } });
      const r = await run(W);
      expect(r.affectedIds).toContain(due.publicId);
      expect((await db.ticket.findUniqueOrThrow({ where: { id: due.id } })).status).toBe("closed");
      expect((await db.ticket.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe("resolved");
      expect((await db.ticket.findUniqueOrThrow({ where: { id: replied.id } })).status).toBe("resolved");
      expect(await auditOf(due.id)).toEqual(["ticket.auto_closed"]);
      const a = await db.auditLog.findFirstOrThrow({ where: { entityId: due.id, action: "ticket.auto_closed" } });
      expect(a).toMatchObject({ actorId: null, actorRole: "system" });
      expect(await db.notification.count({ where: { userId: req.buyer.id, type: "ticket.updated_buyer", link: { contains: due.publicId } } })).toBe(1);
      await run(W);
      expect(await auditOf(due.id)).toEqual(["ticket.auto_closed"]);
    });
  });

  it("FF_SLA_ESCALATION_RULES: enabled rules apply once per ticket and rule (escalate, raise priority, notify)", async () => {
    const W = nextWindow();
    const othersEnabled = await db.escalationRule.findMany({ where: { enabled: true }, select: { id: true } });
    await db.escalationRule.updateMany({ where: { id: { in: othersEnabled.map((r) => r.id) } }, data: { enabled: false } });
    const rules: string[] = [];
    try {
      await withFlag("FF_SLA_ESCALATION_RULES", true, async () => {
        const R = "/api/v1/support/sla/escalation-rules";
        const esc = await json(
          await send(createRule, "POST", R, staff.super_admin.jar, {
            name: `Escalate stale low ${RUN}`,
            trigger: "open_for_hours",
            openForHours: 2,
            priorities: ["low"],
            action: "escalate",
            targetTeam: "operations",
            raisePriority: true,
            position: 1,
          }),
        );
        const notify = await json(
          await send(createRule, "POST", R, staff.super_admin.jar, { name: `Notify breach ${RUN}`, trigger: "sla_breached", action: "notify", notifyRoles: ["support"], position: 2 }),
        );
        rules.push(esc.id, notify.id);
        const low = await makeTicket({ requesterId: req.buyer.id, priority: "low", createdAt: new Date(W.getTime() - 3 * HOUR) });
        const young = await makeTicket({ requesterId: req.buyer.id, priority: "low", createdAt: new Date(W.getTime() - HOUR) });
        const before = await db.notification.count({ where: { userId: staff.support.id, type: "ticket.sla_alert" } });
        await run(W);
        const row = await db.ticket.findUniqueOrThrow({ where: { id: low.id } });
        expect(row.priority).toBe("medium");
        expect(await db.ticketEscalation.count({ where: { ticketId: low.id, targetTeam: "operations", status: "open" } })).toBe(1);
        // Low's first response (24 h) is not breached at W; the notify rule fires on a breached ticket only.
        expect(await auditOf(low.id)).toEqual(["ticket.escalated", "escalation_rule.applied"]);
        expect(await auditOf(young.id)).toEqual([]);
        await run(new Date(W.getTime() + 30 * HOUR));
        // Now breached (first response due W − 3 h + 24 h, priority raised to medium: 8 h): notify rule once; the
        // escalate rule never twice.
        const acts = await auditOf(low.id);
        expect(acts.filter((a) => a === "escalation_rule.applied")).toHaveLength(2);
        expect(acts.filter((a) => a === "ticket.escalated")).toHaveLength(1);
        expect(await db.notification.count({ where: { userId: staff.support.id, type: "ticket.sla_alert" } })).toBeGreaterThan(before);
        await run(new Date(W.getTime() + 31 * HOUR));
        expect((await auditOf(low.id)).filter((a) => a === "escalation_rule.applied")).toHaveLength(2);
      });
    } finally {
      await db.escalationRule.deleteMany({ where: { id: { in: rules } } });
      await db.escalationRule.updateMany({ where: { id: { in: othersEnabled.map((r) => r.id) } }, data: { enabled: true } });
    }
  });

  it("B-30 (approved D-31): a reassign rule returns an Assigned ticket to the queue (Assigned → Open, assignee cleared) and notifies the queue owners; Pending keeps its status", async () => {
    const W = nextWindow();
    const othersEnabled = await db.escalationRule.findMany({ where: { enabled: true }, select: { id: true } });
    await db.escalationRule.updateMany({ where: { id: { in: othersEnabled.map((r) => r.id) } }, data: { enabled: false } });
    const rules: string[] = [];
    try {
      await withFlag("FF_SLA_ESCALATION_RULES", true, async () => {
        const R = "/api/v1/support/sla/escalation-rules";
        const rule = await json(
          await send(createRule, "POST", R, staff.super_admin.jar, {
            name: `Reassign stale ${RUN}`,
            trigger: "open_for_hours",
            openForHours: 2,
            priorities: ["low"],
            action: "reassign",
            position: 1,
          }),
        );
        rules.push(rule.id);
        const tk = await makeTicket({ requesterId: req.buyer.id, priority: "low", status: "assigned", assigneeId: staff.support.id, createdAt: new Date(W.getTime() - 3 * HOUR) });
        const waiting = await makeTicket({ requesterId: req.buyer.id, priority: "low", status: "pending", assigneeId: staff.support.id, createdAt: new Date(W.getTime() - 3 * HOUR) });
        const before = await db.notification.count({ where: { userId: staff.support.id, type: "ticket.sla_alert" } });
        await run(W);
        expect(await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).toMatchObject({ status: "open", assigneeId: null });
        expect((await auditOf(tk.id)).sort()).toEqual(["escalation_rule.applied", "ticket.unassigned"]);
        const moved = await db.auditLog.findFirstOrThrow({ where: { entityId: tk.id, action: "ticket.unassigned" } });
        expect(moved).toMatchObject({ actorRole: "system", before: expect.objectContaining({ status: "assigned", assigneeId: staff.support.id }) });
        expect(moved.after).toMatchObject({ status: "open", assigneeId: null });
        const applied = await db.auditLog.findFirstOrThrow({ where: { entityId: tk.id, action: "escalation_rule.applied" } });
        expect(applied.after).toMatchObject({ action: "reassign", notified: ["support"], unassigned: { from: staff.support.id } });
        expect(await db.ticketEvent.count({ where: { ticketId: tk.id, kind: "status_changed", fromStatus: "assigned", toStatus: "open" } })).toBe(1);
        // Pending waits on the customer: status and assignee stay, the queue owners are still told.
        expect(await db.ticket.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: "pending", assigneeId: staff.support.id });
        expect(await auditOf(waiting.id)).toEqual(["escalation_rule.applied"]);
        expect(await db.notification.count({ where: { userId: staff.support.id, type: "ticket.sla_alert" } })).toBe(before + 2);
        // Once per ticket and rule.
        await run(new Date(W.getTime() + HOUR));
        expect((await auditOf(tk.id)).filter((a) => a === "escalation_rule.applied")).toHaveLength(1);
        expect((await auditOf(tk.id)).filter((a) => a === "ticket.unassigned")).toHaveLength(1);
      });
    } finally {
      await db.escalationRule.deleteMany({ where: { id: { in: rules } } });
      await db.escalationRule.updateMany({ where: { id: { in: othersEnabled.map((r) => r.id) } }, data: { enabled: true } });
    }
  });
});
