// Fixtures for the M5 Support Console QA package C (T5-22): WF-077…084, `/support/tickets/new`, `/support/search` and
// `/supplier/support`. Every journey that changes a ticket creates its own fictional requester and ticket in the run's
// throwaway database, so the viewport projects and parallel workers never race on the seeded tickets (TKT-8821…8831),
// which are only read. Staff are created per test with a unique display name (the assignee picker lists every active
// staff user by name) and a real sign-in + TOTP enrolment (as e2e/auth/staff-api.ts). Remote runs skip these tests
// (NEEDS_DB / NEEDS_STAFF_FIXTURE from ../remote.ts): staff TOTP is never enrolled on staging seeds.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, isolateClient, totp } from "../auth/helpers";
import { createSupplier } from "../supplier/helpers";

export { db };

/** The three widths the QA brief names (375 / 768 / 1280); the other projects skip journeys to keep the run short. */
export const QA_WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];
export const WIDE = "chromium-1280";

/** Journeys run at 375, 768 and 1280. */
export function qaWidthsOnly() {
  test.skip(!QA_WIDTHS.includes(test.info().project.name), "Runs at 375, 768 and 1280");
}
/** Role and API boundaries: one width is enough. */
export function wideOnly(why = "permission boundary, one width is enough") {
  test.skip(test.info().project.name !== WIDE, why);
}

const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
export const originOf = () => new URL(test.info().project.use.baseURL!).origin;

export interface Person {
  id: string;
  email: string;
  name: string;
}

/**
 * A staff user with `roles` and a 2FA-verified session in `page` (own client IP). The name is unique so the agent
 * pickers (TKT-02 `queue.agentLoad`) can be driven by name.
 */
