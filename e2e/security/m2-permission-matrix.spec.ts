// T2-29 QA: the M2 permission-boundary matrix through the running app, checked against docs/ROLES_AND_PERMISSIONS.md
// "M2 endpoint keys" (the spec 12 keys win over API_INVENTORY scopes and wireframes):
//   1. every M2 buyer / account API (SAVE-01..07, RECV-01/02, BUY-01..06, BTEAM-01..06, ME-01/03, NPREF-01/02,
//      AUTH-12..15, RTKT-01..04, INQ-01, CONT-01) for guest, buyer owner / manager / viewer, supplier-only and staff
//      users: the exact status each must get (401 guest, 403 missing key, 2xx when held, CONT-01 202 for
//      everyone since D-31 approved FF_CONTACT_FORM_TICKETS, B-35);
//   2. every M2 buyer page (/buyer/saved, /buyer/recent, /buyer/settings/*, /buyer/support/*) per actor: guests are sent
//      to sign in with `next`, supplier-only and staff users see the permission-denied state, buyers see the screen;
//   3. cross-tenant and cross-user ownership: another company's address, member, invitation (OWN_BUYER) and another
//      user's saved item, saved search and ticket (SELF) are 404 and are never changed or listed;
//   4. staff of every role are refused the buyer APIs; a read-only view-as session (IMP-01) reads what the buyer may view
//      but every write is 403 `impersonation_read_only`;
//   5. the public M2 APIs (CATL-01..10, SRCH-01, HELP-01/02, FX-01) answer guests 200 and never need a session.
// Authorization, not layout: it runs once (1280 px); layouts are covered per screen. Every test uses its own fictional
// users and companies in the run's throwaway database and skips remotely (NEEDS_DB / NEEDS_STAFF_FIXTURE).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { createSupplier, jutebagsCategory, signInFresh } from "../supplier/helpers";

const ONCE = "chromium-1280";
const STAFF_ROLES: StaffRole[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
  "support",
];

type Actor = "guest" | "owner" | "manager" | "viewer" | "supplier" | "staff";
const ACTORS: Actor[] = ["guest", "owner", "manager", "viewer", "supplier", "staff"];
const BUYERS: Actor[] = ["owner", "manager", "viewer"];

// T6-17: every test but the staff-role one builds its actors in the database (NEEDS_DB, per test); the staff-role
// test signs staff in through the test-support API remotely. TSUP-04 removes this worker's staff namespaces.
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== ONCE, "authorization matrix runs once");
  await isolateClient(page);
});

const origin = () => ({ origin: new URL(test.info().project.use.baseURL!).origin });

interface Res {
  status: number;
  reason: string | null;
  body: Record<string, unknown> | null;
}

