// T5-12 backend package D (admin platform): ADASH-01, AUD-01…03, SET-01/02 (+ CFG-01 maintenance), NTPL-01/02,
// ROLE-01…04, impersonation read-only regression on every write (CTO D13), staff 2FA and the 30-minute idle timeout.
// Real route handlers, real Better Auth and PostgreSQL (scripts/with-db.mjs). The database is shared with the other API
// test files, so global counts are asserted as deltas and rows are found by their own ids.
import { randomUUID } from "node:crypto";
import {
  adminDashboardSchema,
  auditLogDetailSchema,
  auditLogPageSchema,
  customRoleSchema,
  notificationTemplateListSchema,
  notificationTemplateSchema,
  roleMatrixSchema,
  settingsSectionViewSchema,
  type StaffRole,
} from "@tenzen/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GET as dashboardRoute } from "../../apps/web/src/app/api/v1/admin/dashboard/route";
import { GET as auditListRoute } from "../../apps/web/src/app/api/v1/admin/audit-logs/route";
import * as auditDetailModule from "../../apps/web/src/app/api/v1/admin/audit-logs/[auditLogId]/route";
import { GET as auditExportRoute } from "../../apps/web/src/app/api/v1/admin/audit-logs/export/route";
import { GET as sectionGet, PUT as sectionPut } from "../../apps/web/src/app/api/v1/admin/settings/[section]/route";
import { GET as rolesGet, POST as rolesPost } from "../../apps/web/src/app/api/v1/admin/settings/roles/route";
import { DELETE as roleDelete, PATCH as rolePatch } from "../../apps/web/src/app/api/v1/admin/settings/roles/[roleId]/route";
import { GET as templatesGet } from "../../apps/web/src/app/api/v1/admin/settings/notification-templates/route";
import { PATCH as templatePatch } from "../../apps/web/src/app/api/v1/admin/settings/notification-templates/[templateId]/route";
import { DELETE as endImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as configRoute } from "../../apps/web/src/app/api/v1/config/route";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, createBuyer, db, json, type Jar, type Json } from "./_helpers";
import { staffWith2fa, staffWithout2fa } from "./_staff";
import { makeSupplierCompany } from "./_supplier";
import { withFlag } from "./_verification";

afterEach(() => {
  resetClock();
  resetFlagCache();
});
afterAll(async () => db.$disconnect());

const ROLES: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"];
type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
const staff = {} as Record<StaffRole, Staff>;
const S = (r: StaffRole) => staff[r];

beforeAll(async () => {
  for (const r of ROLES) staff[r] = await staffWith2fa([r], `t512-${r}`);
}, 120_000);

const get = (handler: Parameters<typeof call>[0], path: string, jar: Jar | undefined, params: Record<string, string> = {}) =>
  call(handler, path, { jar, params });

