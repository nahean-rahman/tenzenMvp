// T5-23 QA: impersonation ("view as", IMP-01…03; BR-IMP-01…04; CLAUDE.md "limited to Super Admin and Support, read-only
// and always audit-logged"; M5 scope §9 D13, ADR-011 item 10) against the M5 surface:
//   1. only Super Admin and Support may start it (every other staff role 403, parties 403 staff_only, guests 401);
//   2. during a view-as session every write is refused with 403 `impersonation_read_only` (M5 party writes, the
//      notification / preference / ticket writes, and the staff member's own console writes), nothing changes, and the
//      start, each refused write and the end appear in the audit log (AUD-01, and on /admin/audit with the View-as badge);
//   3. D13: finance amounts follow the STAFF user's own `admin.finance.amounts.view`: Support viewing as a supplier
//      Finance user (or a buyer Owner) reads masked amounts, Super Admin reads them unmasked; the portal pages show the
//      read-only notice and the masked finance notice.
// Runs once (1280) except the read-only page check (375 / 768 / 1280). Skips remotely.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { expectNoHorizontalOverflow } from "../shell/helpers";
import {
  A,
  B,
  S,
  STAFF_ROLES,
  SU,
  call,
  cleared,
  db,
  dispute,
  disposeContexts,
  eligible,
  invoice,
  newCtx,
  order,
  payment,
  settlement,
  staffCtx,
  ticket,
  upload,
  userCtx,
  world,
  type Method,
  type World,
} from "./m5-fixtures";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(!WIDTHS.includes(info.project.name), "375 / 768 / 1280");
  await isolateClient(page);
});
test.afterEach(disposeContexts);

const once = () => test.skip(test.info().project.name !== "chromium-1280", "API checks run once");
const reason = "Fictional QA: M5 read-only view-as check";

async function viewAs(
  ctx: APIRequestContext,
  targetUserId: string,
  workspaceKind: "buyer" | "supplier",
) {
  const r = await call(ctx, "POST", `${A}/impersonation`, { targetUserId, workspaceKind, reason });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body!.id as string;
}

/** Every object `{ amountMinor: number }` anywhere in a JSON body. */
function amounts(v: unknown, out: number[] = []): number[] {
  if (Array.isArray(v)) v.forEach((x) => amounts(x, out));
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.amountMinor === "number") out.push(o.amountMinor);
    for (const x of Object.values(o)) amounts(x, out);
  }
  return out;
}

/** A supplier with a settled history: a Paid settlement, a Cleared payment and an invoice. */
async function supplierWithMoney(w: World) {
  const stl = await settlement(w.buyer, w.s, "paid");
  const c = await cleared(w.buyer, w.s);
  const fin = await staffCtx(["finance"], `m5imp-fin-${w.t.slice(0, 6)}`);
  const inv = await invoice(c.order.id, fin.user.id);
  return { stl, c, inv };
}