async function call(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  data?: unknown,
): Promise<Res> {
  const res = await page.request.fetch(url, {
    method,
    headers: origin(),
    ...(data !== undefined ? { data } : {}),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const reason =
    ((body?.error as { details?: { reason?: string } } | undefined)?.details?.reason as string | undefined) ??
    null;
  return { status: res.status(), reason, body };
}

/** A fictional verified, active supplier with one approved product in the seeded Jute Bags leaf (public). */
async function publicSupplier(tag: string) {
  const { sub } = await jutebagsCategory();
  const s = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Matrix Fixture ${tag} Ltd (fictional)`,
      slug: `m2-matrix-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Khulna",
      district: "Khulna",
      exportMarkets: ["EU"],
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
  const p = await db.product.create({
    data: {
      id: randomUUID(),
      supplierId: s.id,
      categoryId: sub.id,
      name: `Matrix fixture jute tote ${tag}`,
      slug: `m2-matrix-jute-tote-${tag}`,
      currency: "USD",
      priceType: "range",
      priceMinMinor: 150n,
      priceMaxMinor: 210n,
      moq: 500,
      unit: "pc",
      stockType: "made_to_order",
      leadTimeDays: 30,
      exportMarkets: ["EU"],
      incoterms: ["FOB"],
      certifications: [],
      status: "approved",
      publishedAt: new Date(),
    },
  });
  return { supplierId: s.publicId, productId: p.publicId };
}

/** Buyer company with an owner, a manager, a viewer and one extra viewer (a target for owner-only team writes). */
async function buyerCompany(tag: string) {
  const owner = await createUser({ tag: `${tag}-owner`, name: "Greta Lindqvist (fictional)", buyerCompany: true });
  const m = await db.membership.findFirstOrThrow({ where: { userId: owner.id, companyKind: "buyer" } });
  const companyId = m.buyerCompanyId!;
  const member = async (role: "manager" | "viewer", t: string) => {
    const u = await createUser({ tag: `${tag}-${t}`, name: `${t} member (fictional)` });
    const row = await db.membership.create({
      data: { id: randomUUID(), userId: u.id, companyKind: "buyer", buyerCompanyId: companyId, role },
    });
    return { ...u, membershipId: row.id };
  };
  return {
    companyId,
    owner: { ...owner, membershipId: m.id },
    manager: await member("manager", "manager"),
    viewer: await member("viewer", "viewer"),
    extra: await member("viewer", "extra"),
  };
}

const ADDRESS = {
  type: "ship_to",
  label: "Matrix warehouse (fictional)",
  line1: "Musterstrasse 1",
  city: "Hamburg",
  country: "DE",
};

async function as(page: Page, email: string | null) {
  await page.context().clearCookies();
  if (email) await signInFresh(page, email);
  else await isolateClient(page);
}

// ---- 1. API matrix -------------------------------------------------------------------------------------------------

/**
 * Expected status per actor (ROLES_AND_PERMISSIONS "M2 endpoint keys" + API_INVENTORY). `null` = the call is not made
 * for this actor. Writes that need a target use the actor's own record when the actor may write, and a random id
 * otherwise (the key check comes before the lookup, so a denied actor learns nothing about existence).
 */
const EXPECT: Record<string, Record<Actor, number | null>> = {
  "ME-01 GET /me": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 200 },
  "ME-03 PATCH /me": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 200 },
  "NPREF-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 200 },
  "NPREF-02 PUT": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 200 },
  "AUTH-13 list-sessions": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 200 },
  "AUTH-15 2FA disable (staff never)": { guest: 401, owner: null, manager: null, viewer: null, supplier: null, staff: 403 },
  "SAVE-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "SAVE-02 POST": { guest: 401, owner: 201, manager: 201, viewer: 201, supplier: 403, staff: 403 },
  "SAVE-03 DELETE": { guest: 401, owner: 204, manager: 204, viewer: 204, supplier: 403, staff: 403 },
  "SAVE-04 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "SAVE-05 POST": { guest: 401, owner: 201, manager: 201, viewer: 201, supplier: 403, staff: 403 },
  "SAVE-06 PATCH": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "SAVE-07 DELETE": { guest: 401, owner: 204, manager: 204, viewer: 204, supplier: 403, staff: 403 },
  "RECV-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "RECV-02 POST": { guest: 401, owner: 204, manager: 204, viewer: 204, supplier: 403, staff: 403 },
  "BUY-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "BUY-02 PATCH": { guest: 401, owner: 200, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BUY-03 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "BUY-04 POST": { guest: 401, owner: 201, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BUY-05 PATCH": { guest: 401, owner: 200, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BUY-06 DELETE": { guest: 401, owner: 204, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BTEAM-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 403, staff: 403 },
  "BTEAM-02 POST": { guest: 401, owner: 201, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BTEAM-06 resend": { guest: 401, owner: 200, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BTEAM-05 DELETE": { guest: 401, owner: 204, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BTEAM-03 PATCH": { guest: 401, owner: 200, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "BTEAM-04 DELETE": { guest: 401, owner: 204, manager: 403, viewer: 403, supplier: 403, staff: 403 },
  "RTKT-01 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 403 },
  "RTKT-02 POST": { guest: 401, owner: 201, manager: 201, viewer: 201, supplier: 201, staff: 403 },
  "RTKT-03 GET": { guest: 401, owner: 200, manager: 200, viewer: 200, supplier: 200, staff: 403 },
  "RTKT-04 POST": { guest: 401, owner: 201, manager: 201, viewer: 201, supplier: 201, staff: 403 },
  "INQ-01 POST": { guest: 401, owner: 201, manager: 201, viewer: 403, supplier: 403, staff: 403 },
  // B-35 (FF_CONTACT_FORM_TICKETS, approved D-31): the contact form is public and accepted for everyone (202).
  "CONT-01 POST": { guest: 202, owner: 202, manager: 202, viewer: 202, supplier: 202, staff: 202 },
};

/** Runs every M2 operation as the signed-in actor and returns the observed status per operation. */
async function runOps(
  page: Page,
  actor: Actor,
  f: {
    productId: string;
    supplierId: string;
    extraMembershipId: string;
    addressId: string;
    addressVersion: number;
  },
): Promise<Record<string, Res>> {
  const out: Record<string, Res> = {};
  const rnd = () => randomUUID();
  const may = (op: string) => {
    const s = EXPECT[op]![actor];
    return s !== null && s < 400;
  };
  const rec = async (op: string, p: Promise<Res>) => {
    out[op] = await p;
    return out[op]!;
  };

  await rec("ME-01 GET /me", call(page, "GET", "/api/v1/me"));
  await rec("ME-03 PATCH /me", call(page, "PATCH", "/api/v1/me", { timezone: "Europe/Berlin" }));
  const prefs = await rec("NPREF-01 GET", call(page, "GET", "/api/v1/me/notification-preferences"));
  // The matrix offers only the events this user receives (buyer, supplier and staff rows differ); change the first.
  const event = /"event":"([^"]+)"/.exec(JSON.stringify(prefs.body ?? {}))?.[1] ?? "inquiry.replied";
  await rec(
    "NPREF-02 PUT",
    call(page, "PUT", "/api/v1/me/notification-preferences", {
      items: [{ event, inApp: false, email: true }],
    }),
  );
  await rec("AUTH-13 list-sessions", call(page, "GET", "/api/auth/list-sessions"));
  if (actor === "guest" || actor === "staff") {
    await rec(
      "AUTH-15 2FA disable (staff never)",
      call(page, "POST", "/api/auth/two-factor/disable", { password: TEST_PASSWORD }),
    );
  }

  // Saved items / searches / recently viewed (account.saved.manage, SELF).
  await rec("SAVE-01 GET", call(page, "GET", "/api/v1/me/saved-items?itemType=product"));
  const saved = await rec(
    "SAVE-02 POST",
    call(page, "POST", "/api/v1/me/saved-items", { itemType: "product", itemId: f.productId }),
  );
  const savedId = may("SAVE-02 POST") ? (saved.body?.id as string) : rnd();
  await rec("SAVE-03 DELETE", call(page, "DELETE", `/api/v1/me/saved-items/${savedId}`));
  await rec("SAVE-04 GET", call(page, "GET", "/api/v1/me/saved-searches"));
  const search = await rec(
    "SAVE-05 POST",
    call(page, "POST", "/api/v1/me/saved-searches", {
      name: "Matrix jute search",
      kind: "search",
      query: { type: "products", q: "jute" },
      alertsEnabled: false,
    }),
  );
  const searchId = may("SAVE-05 POST") ? (search.body?.id as string) : rnd();
  await rec("SAVE-06 PATCH", call(page, "PATCH", `/api/v1/me/saved-searches/${searchId}`, { alertsEnabled: true }));
  await rec("SAVE-07 DELETE", call(page, "DELETE", `/api/v1/me/saved-searches/${searchId}`));
  await rec("RECV-01 GET", call(page, "GET", "/api/v1/me/recently-viewed"));
  await rec("RECV-02 POST", call(page, "POST", "/api/v1/me/recently-viewed", { productId: f.productId }));

  // Buyer company and addresses (buyer.company.view / buyer.company.manage, OWN_BUYER).
  const company = await rec("BUY-01 GET", call(page, "GET", "/api/v1/buyer/company"));
  const version = (company.body?.version as number | undefined) ?? 1;
  await rec("BUY-02 PATCH", call(page, "PATCH", "/api/v1/buyer/company", { version, city: "Hamburg" }));
  await rec("BUY-03 GET", call(page, "GET", "/api/v1/buyer/addresses"));
  const addr = await rec("BUY-04 POST", call(page, "POST", "/api/v1/buyer/addresses", ADDRESS));
  // Managers / viewers aim at a real address of their own company (f.addressId): the key refuses them first.
  const addressId = may("BUY-04 POST")
    ? (addr.body?.id as string)
    : BUYERS.includes(actor)
      ? f.addressId
      : rnd();
  let addressVersion = may("BUY-04 POST") ? ((addr.body?.version as number | undefined) ?? 1) : f.addressVersion;
  const patched = await rec(
    "BUY-05 PATCH",
    call(page, "PATCH", `/api/v1/buyer/addresses/${addressId}`, { version: addressVersion, label: "Renamed (fictional)" }),
  );
  if (may("BUY-05 PATCH")) addressVersion = (patched.body?.version as number | undefined) ?? addressVersion + 1;
  await rec("BUY-06 DELETE", call(page, "DELETE", `/api/v1/buyer/addresses/${addressId}?version=${addressVersion}`));

  // Team (buyer.company.view / buyer.team.manage).
  await rec("BTEAM-01 GET", call(page, "GET", "/api/v1/buyer/team"));
  const invite = await rec(
    "BTEAM-02 POST",
    call(page, "POST", "/api/v1/buyer/team/invitations", {
      email: `matrix.invite.${randomUUID().slice(0, 8)}@example.test`,
      role: "viewer",
    }),
  );
  const invitationId = may("BTEAM-02 POST") ? (invite.body?.invitationId as string ?? invite.body?.id as string) : rnd();
  await rec("BTEAM-06 resend", call(page, "POST", `/api/v1/buyer/team/invitations/${invitationId}/resend`));
  await rec("BTEAM-05 DELETE", call(page, "DELETE", `/api/v1/buyer/team/invitations/${invitationId}`));
  // Managers / viewers aim at a real member of their own company (the extra viewer): the key refuses them first.
  const memberId = BUYERS.includes(actor) ? f.extraMembershipId : rnd();
  await rec("BTEAM-03 PATCH", call(page, "PATCH", `/api/v1/buyer/team/members/${memberId}`, { role: "manager" }));
  await rec("BTEAM-04 DELETE", call(page, "DELETE", `/api/v1/buyer/team/members/${memberId}`));

  // Requester tickets (support.tickets.own, SELF).
  await rec("RTKT-01 GET", call(page, "GET", "/api/v1/me/tickets"));
  const ticket = await rec(
    "RTKT-02 POST",
    call(page, "POST", "/api/v1/me/tickets", {
      category: "account_login",
      subject: "Matrix ticket (fictional)",
      description: "A fictional ticket written by the M2 permission matrix.",
    }),
  );
  const ticketId = may("RTKT-02 POST") ? ((ticket.body?.ticketId ?? ticket.body?.id) as string) : "TKT-999999";
  await rec("RTKT-03 GET", call(page, "GET", `/api/v1/me/tickets/${ticketId}`));
  await rec(
    "RTKT-04 POST",
    call(page, "POST", `/api/v1/me/tickets/${ticketId}/messages`, { body: "A fictional follow-up from the matrix." }),
  );

  // Inquiry (buyer.inquiries.write) and the contact form (B-35, FF_CONTACT_FORM_TICKETS approved D-31).
  await rec(
    "INQ-01 POST",
    call(page, "POST", "/api/v1/buyer/inquiries", {
      supplierId: f.supplierId,
      productId: f.productId,
      quantity: 1000,
      unit: "pc",
      message: "Fictional matrix inquiry: please share your price for 1,000 totes.",
    }),
  );
  await rec(
    "CONT-01 POST",
    call(page, "POST", "/api/v1/contact-requests", {
      name: "Matrix Guest (fictional)",
      email: "matrix.guest@example.test",
      message: "A fictional contact message from the matrix.",
    }),
  );
  return out;
}