// ---- ADASH-01 ---------------------------------------------------------------------------------------------------------
describe("ADASH-01 admin dashboard (WF-058, BR-ADM-02 live queries)", () => {
  it("every staff role but Support reads it (B-46); buyers 403, anonymous 401", async () => {
    for (const r of ROLES) {
      const res = await get(dashboardRoute, "/api/v1/admin/dashboard", S(r).jar);
      if (r === "support") {
        expect(res.status, r).toBe(403);
        continue;
      }
      expect(res.status, r).toBe(200);
      adminDashboardSchema.parse(await json(res));
    }
    const b = await createBuyer("t512-dash-buyer");
    expect((await get(dashboardRoute, "/api/v1/admin/dashboard", b.jar)).status).toBe(403);
    expect((await get(dashboardRoute, "/api/v1/admin/dashboard", undefined)).status).toBe(401);
  });

  it("amounts are a masked block without admin.finance.amounts.view (BR-FIN-11); counts stay visible", async () => {
    for (const r of ["operations", "verification", "moderator"] as const) {
      const body = await json(await get(dashboardRoute, "/api/v1/admin/dashboard", S(r).jar));
      expect(body.masked, r).toBe(true);
      expect(body.clearance, r).toEqual({ pendingUsd: null, clearedUsd: null, exceptionsUsd: null });
      expect(body.charts.grossTradeValue.every((m: { amountUsd: unknown }) => m.amountUsd === null), r).toBe(true);
      expect(typeof body.attention.paymentsPendingClearance).toBe("number");
    }
    for (const r of ["super_admin", "finance", "disputes"] as const) {
      const body = await json(await get(dashboardRoute, "/api/v1/admin/dashboard", S(r).jar));
      expect(body.masked, r).toBe(false);
      expect(body.clearance.pendingUsd, r).toMatchObject({ currency: "USD" });
    }
  });

  it("KPIs come from the database: a new buyer, an accepted order and a pending payment move the numbers", async () => {
    const read = async () => json(await get(dashboardRoute, "/api/v1/admin/dashboard?range=7d", S("finance").jar));
    const before = await read();
    const month = new Date().toISOString().slice(0, 7);
    const gmvOf = (b: Json) => b.charts.grossTradeValue.find((m: { month: string }) => m.month === month)?.amountUsd.amountMinor ?? 0;

    const buyer = await createBuyer("t512-dash-kpi");
    const { company: sup } = await makeSupplierCompany({ verificationLevel: "verified" });
    const order = await db.order.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: buyer.company.id,
        supplierId: sup.id,
        createdById: buyer.id,
        placedByUserId: buyer.id,
        status: "delivered",
        subtotalMinor: 9_000_000n,
        totalMinor: 9_000_000n,
        currency: "BDT",
        fxRateToUsd: "0.00820000",
        submittedAt: new Date(),
        acceptedAt: new Date(),
        deliveredAt: new Date(),
      },
    });
    await db.payment.create({
      data: { id: randomUUID(), orderId: order.id, amountMinor: 9_000_000n, currency: "BDT", status: "pending_clearance", clearanceEligibleAt: new Date() },
    });

    const after = await read();
    adminDashboardSchema.parse(after);
    expect(after.marketplace.totalBuyers - before.marketplace.totalBuyers).toBe(1);
    expect(after.marketplace.totalSuppliers - before.marketplace.totalSuppliers).toBe(1);
    expect(after.marketplace.verifiedSuppliers - before.marketplace.verifiedSuppliers).toBe(1);
    expect(after.marketplace.activeOrders - before.marketplace.activeOrders).toBe(1);
    expect(after.attention.paymentsPendingClearance - before.attention.paymentsPendingClearance).toBe(1);
    // BR-ADM-17: USD via orders.fx_rate_to_usd (9,000,000 BDT minor × 0.0082 = 73,800 USD minor).
    expect(after.clearance.pendingUsd.amountMinor - before.clearance.pendingUsd.amountMinor).toBe(73_800);
    expect(gmvOf(after) - gmvOf(before)).toBe(73_800);
    expect(after.charts.ordersByStatus.delivered - before.charts.ordersByStatus.delivered).toBe(1);
    expect(after.charts.ordersByStatus).not.toHaveProperty("draft");
  });

  it("range: 7d / 30d / 90d presets; custom needs from and to, at most 366 days (422 otherwise)", async () => {
    const r7 = await json(await get(dashboardRoute, "/api/v1/admin/dashboard?range=7d", S("super_admin").jar));
    expect(new Date(r7.range.to).getTime() - new Date(r7.range.from).getTime()).toBe(7 * 86_400_000);
    const custom = await json(await get(dashboardRoute, "/api/v1/admin/dashboard?range=custom&from=2026-01-01&to=2026-03-31", S("super_admin").jar));
    expect(custom.range).toEqual({ from: "2026-01-01T00:00:00.000Z", to: "2026-03-31T23:59:59.999Z" });
    expect(custom.charts.grossTradeValue.map((m: { month: string }) => m.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    for (const q of ["range=custom", "range=custom&from=2026-01-01", "range=custom&from=2026-01-01&to=2027-06-01", "range=custom&from=2026-02-01&to=2026-01-01", "range=7d&from=2026-01-01", "range=1y"]) {
      expect((await get(dashboardRoute, `/api/v1/admin/dashboard?${q}`, S("super_admin").jar)).status, q).toBe(422);
    }
  });
});