test.describe("@WF-074 @WF-028 @WF-053 @WF-055 @WF-105 M5 impersonation", () => {
  test("@WF-074 only Super Admin and Support can start a view-as session (IMP-01); every other staff role 403, parties staff_only, guests 401; staff targets refused", async () => {
    once();
    test.setTimeout(150_000);
    const w = await world();
    const failures: string[] = [];
    for (const role of STAFF_ROLES) {
      const { ctx } = await staffCtx(
        [role],
        `m5imp-start-${role.replace(/_/g, "-")}-${w.t.slice(0, 6)}`,
      );
      const r = await call(ctx, "POST", `${A}/impersonation`, {
        targetUserId: w.buyer.owner.id,
        workspaceKind: "buyer",
        reason,
      });
      const allowed = role === "super_admin" || role === "support";
      if (allowed) {
        if (r.status !== 201) failures.push(`${role}: ${r.status} ${r.reason}, expected 201`);
        const end = await call(ctx, "DELETE", `${A}/impersonation`);
        if (end.status !== 204) failures.push(`${role} end: ${end.status}`);
      } else if (r.status !== 403 || r.reason !== "missing_permission")
        failures.push(`${role}: ${r.status} ${r.reason}, expected 403 missing_permission`);
    }
    for (const email of [w.buyer.owner.email, w.s.members.owner.email]) {
      const r = await call(await userCtx(email), "POST", `${A}/impersonation`, {
        targetUserId: w.buyer.manager.id,
        workspaceKind: "buyer",
        reason,
      });
      if (r.status !== 403 || r.reason !== "staff_only")
        failures.push(`${email}: ${r.status} ${r.reason}, expected 403 staff_only`);
    }
    const guest = await call(await newCtx(), "POST", `${A}/impersonation`, {
      targetUserId: w.buyer.owner.id,
      workspaceKind: "buyer",
      reason,
    });
    if (guest.status !== 401) failures.push(`guest: ${guest.status}, expected 401`);
    expect(failures, failures.join("\n")).toEqual([]);
    // A staff account can't be impersonated.
    const sa = await staffCtx(["super_admin"], `m5imp-staff-${w.t.slice(0, 6)}`);
    const other = await staffCtx(["finance"], `m5imp-target-${w.t.slice(0, 6)}`);
    const r = await call(sa.ctx, "POST", `${A}/impersonation`, {
      targetUserId: other.user.id,
      workspaceKind: "buyer",
      reason,
    });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain("target_is_staff");
    expect(await db.impersonationSession.count({ where: { staffId: sa.user.id } })).toBe(0);
  });

  test("@WF-028 @WF-105 @WF-114 Support viewing as a buyer Owner reads the M5 buyer pages' APIs; every write (party, notification, ticket and the agent's own console work) is 403 impersonation_read_only, changes nothing and is audited with the start and end", async () => {
    once();
    test.setTimeout(150_000);
    const w = await world();
    const o = await order(w.buyer, w.s, "delivered");
    await payment(o.id, "pending_clearance");
    const d = await dispute(o, w.buyer.owner, "open");
    const fresh = await order(w.buyer, w.s, "delivered");
    const n = await db.notification.create({
      data: {
        userId: w.buyer.owner.id,
        type: "payment.cleared",
        title: "Payment cleared (fictional)",
        link: `/buyer/orders/${o.publicId}`,
      },
    });
    const tk = await ticket(w.buyer.owner, { buyerCompanyId: w.buyer.id });
    const p = await eligible(w);
    const { ctx, user } = await staffCtx(["support"], `m5imp-buy-${w.t.slice(0, 6)}`);
    const impId = await viewAs(ctx, w.buyer.owner.id, "buyer");

    const failures: string[] = [];
    for (const [id, url] of [
      ["INV-05", `${B}/invoices`],
      ["ORD-15", `${B}/orders/facets`],
      ["DSP-03", `${B}/disputes/${d.publicId}`],
      ["NTF-01", "/api/v1/notifications?type=payments"],
      ["RTKT-01", "/api/v1/me/tickets"],
    ] as const) {
      const r = await call(ctx, "GET", url);
      if (r.status !== 200)
        failures.push(
          `${id} GET ${url}: ${r.status} ${r.reason}, expected 200 (reads as the target)`,
        );
    }
    const ev = await upload("dispute_evidence", w.buyer.owner.id, {
      kind: "buyer",
      id: w.buyer.id,
    });
    const writes: [string, Method, string, unknown?][] = [
      [
        "DSP-01",
        "POST",
        `${B}/orders/${fresh.publicId}/disputes`,
        { category: "damaged", description: "As the buyer (fictional)." },
      ],
      [
        "DSP-05",
        "POST",
        `${B}/disputes/${d.publicId}/messages`,
        { body: "As the buyer (fictional)." },
      ],
      ["DSP-07", "POST", `${B}/disputes/${d.publicId}/evidence`, { uploadIds: [ev.id] }],
      ["NTF-03", "POST", `/api/v1/notifications/${n.id}/read`, {}],
      ["NTF-04", "POST", "/api/v1/notifications/read-all", {}],
      [
        "NPREF-02",
        "PUT",
        "/api/v1/me/notification-preferences",
        { items: [{ event: "dispute.status", inApp: true, email: false }] },
      ],
      [
        "RTKT-02",
        "POST",
        "/api/v1/me/tickets",
        { category: "order", subject: "As the buyer", description: "As the buyer (fictional)." },
      ],
      ["ME-03", "PATCH", "/api/v1/me", { name: "Changed by staff" }],
      [
        "UPL-01",
        "POST",
        "/api/v1/uploads",
        {
          purpose: "dispute_evidence",
          fileName: "x.pdf",
          contentType: "application/pdf",
          sizeBytes: 100,
        },
      ],
      // The agent's own console work is refused too while the overlay is on (BR-IMP-02: the session is read-only).
      [
        "TKT-09",
        "POST",
        `${SU}/tickets/${tk.publicId}/messages`,
        { body: "Agent reply during view-as" },
      ],
      [
        "PAY-06",
        "POST",
        `${A}/finance/payments/${p.payment.id}/hold`,
        { reason: "During view-as" },
      ],
    ];
    for (const [id, m, url, data] of writes) {
      const r = await call(ctx, m, url, data);
      if (r.status !== 403 || r.reason !== "impersonation_read_only")
        failures.push(
          `${id} ${m} ${url}: ${r.status} ${r.reason ?? r.code}, expected 403 impersonation_read_only`,
        );
    }
    expect((await call(ctx, "DELETE", `${A}/impersonation`)).status).toBe(204);
    expect(failures, failures.join("\n")).toEqual([]);

    // Nothing changed.
    expect(await db.dispute.count({ where: { orderId: fresh.id } })).toBe(0);
    expect(await db.message.count({ where: { threadType: "dispute", threadId: d.id } })).toBe(0);
    expect(await db.evidence.count({ where: { disputeId: d.id } })).toBe(0);
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect(await db.notificationPreference.count({ where: { userId: w.buyer.owner.id } })).toBe(0);
    expect(await db.ticket.count({ where: { requesterId: w.buyer.owner.id } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: w.buyer.owner.id } })).name).not.toBe(
      "Changed by staff",
    );
    expect(await db.ticketMessage.count({ where: { ticketId: tk.id } })).toBe(1);
    expect((await db.payment.findUniqueOrThrow({ where: { id: p.payment.id } })).status).toBe(
      "pending_clearance",
    );

    // Audit: started, one write_refused per refused write (method + path, never the body), ended; actor = the agent.
    const rows = await db.auditLog.findMany({
      where: { actorId: user.id, action: { startsWith: "impersonation." } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const actions = rows.map((r) => r.action);
    expect(actions[0]).toBe("impersonation.started");
    expect(actions.at(-1)).toBe("impersonation.ended");
    const refused = rows.filter((r) => r.action === "impersonation.write_refused");
    expect(refused).toHaveLength(writes.length);
    const paths = refused.map((r) => (r.metadata as { path: string }).path).sort();
    expect(paths).toEqual(writes.map(([, , url]) => new URL(url, "http://x").pathname).sort());
    for (const r of refused) {
      expect(r.metadata).toMatchObject({
        impersonationId: impId,
        viewingAsUserId: w.buyer.owner.id,
      });
      expect(JSON.stringify(r.metadata)).not.toContain("As the buyer");
    }
    expect((rows[0]!.metadata as { targetUserId: string }).targetUserId).toBe(w.buyer.owner.id);

    // AUD-01 lists them for a Super Admin (impersonation group filter, the agent as actor).
    const sa = await staffCtx(["super_admin"], `m5imp-aud-${w.t.slice(0, 6)}`);
    const listed = await call(
      sa.ctx,
      "GET",
      `${A}/audit-logs?actorId=${user.id}&action=impersonation.`,
    );
    expect(listed.status).toBe(200);
    const items = (listed.body as { items: { action: string }[] }).items.map((i) => i.action);
    expect(items.filter((a) => a === "impersonation.write_refused")).toHaveLength(writes.length);
    expect(items).toContain("impersonation.started");
    expect(items).toContain("impersonation.ended");
  });

  test("@WF-053 @WF-105 Super Admin viewing as a supplier Owner: M5 supplier reads work, every supplier write is 403 impersonation_read_only and audited", async () => {
    once();
    test.setTimeout(150_000);
    const w = await world();
    const { stl } = await supplierWithMoney(w);
    const o = await order(w.buyer, w.s, "delivered");
    const d = await dispute(o, w.buyer.owner, "open");
    const fresh = await order(w.buyer, w.s, "delivered");
    const { ctx, user } = await staffCtx(["super_admin"], `m5imp-sup-${w.t.slice(0, 6)}`);
    await viewAs(ctx, w.s.members.owner.id, "supplier");
    const failures: string[] = [];
    for (const url of [
      `${S}/finance/summary`,
      `${S}/finance/payments`,
      `${S}/finance/settlements/${stl.publicId}`,
      `${S}/invoices`,
      `${S}/disputes/${d.publicId}`,
    ]) {
      const r = await call(ctx, "GET", url);
      if (r.status !== 200) failures.push(`GET ${url}: ${r.status} ${r.reason}`);
    }
    const ev = await upload("dispute_evidence", w.s.members.owner.id, {
      kind: "supplier",
      id: w.s.id,
    });
    const writes: [string, Method, string, unknown?][] = [
      [
        "DSP-02",
        "POST",
        `${S}/orders/${fresh.publicId}/disputes`,
        { category: "payment", description: "As the supplier (fictional)." },
      ],
      [
        "DSP-06",
        "POST",
        `${S}/disputes/${d.publicId}/messages`,
        { body: "As the supplier (fictional)." },
      ],
      ["DSP-08", "POST", `${S}/disputes/${d.publicId}/evidence`, { uploadIds: [ev.id] }],
      [
        "NPREF-02",
        "PUT",
        "/api/v1/me/notification-preferences",
        { items: [{ event: "payment.status", inApp: true, email: false }] },
      ],
    ];
    for (const [id, m, url, data] of writes) {
      const r = await call(ctx, m, url, data);
      if (r.status !== 403 || r.reason !== "impersonation_read_only")
        failures.push(`${id} ${m} ${url}: ${r.status} ${r.reason ?? r.code}`);
    }
    expect((await call(ctx, "DELETE", `${A}/impersonation`)).status).toBe(204);
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.dispute.count({ where: { orderId: fresh.id } })).toBe(0);
    expect(await db.message.count({ where: { threadType: "dispute", threadId: d.id } })).toBe(0);
    expect(
      await db.auditLog.count({
        where: { actorId: user.id, action: "impersonation.write_refused" },
      }),
    ).toBe(writes.length);
  });

  test("@WF-053 @WF-028 D13: Support viewing as a supplier Finance user or a buyer Owner reads finance amounts masked; Super Admin viewing as the same users reads them unmasked", async () => {
    once();
    test.setTimeout(150_000);
    const w = await world();
    const { stl } = await supplierWithMoney(w);
    // The parties themselves see their amounts.
    const own = await call(await userCtx(w.s.members.finance.email), "GET", `${S}/finance/summary`);
    expect(own.status).toBe(200);
    expect(amounts(own.body).length).toBeGreaterThan(0);

    const reads = {
      supplier: [
        `${S}/finance/summary`,
        `${S}/finance/payments`,
        `${S}/finance/settlements`,
        `${S}/finance/settlements/${stl.publicId}`,
      ],
      buyer: [`${B}/invoices`],
    };
    const failures: string[] = [];
    for (const role of ["support", "super_admin"] as StaffRole[]) {
      const { ctx } = await staffCtx(
        [role],
        `m5imp-d13-${role.replace(/_/g, "-")}-${w.t.slice(0, 6)}`,
      );
      for (const [kind, target] of [
        ["supplier", w.s.members.finance.id],
        ["buyer", w.buyer.owner.id],
      ] as const) {
        await viewAs(ctx, target, kind);
        for (const url of reads[kind]) {
          const r = await call(ctx, "GET", url);
          const found = amounts(r.body);
          const flagged = JSON.stringify(r.body).includes('"masked":true');
          if (r.status !== 200) failures.push(`${role} as ${kind} GET ${url}: ${r.status}`);
          else if (role === "support" && (found.length > 0 || !flagged))
            failures.push(
              `${role} as ${kind} GET ${url}: amounts ${JSON.stringify(found)} masked-flag ${flagged}, expected masked`,
            );
          else if (role === "super_admin" && found.length === 0)
            failures.push(`${role} as ${kind} GET ${url}: no amounts, expected unmasked`);
        }
        expect((await call(ctx, "DELETE", `${A}/impersonation`)).status).toBe(204);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("@WF-053 @WF-055 @WF-114 the portal pages under view-as: read-only notices, Mark All as Read disabled, preference switches disabled, finance amounts masked for Support", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const w = await world();
    await supplierWithMoney(w);
    await db.notification.create({
      data: {
        userId: w.s.members.finance.id,
        type: "settlement.paid",
        title: "Settlement paid (fictional)",
        link: "/supplier/finance",
      },
    });
    await enrolledStaffSession(page, ["support"], `m5imp-ui-${w.t.slice(0, 6)}`);
    const start = await page.request.post(`${A}/impersonation`, {
      headers: { origin: new URL(test.info().project.use.baseURL!).origin },
      data: { targetUserId: w.s.members.finance.id, workspaceKind: "supplier", reason },
    });
    expect(start.status()).toBe(201);
    await assertReadOnlyPages(page);
    // T5-28: the Contact Support forms show the read-only notice and cannot be sent (supplier, then a buyer Owner).
    await assertTicketFormReadOnly(page, "/supplier/support/new");
    const origin = new URL(test.info().project.use.baseURL!).origin;
    expect((await page.request.delete(`${A}/impersonation`, { headers: { origin } })).status()).toBe(204);
    const buyerStart = await page.request.post(`${A}/impersonation`, {
      headers: { origin },
      data: { targetUserId: w.buyer.owner.id, workspaceKind: "buyer", reason },
    });
    expect(buyerStart.status()).toBe(201);
    await assertTicketFormReadOnly(page, "/buyer/support/new");
  });
});

async function assertTicketFormReadOnly(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId("ticket-new")).toBeVisible();
  await expect(page.getByTestId("read-only-notice")).toBeVisible();
  await expect(page.getByTestId("ticket-submit")).toBeDisabled();
  await expectNoHorizontalOverflow(page);
}

async function assertReadOnlyPages(page: Page) {
  await page.goto("/supplier/notifications");
  await expect(page.getByTestId("notification-centre")).toBeVisible();
  await expect(page.getByText("Read-only view").first()).toBeVisible();
  // The target's own notice is listed (NTF-01 reads as the target), not an error state.
  await expect(page.getByText("Settlement paid (fictional)")).toBeVisible();
  await expect(page.getByTestId("notifications-mark-all")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("notification-mark-read")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.goto("/supplier/settings/notifications");
  await expect(page.getByTestId("read-only-notice")).toBeVisible();
  const boxes = page.getByTestId("npref-row").first().getByRole("checkbox");
  for (let i = 0; i < (await boxes.count()); i++) await expect(boxes.nth(i)).toBeDisabled();
  await expectNoHorizontalOverflow(page);

  await page.goto("/supplier/finance");
  await expect(page.getByTestId("finance-masked")).toBeVisible();
  await expectNoHorizontalOverflow(page);
}