test.describe("@WF-012 @WF-013 @WF-029 @WF-030 @WF-006 @WF-130 M2 API permission matrix", () => {
  test("@WF-012 @WF-013 @WF-029 @WF-030 @WF-006 @WF-130 every M2 account, buyer, ticket and inquiry API answers each actor exactly as the M2 keys say", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(240_000);
    const tag = randomUUID().slice(0, 8);
    const pub = await publicSupplier(tag);
    const co = await buyerCompany(`mx2-${tag}`);
    const sup = await createSupplier({ tag: `mx2-sup-${tag}`, level: "verified" });
    // A real address of the company that the manager and viewer aim their (refused) writes at.
    const seeded = await db.address.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: co.companyId,
        type: "bill_to",
        label: "Matrix billing (fictional)",
        line1: "Hafenstrasse 2",
        city: "Hamburg",
        country: "DE",
        isDefault: true,
      },
    });
    const failures: string[] = [];
    // The owner runs last: its team writes change the extra member the manager and viewer aim at.
    const order: Actor[] = ["guest", "supplier", "staff", "manager", "viewer", "owner"];
    for (const actor of order) {
      await page.context().clearCookies();
      await isolateClient(page);
      if (actor === "staff") await enrolledStaffSession(page, ["super_admin"], `mx2-${tag}`);
      else if (actor === "supplier") await signInFresh(page, sup.owner.email);
      else if (actor !== "guest") await signInFresh(page, co[actor].email);
      const got = await runOps(page, actor, {
        ...pub,
        extraMembershipId: co.extra.membershipId,
        addressId: seeded.id,
        addressVersion: seeded.version,
      });
      for (const [op, want] of Object.entries(EXPECT)) {
        const w = want[actor];
        if (w === null) continue;
        const r = got[op];
        if (!r) failures.push(`${actor} ${op}: not called`);
        else if (r.status !== w) failures.push(`${actor} ${op}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected ${w}`);
        // /api/v1 refusals carry details.reason; the Better Auth wrapper (AUTH-12..15) answers 403 in its own shape.
        else if (w === 403 && actor !== "guest" && !op.startsWith("AUTH-") && r.reason !== "missing_permission")
          failures.push(`${actor} ${op}: 403 reason ${r.reason}, expected missing_permission`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(Object.keys(EXPECT).every((op) => ACTORS.every((a) => a in EXPECT[op]!))).toBe(true);

    // The refused writes changed nothing: the company address kept its label; the extra member was changed only by
    // the owner (promoted, then removed).
    const kept = await db.address.findUniqueOrThrow({ where: { id: seeded.id } });
    expect(kept.label).toBe("Matrix billing (fictional)");
    expect(kept.deletedAt).toBeNull();
    expect(await db.membership.count({ where: { id: co.extra.membershipId } })).toBe(0);
    const audit = await db.auditLog.count({
      where: { action: { contains: "member" }, entityId: co.extra.membershipId },
    });
    expect(audit, "owner's team writes are audited").toBeGreaterThan(0);
  });

  test("@WF-029 every staff role is refused the buyer APIs and screens, whatever its console keys (403 missing_permission)", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(240_000);
    const failures: string[] = [];
    for (const role of STAFF_ROLES) {
      await page.context().clearCookies();
      await isolateClient(page);
      await enrolledStaffSession(page, [role], `mx2-staff-${role.replace(/_/g, "-")}`);
      for (const [method, url, data] of [
        ["GET", "/api/v1/me/saved-items?itemType=product"],
        ["GET", "/api/v1/me/recently-viewed"],
        ["GET", "/api/v1/buyer/company"],
        ["GET", "/api/v1/buyer/addresses"],
        ["GET", "/api/v1/buyer/team"],
        ["GET", "/api/v1/me/tickets"],
        ["POST", "/api/v1/buyer/addresses", ADDRESS],
      ] as const) {
        const r = await call(page, method, url, data);
        if (r.status !== 403) failures.push(`${role} ${method} ${url}: ${r.status}, expected 403`);
      }
      for (const path of ["/buyer/saved", "/buyer/settings/company", "/buyer/support"]) {
        await page.goto(path);
        const denied = page.getByTestId("permission-denied");
        if (!(await denied.isVisible().catch(() => false))) {
          await denied.waitFor({ timeout: 10_000 }).catch(() => failures.push(`${role} page ${path}: not denied`));
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

// ---- 2. pages ------------------------------------------------------------------------------------------------------

const BUYER_PAGES = [
  { path: "/buyer/saved?tab=products", panel: "saved-products" },
  { path: "/buyer/saved?tab=suppliers", panel: "saved-suppliers" },
  { path: "/buyer/saved?tab=searches", panel: "saved-searches" },
  { path: "/buyer/recent", panel: null },
  { path: "/buyer/settings/profile", panel: "buyer-settings" },
  { path: "/buyer/settings/company", panel: "buyer-settings" },
  { path: "/buyer/settings/addresses", panel: "buyer-settings" },
  { path: "/buyer/settings/team", panel: "buyer-settings" },
  { path: "/buyer/settings/security", panel: "buyer-settings" },
  { path: "/buyer/settings/notifications", panel: "buyer-settings" },
  { path: "/buyer/settings/region", panel: "buyer-settings" },
  { path: "/buyer/support", panel: null },
  { path: "/buyer/support/new", panel: null },
];

test.describe("@WF-012 @WF-013 @WF-029 @WF-030 M2 buyer page matrix", () => {
  test("@WF-012 @WF-013 @WF-029 @WF-030 guests sign in first; supplier-only users are denied; every buyer role opens every buyer page", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const tag = randomUUID().slice(0, 8);
    const co = await buyerCompany(`mx2p-${tag}`);
    const sup = await createSupplier({ tag: `mx2p-sup-${tag}`, level: "verified" });
    const failures: string[] = [];

    await as(page, null);
    for (const p of BUYER_PAGES) {
      const res = await page.goto(p.path);
      if ((res?.status() ?? 500) >= 500) failures.push(`guest ${p.path}: ${res?.status()}`);
      const next = encodeURIComponent(new URL(p.path, "http://x").pathname);
      if (!page.url().includes(`/auth/sign-in?next=${next}`)) failures.push(`guest ${p.path}: at ${page.url()}`);
    }

    await as(page, sup.owner.email);
    for (const p of BUYER_PAGES) {
      await page.goto(p.path);
      try {
        await expect(page.getByTestId("permission-denied")).toBeVisible();
        if (p.panel) await expect(page.getByTestId(p.panel)).toHaveCount(0);
      } catch {
        failures.push(`supplier-only ${p.path}: not denied`);
      }
    }

    for (const role of BUYERS as ("owner" | "manager" | "viewer")[]) {
      await as(page, co[role].email);
      for (const p of BUYER_PAGES) {
        const res = await page.goto(p.path);
        if ((res?.status() ?? 500) >= 400) failures.push(`${role} ${p.path}: HTTP ${res?.status()}`);
        await expect(page.locator("#main")).toBeVisible();
        if (await page.getByTestId("permission-denied").isVisible()) failures.push(`${role} ${p.path}: denied`);
        if (p.panel && !(await page.getByTestId(p.panel).isVisible().catch(() => false))) {
          await page
            .getByTestId(p.panel)
            .waitFor({ timeout: 10_000 })
            .catch(() => failures.push(`${role} ${p.path}: ${p.panel} missing`));
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("@WF-030 a supplier-only user may use the ticket API (support.tickets.own) though /buyer/support is the buyer workspace", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const sup = await createSupplier({ tag: `mx2t-${randomUUID().slice(0, 8)}`, level: "verified" });
    await as(page, sup.owner.email);
    const created = await call(page, "POST", "/api/v1/me/tickets", {
      category: "product_listing",
      subject: "Supplier ticket (fictional)",
      description: "A fictional supplier ticket from the M2 matrix.",
    });
    expect(created.status).toBe(201);
    const list = await call(page, "GET", "/api/v1/me/tickets");
    expect(list.status).toBe(200);
    const id = (created.body?.ticketId ?? created.body?.id) as string;
    expect(JSON.stringify(list.body)).toContain(id);
  });
});

// ---- 3. cross-tenant / cross-user ----------------------------------------------------------------------------------

test.describe("@WF-012 @WF-013 @WF-029 @WF-030 M2 ownership (cross-tenant 404)", () => {
  test("@WF-029 another company's address, member and invitation are 404 for its Owner, unchanged and never listed (OWN_BUYER)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const tag = randomUUID().slice(0, 8);
    const a = await buyerCompany(`mx2a-${tag}`);
    const b = await buyerCompany(`mx2b-${tag}`);

    await as(page, a.owner.email);
    const addr = await call(page, "POST", "/api/v1/buyer/addresses", ADDRESS);
    expect(addr.status).toBe(201);
    const addressId = addr.body!.id as string;
    const version = addr.body!.version as number;
    const inv = await call(page, "POST", "/api/v1/buyer/team/invitations", {
      email: `mx2-cross.${tag}@example.test`,
      role: "manager",
    });
    expect(inv.status).toBe(201);
    const invitationId = (inv.body!.invitationId ?? inv.body!.id) as string;
    const companyA = await call(page, "GET", "/api/v1/buyer/company");

    await as(page, b.owner.email);
    const failures: string[] = [];
    const expect404 = async (what: string, p: Promise<Res>) => {
      const r = await p;
      if (r.status !== 404) failures.push(`${what}: ${r.status}, expected 404`);
      if (JSON.stringify(r.body ?? {}).includes(a.owner.email)) failures.push(`${what}: leaks company A data`);
    };
    await expect404("BUY-05", call(page, "PATCH", `/api/v1/buyer/addresses/${addressId}`, { version, label: "Hijacked" }));
    await expect404("BUY-06", call(page, "DELETE", `/api/v1/buyer/addresses/${addressId}?version=${version}`));
    await expect404("BTEAM-03", call(page, "PATCH", `/api/v1/buyer/team/members/${a.manager.membershipId}`, { role: "viewer" }));
    await expect404("BTEAM-04", call(page, "DELETE", `/api/v1/buyer/team/members/${a.viewer.membershipId}`));
    await expect404("BTEAM-04 owner", call(page, "DELETE", `/api/v1/buyer/team/members/${a.owner.membershipId}`));
    await expect404("BTEAM-05", call(page, "DELETE", `/api/v1/buyer/team/invitations/${invitationId}`));
    await expect404("BTEAM-06", call(page, "POST", `/api/v1/buyer/team/invitations/${invitationId}/resend`));
    // B's own lists show nothing of A, and B's BUY-02 edits only B.
    const listB = JSON.stringify((await call(page, "GET", "/api/v1/buyer/addresses")).body);
    expect(listB).not.toContain(addressId);
    const teamB = JSON.stringify((await call(page, "GET", "/api/v1/buyer/team")).body);
    expect(teamB).not.toContain(a.manager.membershipId);
    expect(teamB).not.toContain(invitationId);
    const companyB = await call(page, "GET", "/api/v1/buyer/company");
    expect(companyB.body!.id ?? companyB.body!.publicId).not.toBe(companyA.body!.id ?? companyA.body!.publicId);
    expect(failures, failures.join("\n")).toEqual([]);

    // Nothing in A changed.
    const row = await db.address.findUniqueOrThrow({ where: { id: addressId } });
    expect(row.label).toBe(ADDRESS.label);
    expect(row.deletedAt).toBeNull();
    expect((await db.membership.findUniqueOrThrow({ where: { id: a.manager.membershipId } })).role).toBe("manager");
    expect(await db.membership.count({ where: { id: a.viewer.membershipId } })).toBe(1);
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: invitationId } })).status).toBe("pending");

    // A's Owner cannot remove or demote the last Owner (BR-ACC-04): 409 last_owner.
    await as(page, a.owner.email);
    const self = await call(page, "DELETE", `/api/v1/buyer/team/members/${a.owner.membershipId}`);
    expect(self.status).toBe(409);
    expect(self.reason ?? (self.body?.error as { code?: string } | undefined)?.code).toBe("last_owner");
  });

  test("@WF-012 @WF-013 @WF-030 another user's saved item, saved search and ticket are 404 even inside the same company (SELF)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const tag = randomUUID().slice(0, 8);
    const pub = await publicSupplier(`own-${tag}`);
    const a = await buyerCompany(`mx2s-${tag}`);
    const b = await buyerCompany(`mx2t-${tag}`);

    await as(page, a.owner.email);
    const saved = await call(page, "POST", "/api/v1/me/saved-items", { itemType: "product", itemId: pub.productId });
    expect(saved.status).toBe(201);
    const search = await call(page, "POST", "/api/v1/me/saved-searches", {
      name: "Owner A search",
      kind: "search",
      query: { type: "products", q: "jute" },
    });
    expect(search.status).toBe(201);
    const ticket = await call(page, "POST", "/api/v1/me/tickets", {
      category: "account_login",
      subject: "Owner A private ticket (fictional)",
      description: "Only Owner A may read this fictional ticket.",
    });
    expect(ticket.status).toBe(201);
    const ticketId = (ticket.body!.ticketId ?? ticket.body!.id) as string;
    const savedId = saved.body!.id as string;
    const searchId = search.body!.id as string;

    for (const who of [a.manager.email, b.owner.email]) {
      await as(page, who);
      const failures: string[] = [];
      const check = async (what: string, p: Promise<Res>) => {
        const r = await p;
        if (r.status !== 404) failures.push(`${what}: ${r.status}, expected 404`);
        if (JSON.stringify(r.body ?? {}).includes("Owner A")) failures.push(`${what}: leaks`);
      };
      await check("SAVE-03", call(page, "DELETE", `/api/v1/me/saved-items/${savedId}`));
      await check("SAVE-06", call(page, "PATCH", `/api/v1/me/saved-searches/${searchId}`, { name: "Hijacked" }));
      await check("SAVE-07", call(page, "DELETE", `/api/v1/me/saved-searches/${searchId}`));
      await check("RTKT-03", call(page, "GET", `/api/v1/me/tickets/${ticketId}`));
      await check("RTKT-04", call(page, "POST", `/api/v1/me/tickets/${ticketId}/messages`, { body: "Hijack reply" }));
      for (const list of [
        "/api/v1/me/saved-items?itemType=product",
        "/api/v1/me/saved-searches",
        "/api/v1/me/tickets",
      ]) {
        const body = JSON.stringify((await call(page, "GET", list)).body);
        if (body.includes(savedId) || body.includes(searchId) || body.includes(ticketId))
          failures.push(`${list}: lists Owner A's record`);
      }
      await page.goto(`/buyer/support/${ticketId}`);
      await expect(page.locator("#main")).toBeVisible();
      await expect(page.getByText("Owner A private ticket (fictional)")).toHaveCount(0);
      expect(failures, `${who}\n${failures.join("\n")}`).toEqual([]);
    }

    // Owner A still has all three, unchanged.
    await as(page, a.owner.email);
    expect(JSON.stringify((await call(page, "GET", "/api/v1/me/saved-items?itemType=product")).body)).toContain(savedId);
    const searches = JSON.stringify((await call(page, "GET", "/api/v1/me/saved-searches")).body);
    expect(searches).toContain("Owner A search");
    const t = await call(page, "GET", `/api/v1/me/tickets/${ticketId}`);
    expect(t.status).toBe(200);
    expect(JSON.stringify(t.body)).not.toContain("Hijack reply");
  });
});

// ---- 4. view-as (read-only impersonation) --------------------------------------------------------------------------

test.describe("@WF-029 @WF-012 view-as a buyer is read-only on every M2 write", () => {
  test("@WF-029 @WF-012 support viewing as a buyer Owner reads company, addresses and team; every M2 write is 403 impersonation_read_only", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(120_000);
    const tag = randomUUID().slice(0, 8);
    const pub = await publicSupplier(`imp-${tag}`);
    const co = await buyerCompany(`mx2i-${tag}`);
    await enrolledStaffSession(page, ["support"], `mx2-imp-${tag}`);
    const start = await call(page, "POST", "/api/v1/admin/impersonation", {
      targetUserId: co.owner.id,
      workspaceKind: "buyer",
      reason: "Fictional QA: checking M2 read-only boundaries",
    });
    expect(start.status, JSON.stringify(start.body)).toBe(201);

    const failures: string[] = [];
    for (const url of ["/api/v1/buyer/company", "/api/v1/buyer/addresses", "/api/v1/buyer/team", "/api/v1/me"]) {
      const r = await call(page, "GET", url);
      if (r.status !== 200) failures.push(`GET ${url}: ${r.status}, expected 200 (buyer.company.view)`);
    }
    const version = ((await call(page, "GET", "/api/v1/buyer/company")).body?.version as number) ?? 1;
    const writes: [string, "POST" | "PATCH" | "PUT" | "DELETE", string, unknown?][] = [
      ["BUY-02", "PATCH", "/api/v1/buyer/company", { version, city: "Bremen" }],
      ["BUY-04", "POST", "/api/v1/buyer/addresses", ADDRESS],
      ["BTEAM-02", "POST", "/api/v1/buyer/team/invitations", { email: `imp.${tag}@example.test`, role: "viewer" }],
      ["BTEAM-04", "DELETE", `/api/v1/buyer/team/members/${co.viewer.membershipId}`],
      ["SAVE-02", "POST", "/api/v1/me/saved-items", { itemType: "product", itemId: pub.productId }],
      ["SAVE-05", "POST", "/api/v1/me/saved-searches", { name: "imp", kind: "search", query: { type: "products", q: "jute" } }],
      ["RECV-02", "POST", "/api/v1/me/recently-viewed", { productId: pub.productId }],
      ["ME-03", "PATCH", "/api/v1/me", { name: "Changed by staff" }],
      ["NPREF-02", "PUT", "/api/v1/me/notification-preferences", { items: [{ event: "inquiry.replied", inApp: false, email: false }] }],
      ["RTKT-02", "POST", "/api/v1/me/tickets", { category: "account_login", subject: "imp ticket", description: "Should never be created." }],
      [
        "INQ-01",
        "POST",
        "/api/v1/buyer/inquiries",
        { supplierId: pub.supplierId, productId: pub.productId, message: "Should never be sent by a view-as session." },
      ],
    ];
    for (const [id, method, url, data] of writes) {
      const r = await call(page, method, url, data);
      if (r.status !== 403 || r.reason !== "impersonation_read_only")
        failures.push(`${id} ${method} ${url}: ${r.status} ${r.reason}, expected 403 impersonation_read_only`);
    }
    expect(failures, failures.join("\n")).toEqual([]);

    // Nothing was written for the buyer, and the view-as session shows the settings read-only with the banner.
    expect(await db.savedItem.count({ where: { userId: co.owner.id } })).toBe(0);
    expect(await db.ticket.count({ where: { requesterId: co.owner.id } })).toBe(0);
    expect(await db.membership.count({ where: { id: co.viewer.membershipId } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: co.owner.id } })).name).toBe("Greta Lindqvist (fictional)");
    await page.goto("/buyer/settings/company");
    await expect(page.getByTestId("impersonation-banner")).toBeVisible();
    await expect(page.locator("#main")).toBeVisible();

    const end = await call(page, "DELETE", "/api/v1/admin/impersonation");
    expect(end.status).toBe(204);
    const audit = await db.auditLog.findMany({
      where: { action: { in: ["impersonation.started", "impersonation.ended"] } },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const mine = audit.filter((r) => (r.metadata as { targetUserId?: string } | null)?.targetUserId === co.owner.id);
    expect(mine.map((r) => r.action).sort()).toEqual(["impersonation.ended", "impersonation.started"]);
  });
});