// ---- AUD-01…03 --------------------------------------------------------------------------------------------------------
describe("AUD-01…03 audit log search (WF-074)", () => {
  const entity = { product: randomUUID(), payment: randomUUID(), flagHit: randomUUID() };
  let paymentRowId = "";
  let productRowId = "";

  beforeAll(async () => {
    const actor = S("finance");
    const p = await db.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: "staff:finance",
        action: "payment.cleared",
        entityType: "Payment",
        entityId: entity.payment,
        entityPublicId: "ORD-990001",
        before: { status: "pending_clearance", amountMinor: 1_050_000 },
        after: { status: "cleared", amountMinor: 1_050_000, lines: [{ totalMinor: 500 }] },
        metadata: { reason: "Fictional clearance", netUsdMinor: 1_050_000 },
        ip: "10.1.2.3",
        userAgent: "tenzen-api-tests",
      },
    });
    paymentRowId = p.id;
    const prod = await db.auditLog.create({
      data: { actorId: S("moderator").id, actorRole: "staff:moderator", action: "product.approved", entityType: "Product", entityId: entity.product, after: { status: "approved" } },
    });
    productRowId = prod.id;
    await db.auditLog.create({
      data: { actorId: null, actorRole: "system", action: "flag_hit.created", entityType: "FlagHit", entityId: entity.flagHit, after: { status: "open" } },
    });
  });

  it("AUD-01: full-scope roles filter by entity (UUID or public id), action prefix, actor and date; Support 403", async () => {
    for (const r of ["super_admin", "operations", "finance", "disputes"] as const) {
      const res = await get(auditListRoute, `/api/v1/admin/audit-logs?entityId=${entity.payment}`, S(r).jar);
      expect(res.status, r).toBe(200);
      const page = auditLogPageSchema.parse(await json(res));
      expect(page.items.map((i) => i.id), r).toEqual([paymentRowId]);
      expect(page.items[0]).toMatchObject({ actor: { id: S("finance").id, kind: "staff", name: expect.any(String) }, reason: "Fictional clearance", hasDiff: true });
    }
    const sa = S("super_admin").jar;
    const ids = async (q: string) => (await json(await get(auditListRoute, `/api/v1/admin/audit-logs?${q}`, sa))).items.map((i: { id: string }) => i.id);
    expect(await ids("entityId=ord-990001&entityType=Payment")).toEqual([paymentRowId]);
    expect(await ids(`action=payment.&entityId=${entity.payment}`)).toEqual([paymentRowId]);
    expect(await ids(`action=payment&entityId=${entity.payment}`)).toEqual([]);
    expect(await ids(`actorId=${S("moderator").id}&entityId=${entity.product}`)).toEqual([productRowId]);
    expect(await ids(`entityId=${entity.payment}&from=2000-01-01T00:00:00Z&to=2000-01-02T00:00:00Z`)).toEqual([]);
    expect((await get(auditListRoute, "/api/v1/admin/audit-logs?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z", sa)).status).toBe(422);
    expect((await get(auditListRoute, "/api/v1/admin/audit-logs?limit=500", sa)).status).toBe(422);
    expect((await get(auditListRoute, "/api/v1/admin/audit-logs", S("support").jar)).status).toBe(403);
  });

  it("AUD-01 pagination: newest first with a cursor", async () => {
    const sa = S("super_admin").jar;
    const first = await json(await get(auditListRoute, "/api/v1/admin/audit-logs?limit=2", sa));
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await json(await get(auditListRoute, `/api/v1/admin/audit-logs?limit=2&cursor=${first.nextCursor}`, sa));
    expect(new Date(second.items[0].at).getTime()).toBeLessThanOrEqual(new Date(first.items[1].at).getTime());
    expect(second.items.map((i: { id: string }) => i.id)).not.toContain(first.items[1].id);
    expect((await get(auditListRoute, "/api/v1/admin/audit-logs?cursor=bogus", sa)).status).toBe(422);
  });

  it("own area: Verification and Moderator see only their entity types; a filter outside it is empty, a row outside it 404", async () => {
    const list = async (r: StaffRole, q: string) =>
      (await json(await get(auditListRoute, `/api/v1/admin/audit-logs?${q}`, S(r).jar))).items.map((i: { id: string }) => i.id);
    expect(await list("moderator", `entityId=${entity.product}`)).toEqual([productRowId]);
    expect(await list("moderator", `entityId=${entity.payment}`)).toEqual([]);
    expect(await list("moderator", "entityType=Payment")).toEqual([]);
    expect(await list("verification", `entityId=${entity.flagHit}`)).toHaveLength(1);
    expect(await list("verification", `entityId=${entity.product}`)).toEqual([]);
    const types = new Set(
      (await json(await get(auditListRoute, "/api/v1/admin/audit-logs?limit=100", S("moderator").jar))).items.map((i: { entityType: string }) => i.entityType),
    );
    for (const t of types) expect(["Product", "ProductRevision", "ModerationAppeal", "Category", "CategoryAttribute"]).toContain(t);

    const detail = (r: StaffRole, id: string) => get(auditDetailModule.GET, `/api/v1/admin/audit-logs/${id}`, S(r).jar, { auditLogId: id });
    expect((await detail("moderator", paymentRowId)).status).toBe(404);
    expect((await detail("verification", productRowId)).status).toBe(404);
    expect((await detail("moderator", productRowId)).status).toBe(200);
    expect((await detail("super_admin", randomUUID())).status).toBe(404);
    expect((await detail("super_admin", "not-a-uuid")).status).toBe(404);
    expect((await detail("support", productRowId)).status).toBe(403);
  });

  it("AUD-02 masks finance amounts in before / after / metadata for roles without admin.finance.amounts.view", async () => {
    const detail = async (r: StaffRole) =>
      auditLogDetailSchema.parse(await json(await get(auditDetailModule.GET, `/api/v1/admin/audit-logs/${paymentRowId}`, S(r).jar, { auditLogId: paymentRowId })));
    const ops = await detail("operations");
    expect(ops.masked).toBe(true);
    expect(ops.before).toEqual({ status: "pending_clearance", amountMinor: null });
    expect(ops.after).toEqual({ status: "cleared", amountMinor: null, lines: [{ totalMinor: null }] });
    expect(ops.metadata).toEqual({ reason: "Fictional clearance", netUsdMinor: null });
    expect(ops.maskedFields.sort()).toEqual(["after.amountMinor", "after.lines.0.totalMinor", "before.amountMinor", "metadata.netUsdMinor"]);
    for (const r of ["finance", "super_admin", "disputes"] as const) {
      const d = await detail(r);
      expect(d.masked, r).toBe(false);
      expect(d.maskedFields, r).toEqual([]);
      expect(d.after, r).toMatchObject({ amountMinor: 1_050_000 });
    }
  });

  it("BR-GEN-08: append-only — no update or delete route, and the table refuses UPDATE / DELETE", async () => {
    expect(Object.keys(auditDetailModule).filter((k) => ["PATCH", "PUT", "DELETE", "POST"].includes(k))).toEqual([]);
    await expect(db.auditLog.update({ where: { id: productRowId }, data: { action: "tampered" } })).rejects.toThrow();
    await expect(db.auditLog.delete({ where: { id: productRowId } })).rejects.toThrow();
    expect((await db.auditLog.findUniqueOrThrow({ where: { id: productRowId } })).action).toBe("product.approved");
  });

  it("AUD-03 export: Super Admin only, CSV with masked JSON columns, ≤ 366 days, itself audited", async () => {
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const path = `/api/v1/admin/audit-logs/export?entityId=${entity.payment}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    for (const r of ["operations", "finance", "disputes", "verification", "moderator", "support"] as const) {
      expect((await get(auditExportRoute, path, S(r).jar)).status, r).toBe(403);
    }
    const res = await get(auditExportRoute, path, S("super_admin").jar);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    const csv = await res.text();
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("timestamp,actor,role,impersonator,action,entity_type,entity_id,public_id,ip,user_agent,before,after");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("payment.cleared");
    expect(lines[1]).toContain(entity.payment);
    const exported = await db.auditLog.findFirst({ where: { action: "audit_log.exported", actorId: S("super_admin").id }, orderBy: { createdAt: "desc" } });
    expect(exported?.metadata).toMatchObject({ rows: 1, filters: { entityId: entity.payment } });

    const sa = S("super_admin").jar;
    expect((await get(auditExportRoute, "/api/v1/admin/audit-logs/export", sa)).status).toBe(422);
    expect((await get(auditExportRoute, `/api/v1/admin/audit-logs/export?from=2025-01-01T00:00:00Z&to=2026-06-01T00:00:00Z`, sa)).status).toBe(422);
  });
});

// ---- SET-01 / SET-02 --------------------------------------------------------------------------------------------------
describe("SET-01 / SET-02 settings sections (WF-075, CTO D12)", () => {
  const sec = (section: string) => ({ path: `/api/v1/admin/settings/${section}`, params: { section } });
  const read = (r: StaffRole, section: string) => call(sectionGet, sec(section).path, { jar: S(r).jar, params: sec(section).params });
  const write = (jar: Jar, section: string, values: { key: string; value: unknown }[]) =>
    call(sectionPut, sec(section).path, { method: "PUT", jar, params: sec(section).params, body: { values } });

  it("section keys: system / security / marketplace Super Admin; fees + Finance; orders + Operations; Support none", async () => {
    const allowed: Record<string, StaffRole[]> = {
      system: ["super_admin"],
      security: ["super_admin"],
      marketplace: ["super_admin"],
      fees: ["super_admin", "finance"],
      orders: ["super_admin", "operations"],
    };
    for (const [section, roles] of Object.entries(allowed)) {
      for (const r of ROLES) {
        const res = await read(r, section);
        expect(res.status, `${r} ${section}`).toBe(roles.includes(r) ? 200 : 403);
        if (res.status === 200) settingsSectionViewSchema.parse(await json(res));
      }
    }
    expect((await read("super_admin", "currency")).status).toBe(404);
  });

  it("fixed business-rule values are read-only with their source (5 / 7 / 3 days, $50,000, 30 min, 2FA, English, USD + BDT)", async () => {
    const values = async (section: string) =>
      Object.fromEntries((await json(await read("super_admin", section))).values.map((v: { key: string }) => [v.key, v]));
    const orders = await values("orders");
    expect(orders["orders.auto_cancel_days"]).toMatchObject({ value: 5, editable: false, flag: "FF_EDITABLE_ORDER_RULES" });
    expect(orders["orders.auto_confirm_days"]).toMatchObject({ value: 7, editable: false });
    expect(orders["orders.clearance_days"]).toMatchObject({ value: 3, editable: false });
    const fees = await values("fees");
    expect(fees["finance.second_approval_threshold_usd"]).toMatchObject({ value: 50_000, editable: false, source: "BR-FIN-04" });
    // BR-FIN-07 (approved D-31, B-17): editable only while FF_PLATFORM_FEE is on (tests/api/finance-d31.api.test.ts).
    await withFlag("FF_PLATFORM_FEE", false, async () => {
      expect((await values("fees"))["fees.platform_fee_percent"]).toMatchObject({ value: 0, editable: false, flag: "FF_PLATFORM_FEE" });
    });
    const security = await values("security");
    expect(security["security.staff_idle_timeout_minutes"]).toMatchObject({ value: 30, editable: false });
    expect(security["security.staff_2fa_required"]).toMatchObject({ value: true, editable: false });
    expect(security["security.admin_ip_allowlist"]).toMatchObject({ value: [], editable: false, flag: "FF_EDITABLE_PLATFORM_SETTINGS" });
    const market = await values("marketplace");
    expect(market["marketplace.currencies"]).toMatchObject({ value: ["USD", "BDT"], editable: false });
    const system = await values("system");
    expect(system["system.localization"].value).toMatchObject({ language: "en", languageLocked: true });
    expect(system["system.maintenance"]).toMatchObject({ editable: true, source: "BR-ADM-01" });

    const ro = await write(S("super_admin").jar, "system", [{ key: "system.localization", value: { language: "bn" } }]);
    expect(ro.status).toBe(422);
    expect((await json(ro)).error.details).toMatchObject({ reason: "read_only", fields: ["system.localization"] });
    const ro2 = await write(S("super_admin").jar, "orders", [{ key: "orders.auto_cancel_days", value: 6 }]);
    expect((await json(ro2)).error.details.reason).toBe("read_only");
    const unknown = await write(S("super_admin").jar, "system", [{ key: "fees.platform_fee_percent", value: 1 }]);
    expect(unknown.status).toBe(422);
    expect((await json(unknown)).error.details.issues[0].code).toBe("unknown_setting");
  });

  it("maintenance mode (BR-ADM-01): Super Admin turns it on, CFG-01 shows it, audited; Finance may not", async () => {
    const sa = S("super_admin").jar;
    expect((await write(S("finance").jar, "system", [{ key: "system.maintenance", value: { enabled: true } }])).status).toBe(403);
    expect((await write(sa, "system", [{ key: "system.maintenance", value: { enabled: "yes" } }])).status).toBe(422);
    try {
      const on = await write(sa, "system", [
        { key: "system.maintenance", value: { enabled: true, message: "Fictional maintenance window", until: "2026-12-31T22:00:00Z" } },
      ]);
      expect(on.status).toBe(200);
      const view = settingsSectionViewSchema.parse(await json(on));
      expect(view.values.find((v) => v.key === "system.maintenance")).toMatchObject({
        value: { enabled: true, message: "Fictional maintenance window", until: "2026-12-31T22:00:00Z" },
        updatedBy: { id: S("super_admin").id },
      });
      const cfg = await json(await call(configRoute, "/api/v1/config"));
      expect(cfg.maintenance).toEqual({ enabled: true, message: "Fictional maintenance window", until: "2026-12-31T22:00:00Z" });
      const row = await db.systemSetting.findUniqueOrThrow({ where: { key: "system.maintenance" } });
      const a = await db.auditLog.findFirst({ where: { action: "system_setting.updated", entityId: row.id }, orderBy: { createdAt: "desc" } });
      expect(a?.after).toMatchObject({ key: "system.maintenance", value: { enabled: true } });
      expect(a?.actorId).toBe(S("super_admin").id);
    } finally {
      expect((await write(sa, "system", [{ key: "system.maintenance", value: { enabled: false } }])).status).toBe(200);
    }
    expect((await json(await call(configRoute, "/api/v1/config"))).maintenance.enabled).toBe(false);
  });

  it("proposed values are editable only with their flag on (B-16 orders, B-101 IP allowlist / countries)", async () => {
    await withFlag("FF_EDITABLE_ORDER_RULES", true, async () => {
      expect((await write(S("operations").jar, "orders", [{ key: "orders.auto_cancel_days", value: 0 }])).status).toBe(422);
      const r = await write(S("operations").jar, "orders", [{ key: "orders.auto_cancel_days", value: 5 }]);
      expect(r.status).toBe(200);
      expect((await json(r)).values.find((v: { key: string }) => v.key === "orders.auto_cancel_days")).toMatchObject({ value: 5, editable: true });
    });
    await withFlag("FF_EDITABLE_PLATFORM_SETTINGS", true, async () => {
      const bad = await write(S("super_admin").jar, "security", [{ key: "security.admin_ip_allowlist", value: ["not-an-ip"] }]);
      expect(bad.status).toBe(422);
      const ok = await write(S("super_admin").jar, "security", [{ key: "security.admin_ip_allowlist", value: [] }]);
      expect(ok.status).toBe(200);
      expect((await write(S("super_admin").jar, "security", [{ key: "security.staff_idle_timeout_minutes", value: 60 }])).status).toBe(422);
    });
  });
});

// ---- NTPL-01 / NTPL-02 ------------------------------------------------------------------------------------------------
describe("NTPL-01 / NTPL-02 notification templates (ADR-011 item 7)", () => {
  it("lists one row per event key and channel; Super Admin only", async () => {
    const res = await get(templatesGet, "/api/v1/admin/settings/notification-templates", S("super_admin").jar);
    expect(res.status).toBe(200);
    const list = notificationTemplateListSchema.parse(await json(res));
    const keys = new Set(list.items.map((t) => `${t.eventKey}|${t.channel}`));
    expect(keys.has("dispute.status|email")).toBe(true);
    expect(keys.has("payment.status|in_app")).toBe(true);
    expect(list.items.every((t) => t.placeholders.join(",") === "title,body,link")).toBe(true);
    const email = await json(await get(templatesGet, "/api/v1/admin/settings/notification-templates?channel=email&eventKey=dispute.status", S("super_admin").jar));
    expect(email.items).toHaveLength(1);
    expect((await get(templatesGet, "/api/v1/admin/settings/notification-templates?channel=sms", S("super_admin").jar)).status).toBe(422);
    for (const r of ROLES.filter((x) => x !== "super_admin")) {
      expect((await get(templatesGet, "/api/v1/admin/settings/notification-templates", S(r).jar)).status, r).toBe(403);
    }
  });

  it("edits subject / body with known placeholders only, resets to the default, audits both", async () => {
    const sa = S("super_admin").jar;
    const list = await json(await get(templatesGet, "/api/v1/admin/settings/notification-templates?eventKey=ticket.status", sa));
    const email = list.items.find((t: { channel: string }) => t.channel === "email");
    const inApp = list.items.find((t: { channel: string }) => t.channel === "in_app");
    const patch = (id: string, body: unknown, jar = sa) =>
      call(templatePatch, `/api/v1/admin/settings/notification-templates/${id}`, { method: "PATCH", jar, params: { templateId: id }, body });

    const unknown = await patch(email.id, { body: "Hello {{buyerName}}" });
    expect(unknown.status).toBe(422);
    expect((await json(unknown)).error.details.issues[0].code).toBe("unknown_placeholder");
    expect((await json(await patch(inApp.id, { subject: "Hi" }))).error.details.issues[0].code).toBe("subject_not_allowed");
    expect((await patch(email.id, { subject: null })).status).toBe(422);
    expect((await patch(email.id, {})).status).toBe(422);
    expect((await patch(email.id, { body: "x", resetToDefault: true })).status).toBe(422);
    expect((await patch(randomUUID(), { body: "x" })).status).toBe(404);
    expect((await patch(email.id, { body: "x" }, S("operations").jar)).status).toBe(403);

    try {
      const ok = await patch(email.id, { subject: "Tenzen ticket: {{title}}", body: "{{body}}\n\nView: {{link}}" });
      expect(ok.status).toBe(200);
      const t = notificationTemplateSchema.parse(await json(ok));
      expect(t).toMatchObject({ isDefault: false, subject: "Tenzen ticket: {{title}}", updatedBy: { id: S("super_admin").id } });
      const a = await db.auditLog.findFirst({ where: { action: "notification_template.updated", entityId: email.id }, orderBy: { createdAt: "desc" } });
      expect(a?.before).toMatchObject({ subject: "{{title}}" });
      expect(a?.after).toMatchObject({ subject: "Tenzen ticket: {{title}}" });
    } finally {
      const reset = await patch(email.id, { resetToDefault: true });
      expect(reset.status).toBe(200);
      expect((await json(reset)).isDefault).toBe(true);
    }
  });
});

// ---- ROLE-01…04 -------------------------------------------------------------------------------------------------------
describe("ROLE-01…04 custom roles (BR-ADM-04, CTO D12)", () => {
  const create = (body: unknown, jar = S("super_admin").jar) => call(rolesPost, "/api/v1/admin/settings/roles", { jar, body });
  const patch = (id: string, body: unknown, jar = S("super_admin").jar) =>
    call(rolePatch, `/api/v1/admin/settings/roles/${id}`, { method: "PATCH", jar, params: { roleId: id }, body });
  const del = (id: string, jar = S("super_admin").jar) =>
    call(roleDelete, `/api/v1/admin/settings/roles/${id}`, { method: "DELETE", jar, params: { roleId: id } });
  const name = () => `Audit exporters ${randomUUID().slice(0, 6)}`;

  it("ROLE-01: system roles read-only, impersonate never assignable; Super Admin only", async () => {
    const res = await get(rolesGet, "/api/v1/admin/settings/roles", S("super_admin").jar);
    expect(res.status).toBe(200);
    const m = roleMatrixSchema.parse(await json(res));
    expect(m.systemRoles.map((r) => r.role)).toEqual(ROLES);
    expect(m.systemRoles.every((r) => r.editable === false)).toBe(true);
    expect(m.systemRoles.find((r) => r.role === "super_admin")?.permissions).toContain("admin.users.impersonate");
    expect(m.permissionKeys.find((k) => k.key === "admin.users.impersonate")).toEqual({ key: "admin.users.impersonate", area: "admin.users", assignable: false });
    expect(m.permissionKeys.find((k) => k.key === "admin.audit.export")?.assignable).toBe(true);
    expect(m.permissionKeys.every((k) => k.key.startsWith("admin.") || k.key.startsWith("support."))).toBe(true);
    for (const r of ROLES.filter((x) => x !== "super_admin")) {
      expect((await get(rolesGet, "/api/v1/admin/settings/roles", S(r).jar)).status, r).toBe(403);
      expect((await create({ name: name(), permissions: ["admin.audit.view"] }, S(r).jar)).status, r).toBe(403);
    }
  });

  it("ROLE-02 refuses admin.users.impersonate, console and non-staff keys, unknown keys and non-staff assignees (422)", async () => {
    const buyer = await createBuyer("t512-role-buyer");
    const code = async (body: unknown) => (await json(await create(body))).error.details.issues[0].code;
    expect(await code({ name: name(), permissions: ["admin.users.impersonate"] })).toBe("permission_not_assignable");
    expect(await code({ name: name(), permissions: ["console.admin.access"] })).toBe("permission_not_assignable");
    expect(await code({ name: name(), permissions: ["buyer.orders.view"] })).toBe("permission_not_assignable");
    // T5-28 (security S3): keys that grant or reset access would let a custom role escalate to Super Admin / impersonation.
    for (const key of ["admin.staff.manage", "admin.settings.roles", "admin.settings.security", "admin.users.reset_access"])
      expect(await code({ name: name(), permissions: [key] }), key).toBe("permission_not_assignable");
    expect(await code({ name: name(), permissions: ["admin.nope.view"] })).toBe("unknown_permission");
    expect(await code({ name: name(), permissions: ["admin.audit.view"], assignedUserIds: [buyer.id] })).toBe("not_staff");
    expect(await code({ name: name(), permissions: ["admin.audit.view"], assignedUserIds: [randomUUID()] })).toBe("not_staff");
    const deactivated = await staffWith2fa(["operations"], "t512-deact");
    await db.user.update({ where: { id: deactivated.id }, data: { status: "deactivated" } });
    expect(await code({ name: name(), permissions: ["admin.audit.view"], assignedUserIds: [deactivated.id] })).toBe("not_staff");
    expect((await create({ name: "x", permissions: ["admin.audit.view"] })).status).toBe(422);
    expect((await create({ name: name(), permissions: [] })).status).toBe(422);
  });

  it("create → grant takes effect → update (version) → in use → unassign → delete, every step audited", async () => {
    const ops = await staffWith2fa(["operations"], "t512-custom");
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();
    const exportPath = `/api/v1/admin/audit-logs/export?entityType=NoSuchType&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    expect((await get(auditExportRoute, exportPath, ops.jar)).status).toBe(403);

    const roleName = name();
    const res = await create({ name: `  ${roleName} `, description: "Fictional exporters", permissions: ["admin.audit.export", "admin.audit.view"], assignedUserIds: [ops.id] });
    expect(res.status).toBe(201);
    const role = customRoleSchema.parse(await json(res));
    expect(role).toMatchObject({ name: roleName, permissions: ["admin.audit.export", "admin.audit.view"], assignedUserIds: [ops.id], version: 1 });
    expect((await create({ name: roleName.toUpperCase(), permissions: ["admin.audit.view"] })).status).toBe(409);

    // The grant applies on the operations user's next request (principal.customPermissions).
    expect((await get(auditExportRoute, exportPath, ops.jar)).status).toBe(200);

    const stale = await patch(role.id, { version: 7, description: "x" });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details.reason).toBe("stale_version");
    expect((await json(await patch(role.id, { version: 1, permissions: ["admin.users.impersonate"] }))).error.details.issues[0].code).toBe("permission_not_assignable");
    expect((await json(await patch(role.id, { version: 1, permissions: ["admin.staff.manage"] }))).error.details.issues[0].code).toBe("permission_not_assignable");
    const upd = await patch(role.id, { version: 1, permissions: ["admin.audit.view"] });
    expect(upd.status).toBe(200);
    expect(customRoleSchema.parse(await json(upd))).toMatchObject({ permissions: ["admin.audit.view"], version: 2, updatedBy: { id: S("super_admin").id } });
    expect((await get(auditExportRoute, exportPath, ops.jar)).status).toBe(403);

    const inUse = await del(role.id);
    expect(inUse.status).toBe(409);
    expect((await json(inUse)).error.details.reason).toBe("role_in_use");
    expect((await patch(role.id, { version: 2, assignedUserIds: [] })).status).toBe(200);
    expect((await del(role.id)).status).toBe(204);
    expect((await del(role.id)).status).toBe(404);
    expect((await patch(role.id, { version: 3, name: name() })).status).toBe(404);
    expect((await patch("super_admin", { version: 1, name: name() })).status).toBe(404);

    const actions = (await db.auditLog.findMany({ where: { entityId: role.id }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(["custom_role.created", "custom_role.updated", "custom_role.updated", "custom_role.deleted"]);
    const created = await db.auditLog.findFirstOrThrow({ where: { entityId: role.id, action: "custom_role.created" } });
    expect(created.after).toMatchObject({ permissions: ["admin.audit.export", "admin.audit.view"], assignedUserIds: [ops.id] });
  });

  it("a custom-role row for a non-staff user grants nothing (staff-only resolution, 2FA and idle rules unchanged)", async () => {
    const buyer = await createBuyer("t512-role-sneak");
    const role = await db.customRole.create({
      data: { name: `Sneaky ${randomUUID().slice(0, 6)}`, permissions: { create: [{ permissionKey: "admin.dashboard.view" }] } },
    });
    await db.customRoleAssignment.create({ data: { userId: buyer.id, customRoleId: role.id } });
    expect((await get(dashboardRoute, "/api/v1/admin/dashboard", buyer.jar)).status).toBe(403);
    await db.customRoleAssignment.deleteMany({ where: { customRoleId: role.id } });
    await db.customRole.delete({ where: { id: role.id } });
  });
});

