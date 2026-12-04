// T5-12 unit tests: ADASH-01 range and month buckets, AUD-01/02 own-area scope, filters and masked paths, ROLE-02/03
// key checks, SET-02 editability by flag. No database.
import type { Principal, StaffRole } from "@tenzen/shared";
import { describe, expect, it } from "vitest";
import type { ApiError } from "../http/errors";
import { dashboardRange, monthsOf } from "./admin-dashboard";
import { auditScope, auditWhere, maskBlob } from "./audit-search";
import { checkPermissionKeys } from "./custom-roles";
import { SETTING_DEFS, isEditable } from "./platform-settings";

const principal = (roles: StaffRole[], custom: string[] = []): { principal: Principal; staffRoles: StaffRole[] } => ({
  staffRoles: roles,
  principal: {
    userId: "00000000-0000-4000-8000-000000000001",
    staffRoles: roles,
    memberships: [],
    twoFactorVerified: true,
    impersonation: null,
    customPermissions: custom as Principal["customPermissions"],
  },
});

const issuesOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ApiError).details?.issues?.map((i) => i.code) ?? [];
  }
  throw new Error("expected a validation error");
};

describe("ADASH-01 range (B-100 flows) and month buckets", () => {
  const at = new Date("2026-12-04T10:00:00.000Z");
  it("presets end now; default 30 days", () => {
    expect(dashboardRange({}, at)).toEqual({ from: new Date("2026-11-04T10:00:00.000Z"), to: at });
    expect(dashboardRange({ range: "90d" }, at).from).toEqual(new Date("2026-09-05T10:00:00.000Z"));
  });
  it("custom covers whole UTC dates, at most 366 days, from ≤ to", () => {
    expect(dashboardRange({ range: "custom", from: "2026-01-01", to: "2026-12-31" }, at)).toEqual({
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-12-31T23:59:59.999Z"),
    });
    expect(dashboardRange({ from: "2024-01-01", to: "2024-12-31" }, at).to).toEqual(new Date("2024-12-31T23:59:59.999Z")); // leap year: 366 days
    expect(issuesOf(() => dashboardRange({ range: "custom", from: "2024-01-01", to: "2025-01-01" }, at))).toEqual(["range_too_long"]);
    expect(issuesOf(() => dashboardRange({ range: "custom" }, at))).toEqual(["required", "required"]);
    expect(issuesOf(() => dashboardRange({ range: "custom", from: "2026-02-01", to: "2026-01-31" }, at))).toEqual(["invalid_range"]);
    expect(issuesOf(() => dashboardRange({ range: "7d", to: "2026-01-31" }, at))).toEqual(["custom_required"]);
  });
  it("months across a year boundary", () => {
    expect(monthsOf(new Date("2025-11-15T00:00:00Z"), new Date("2026-02-01T00:00:00Z"))).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsOf(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-04T00:00:00Z"))).toEqual(["2026-12"]);
  });
});

describe("AUD-01/02 own-area scope and filters", () => {
  it("full scope for unscoped roles and custom grants; areas for Verification and Moderator", () => {
    for (const r of ["super_admin", "operations", "finance", "disputes"] as const) expect(auditScope(principal([r]))).toEqual({ full: true });
    expect(auditScope(principal(["verification"]))).toEqual({
      full: false,
      entityTypes: ["Document", "FlagHit", "FlagRule", "SupplierCompany", "VerificationCase"],
    });
    expect(auditScope(principal(["moderator"]))).toEqual({
      full: false,
      entityTypes: ["Category", "CategoryAttribute", "ModerationAppeal", "Product", "ProductRevision"],
    });
    expect(auditScope(principal(["verification", "moderator"])).full).toBe(false);
    expect(auditScope(principal(["moderator"], ["admin.audit.view"]))).toEqual({ full: true });
    expect(auditScope(principal(["support"]))).toEqual({ full: false, entityTypes: [] });
  });
  it("action prefix vs exact, entity id as UUID or public id", () => {
    const w = (f: Parameters<typeof auditWhere>[1]) => auditWhere({ full: true }, f).AND;
    expect(w({ action: "payment." })).toEqual([{ action: { startsWith: "payment." } }]);
    expect(w({ action: "payment.cleared" })).toEqual([{ action: "payment.cleared" }]);
    expect(w({ entityId: "0193A1B2-0000-7000-8000-000000000001" })).toEqual([{ entityId: "0193a1b2-0000-7000-8000-000000000001" }]);
    // T5-28 (performance review M5 P2-6): upper-cased exact match, so audit_logs_entity_public_id_idx is used.
    expect(w({ entityId: "ORD-1234" })).toEqual([{ entityPublicId: { in: ["ORD-1234"] } }]);
    expect(w({ entityId: "ord-1234" })).toEqual([{ entityPublicId: { in: ["ord-1234", "ORD-1234"] } }]);
    // Lower-case pseudo-ids (support settings, finance report names) stay findable (M5 reviewer N1).
    expect(w({ entityId: "support.settings" })).toEqual([
      { entityPublicId: { in: ["support.settings", "SUPPORT.SETTINGS"] } },
    ]);
    expect(auditWhere({ full: false, entityTypes: ["Product"] }, {}).AND).toEqual([{ entityType: { in: ["Product"] } }]);
  });
  it("masked paths for callers without admin.finance.amounts.view; unchanged otherwise", () => {
    const blob = { status: "cleared", amountMinor: 100, items: [{ totalMinor: 5, name: "x" }], note: null };
    const ops = maskBlob(principal(["operations"]), "after", blob);
    expect(ops.value).toEqual({ status: "cleared", amountMinor: null, items: [{ totalMinor: null, name: "x" }], note: null });
    expect(ops.paths).toEqual(["after.amountMinor", "after.items.0.totalMinor"]);
    const fin = maskBlob(principal(["finance"]), "after", blob);
    expect(fin).toEqual({ value: blob, paths: [] });
    expect(maskBlob(principal(["operations"]), "before", null)).toEqual({ value: null, paths: [] });
  });
});

describe("ROLE-02/03 key checks (BR-ADM-04, CTO D12)", () => {
  it("staff keys pass sorted; impersonate, console, party and unknown keys are refused", () => {
    expect(checkPermissionKeys(["admin.audit.view", "admin.audit.export"])).toEqual(["admin.audit.export", "admin.audit.view"]);
    expect(issuesOf(() => checkPermissionKeys(["admin.users.impersonate"]))).toEqual(["permission_not_assignable"]);
    expect(issuesOf(() => checkPermissionKeys(["console.support.access", "supplier.finance.view"]))).toEqual([
      "permission_not_assignable",
      "permission_not_assignable",
    ]);
    expect(issuesOf(() => checkPermissionKeys(["admin.unknown"]))).toEqual(["unknown_permission"]);
    // T5-28 (security S3): access-granting keys are refused.
    expect(
      issuesOf(() => checkPermissionKeys(["admin.staff.manage", "admin.settings.roles", "admin.settings.security", "admin.users.reset_access"])),
    ).toEqual(["permission_not_assignable", "permission_not_assignable", "permission_not_assignable", "permission_not_assignable"]);
  });
});

describe("SET-02 editability", () => {
  const off = new Proxy({}, { get: () => false }) as Parameters<typeof isEditable>[1];
  const on = (flag: string) => new Proxy({}, { get: (_t, k) => k === flag }) as Parameters<typeof isEditable>[1];
  const def = (key: string) => SETTING_DEFS.find((d) => d.key === key)!;
  it("maintenance always; orders with FF_EDITABLE_ORDER_RULES; B-101 values with FF_EDITABLE_PLATFORM_SETTINGS; fixed values never", () => {
    expect(isEditable(def("system.maintenance"), off)).toBe(true);
    expect(isEditable(def("orders.auto_cancel_days"), off)).toBe(false);
    expect(isEditable(def("orders.auto_cancel_days"), on("FF_EDITABLE_ORDER_RULES"))).toBe(true);
    expect(isEditable(def("marketplace.supported_countries"), on("FF_EDITABLE_PLATFORM_SETTINGS"))).toBe(true);
    for (const k of ["security.staff_2fa_required", "security.staff_idle_timeout_minutes", "finance.second_approval_threshold_usd", "system.localization", "marketplace.currencies"]) {
      expect(isEditable(def(k), on("FF_EDITABLE_PLATFORM_SETTINGS")), k).toBe(false);
      expect(isEditable(def(k), on("FF_EDITABLE_ORDER_RULES")), k).toBe(false);
    }
  });
  it("every section of the contract has its keys", () => {
    const sections = new Set(SETTING_DEFS.map((d) => d.section));
    expect([...sections].sort()).toEqual(["fees", "marketplace", "orders", "security", "system"]);
  });
});