// ---- 5. public APIs ------------------------------------------------------------------------------------------------

test.describe("@WF-001 @WF-002 @WF-003 @WF-006 @WF-008 @WF-009 @WF-010 @WF-011 @WF-030 @WF-113 M2 public APIs", () => {
  test("@WF-001 @WF-003 @WF-006 @WF-009 @WF-010 @WF-011 @WF-030 @WF-113 guests read every public M2 API without a session; unknown ids are 404", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const pub = await publicSupplier(`pub-${randomUUID().slice(0, 8)}`);
    const collection = await db.collection.findFirst({ where: { status: "published" }, select: { slug: true } });
    const article = await db.kbArticle.findFirst({ where: { status: "published" }, select: { slug: true } });
    const failures: string[] = [];
    const urls = [
      "/api/v1/catalog/home",
      "/api/v1/catalog/products?q=jute",
      `/api/v1/catalog/products/${pub.productId}`,
      `/api/v1/catalog/products/${pub.productId}/related`,
      "/api/v1/catalog/suppliers",
      `/api/v1/catalog/suppliers/${pub.supplierId}`,
      `/api/v1/catalog/suppliers/${pub.supplierId}/products`,
      "/api/v1/catalog/collections",
      ...(collection ? [`/api/v1/catalog/collections/${collection.slug}`] : []),
      "/api/v1/catalog/featured-suppliers",
      "/api/v1/search/suggest?q=jute",
      "/api/v1/help/articles",
      ...(article ? [`/api/v1/help/articles/${article.slug}`] : []),
      "/api/v1/fx-rates",
    ];
    for (const url of urls) {
      const r = await call(page, "GET", url);
      if (r.status !== 200) failures.push(`GET ${url}: ${r.status}, expected 200`);
    }
    for (const url of [
      "/api/v1/catalog/products/PRD-99999999",
      "/api/v1/catalog/suppliers/SUP-99999999",
      "/api/v1/catalog/collections/no-such-collection-qa",
      "/api/v1/help/articles/no-such-article-qa",
    ]) {
      const r = await call(page, "GET", url);
      if (r.status !== 404) failures.push(`GET ${url}: ${r.status}, expected 404`);
    }
    // Contact details (BR-ACC-10) never reach a guest.
    const prof = await call(page, "GET", `/api/v1/catalog/suppliers/${pub.supplierId}`);
    expect(JSON.stringify(prof.body)).not.toMatch(/"contactEmail":"[^"]+"|"contactPhone":"[^"]+"/);
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