// ---- Cross-cutting: impersonation (D13), 2FA, idle timeout -------------------------------------------------------------
describe("impersonation read-only, staff 2FA and the 30-minute idle timeout on package D", () => {
  it("every package D write during view-as is 403 impersonation_read_only and audit-logged; /admin reads are closed", async () => {
    const sa = await staffWith2fa(["super_admin"], "t512-imp");
    const target = await createBuyer("t512-imp-target");
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: sa.jar, body: { targetUserId: target.id, reason: "Fictional check of T5-12" } });
    expect(started.status).toBe(201);
    const impId = (await json(started)).id as string;
    try {
      const id = randomUUID();
      const writes: [string, Promise<Response>][] = [
        ["SET-02", call(sectionPut, "/api/v1/admin/settings/system", { method: "PUT", jar: sa.jar, params: { section: "system" }, body: { values: [{ key: "system.maintenance", value: { enabled: true } }] } })],
        ["ROLE-02", call(rolesPost, "/api/v1/admin/settings/roles", { jar: sa.jar, body: { name: "Fictional role", permissions: ["admin.audit.view"] } })],
        ["ROLE-03", call(rolePatch, `/api/v1/admin/settings/roles/${id}`, { method: "PATCH", jar: sa.jar, params: { roleId: id }, body: { version: 1 } })],
        ["ROLE-04", call(roleDelete, `/api/v1/admin/settings/roles/${id}`, { method: "DELETE", jar: sa.jar, params: { roleId: id } })],
        ["NTPL-02", call(templatePatch, `/api/v1/admin/settings/notification-templates/${id}`, { method: "PATCH", jar: sa.jar, params: { templateId: id }, body: { body: "x" } })],
      ];
      for (const [label, p] of writes) {
        const r = await p;
        expect(r.status, label).toBe(403);
        expect((await json(r)).error.details.reason, label).toBe("impersonation_read_only");
      }
      const refused = await db.auditLog.findMany({ where: { action: "impersonation.write_refused", entityId: impId } });
      expect(refused).toHaveLength(5);
      expect(refused.every((a) => a.actorId === sa.id)).toBe(true);
      expect(refused.map((a) => (a.metadata as { path: string }).path).sort()).toEqual(
        [
          "/api/v1/admin/settings/notification-templates/" + id,
          "/api/v1/admin/settings/roles",
          "/api/v1/admin/settings/roles/" + id,
          "/api/v1/admin/settings/roles/" + id,
          "/api/v1/admin/settings/system",
        ].sort(),
      );
      // The overlay is the buyer: the admin console reads are closed too.
      expect((await get(dashboardRoute, "/api/v1/admin/dashboard", sa.jar)).status).toBe(403);
      expect((await get(auditListRoute, "/api/v1/admin/audit-logs", sa.jar)).status).toBe(403);
    } finally {
      await call(endImp, "/api/v1/admin/impersonation", { method: "DELETE", jar: sa.jar });
    }
    expect((await get(dashboardRoute, "/api/v1/admin/dashboard", sa.jar)).status).toBe(200);
  });

  it("staff without 2FA in the session get 403 two_factor_required on every package D endpoint", async () => {
    const no2fa = await staffWithout2fa(["super_admin"], "t512-no2fa");
    const reads: [string, Parameters<typeof call>[0], Record<string, string>][] = [
      ["/api/v1/admin/dashboard", dashboardRoute, {}],
      ["/api/v1/admin/audit-logs", auditListRoute, {}],
      ["/api/v1/admin/settings/roles", rolesGet, {}],
      ["/api/v1/admin/settings/notification-templates", templatesGet, {}],
      ["/api/v1/admin/settings/system", sectionGet, { section: "system" }],
    ];
    for (const [path, h, params] of reads) {
      const r = await call(h, path, { jar: no2fa.jar, params });
      expect(r.status, path).toBe(403);
      expect((await json(r)).error.details.reason, path).toBe("two_factor_required");
    }
  });

  it("a staff session idle for more than 30 minutes is 401 session_idle_timeout", async () => {
    const sa = await staffWith2fa(["super_admin"], "t512-idle");
    expect((await get(dashboardRoute, "/api/v1/admin/dashboard", sa.jar)).status).toBe(200);
    advanceClock(31 * 60 * 1000);
    const r = await get(dashboardRoute, "/api/v1/admin/dashboard", sa.jar);
    expect(r.status).toBe(401);
    expect((await json(r)).error.details.reason).toBe("session_idle_timeout");
  });
});