export async function staffSession(page: Page, roles: StaffRole[], tag: string): Promise<Person> {
  await isolateClient(page);
  const name = `QA ${tag} ${randomUUID().slice(0, 6)} (fictional)`;
  const u = await createUser({ tag: `qac-${tag}`, name, staffRoles: roles });
  const headers = { origin: originOf(), "x-forwarded-for": ip() };
  const signIn = await page.request.post("/api/auth/sign-in/email", {
    headers,
    data: { email: u.email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
  });
  expect(signIn.status(), "staff sign-in").toBe(200);
  const enable = await page.request.post("/api/auth/two-factor/enable", { headers, data: { password: TEST_PASSWORD } });
  expect(enable.status(), "two-factor enable").toBe(200);
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret")!;
  const verify = await page.request.post("/api/auth/two-factor/verify-totp", { headers, data: { code: totp(secret) } });
  expect(verify.status(), "two-factor verify").toBe(200);
  return { id: u.id, email: u.email, name };
}

/** A fresh active buyer (owner of a fictional buyer company). */
export async function makeBuyer(tag: string): Promise<Person> {
  const name = `Buyer ${tag} ${randomUUID().slice(0, 6)} (fictional)`;
  const u = await createUser({ tag: `qac-${tag}`, name, buyerCompany: true });
  return { id: u.id, email: u.email, name };
}

/** A fresh verified supplier company and its owner. */
export async function makeSupplierOwner(tag: string): Promise<Person & { companyId: string; companyName: string }> {
  const s = await createSupplier({ tag: `qac-${tag}`, level: "verified", caseStatus: "approved" });
  const row = await db.user.findUniqueOrThrow({ where: { id: s.owner.id }, select: { name: true } });
  return { id: s.owner.id, email: s.owner.email, name: row.name, companyId: s.companyId, companyName: s.companyName };
}

/** An API request context signed in as a non-staff user (own client IP), for requester-side calls. */
export async function userApi(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL!,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": ip(), origin: originOf() },
  });
  const res = await ctx.post("/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** Puts a non-staff user's session into `page` (own client IP). */
export async function userPage(page: Page, email: string) {
  await isolateClient(page);
  const res = await page.request.post("/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

/** JSON write through the page's session (same-origin header, as the browser sends it). */
export async function apiWrite(
  page: Page,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  data?: unknown,
) {
  return page.request.fetch(url, {
    method,
    headers: { origin: originOf(), "idempotency-key": randomUUID() },
    ...(data !== undefined ? { data } : {}),
  });
}

export interface TicketJson {
  id: string;
  status: string;
  priority: string;
  category: string;
  subject: string;
  channel: string;
  version: number;
  assignee: { id: string; name: string } | null;
  resolution: { type: string; summary: string; at: string } | null;
  mergedInto: string | null;
  mergedTicketIds: string[];
  linkedTicket: string | null;
  openEscalations: number;
  escalations: { id: string; status: string; targetTeam: string; reason: string; closeNote: string | null }[];
  sla: {
    indicator: string;
    firstResponseDue: string | null;
    resolutionDue: string | null;
    firstRespondedAt: string | null;
    pausedSince: string | null;
  };
  actions: Record<string, boolean>;
  timeline: { kind: string; visibility: string }[];
}

/** TKT-04 through the page's (staff) session. */
export async function getTicket(page: Page, id: string): Promise<TicketJson> {
  const res = await page.request.get(`/api/v1/support/tickets/${id}`);
  expect(res.status(), `TKT-04 ${id}`).toBe(200);
  return (await res.json()) as TicketJson;
}

/** TKT-03 on behalf of `requester` through a Support / Super Admin page session. */
export async function createTicket(
  page: Page,
  requester: Person,
  over: Partial<{
    channel: "email" | "phone" | "chat" | "internal";
    category: string;
    priority: "low" | "medium" | "high" | "urgent";
    subject: string;
    description: string;
    workspace: "buyer" | "supplier";
    assigneeId: string;
  }> = {},
): Promise<TicketJson> {
  const res = await apiWrite(page, "POST", "/api/v1/support/tickets", {
    requesterUserId: requester.id,
    channel: over.channel ?? "email",
    category: over.category ?? "account_login",
    priority: over.priority ?? "medium",
    subject: over.subject ?? `QA ticket ${randomUUID().slice(0, 6)}`,
    description: over.description ?? "A fictional request logged by QA package C for an end-to-end journey.",
    ...(over.workspace ? { workspace: over.workspace } : {}),
    ...(over.assigneeId ? { assigneeId: over.assigneeId } : {}),
  });
  expect(res.status(), `TKT-03: ${await res.text()}`).toBe(201);
  return (await res.json()) as TicketJson;
}

/** RTKT-02 as the requester (web channel). */
export async function createMyTicket(
  api: APIRequestContext,
  over: Partial<{ category: string; subject: string; description: string }> = {},
): Promise<{ id: string }> {
  const res = await api.post("/api/v1/me/tickets", {
    data: {
      category: over.category ?? "technical_issue",
      subject: over.subject ?? `QA requester ticket ${randomUUID().slice(0, 6)}`,
      description: over.description ?? "Something does not work as expected (fictional, QA package C).",
    },
  });
  expect(res.status(), `RTKT-02: ${await res.text()}`).toBe(201);
  return (await res.json()) as { id: string };
}

/** A toast in the Notifications live region (the same words can also appear in the activity timeline). */
export const toast = (page: Page, text: string | RegExp) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text);

/** Assign through TKT-06 (Open → Assigned). */
export async function assign(page: Page, id: string, assigneeId: string) {
  const res = await apiWrite(page, "POST", `/api/v1/support/tickets/${id}/assign`, { assigneeId });
  expect(res.status(), `TKT-06: ${await res.text()}`).toBe(200);
}

/**
 * Moves a ticket's SLA clock so its indicator reads `state` now (BR-TKT-03: at risk = 25 % or less of the target
 * left; breached = past due). Only the due-time columns move; the first response is recorded so the indicator
 * follows the resolution due time.
 */
export async function shiftSla(publicId: string, state: "at_risk" | "breached") {
  const nowMs = Date.now();
  const H = 3_600_000;
  const createdAt = new Date(nowMs - 7 * H);
  const resolutionDue = state === "at_risk" ? new Date(nowMs + 45 * 60_000) : new Date(nowMs - H);
  await db.ticket.update({
    where: { publicId },
    data: { createdAt, firstResponseDue: new Date(nowMs - 6 * H), firstRespondedAt: new Date(nowMs - 6.5 * H), resolutionDue },
  });
}

/** Audit rows written for a ticket so far (append-only, BR-GEN-06), with their actions. */
export async function ticketAudit(publicId: string): Promise<string[]> {
  const t = await db.ticket.findUniqueOrThrow({ where: { publicId }, select: { id: true } });
  const rows = await db.auditLog.findMany({ where: { entityType: "Ticket", entityId: t.id }, orderBy: { createdAt: "asc" }, select: { action: true } });
  return rows.map((r) => r.action);
}
