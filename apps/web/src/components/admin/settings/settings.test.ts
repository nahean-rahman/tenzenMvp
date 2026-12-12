import { describe, expect, it } from "vitest";
import { keysForRole, type Principal } from "@tenzen/shared";
import { draftOf, valueOf } from "./drafts";
import { areaLabel, eventLabel, groupByArea } from "./labels";
import { SETTINGS_SECTIONS, visibleSections } from "./sections";

const base = { key: "", source: "BR-ADM-01", flag: null, updatedAt: null, updatedBy: null };

describe("settings drafts (SET-02)", () => {
  it("fixed values get no editor", () => {
    expect(draftOf({ ...base, key: "orders.auto_cancel_days", value: 5, editable: false })).toBeNull();
  });
  it("maintenance round trip", () => {
    const d = draftOf({ ...base, key: "system.maintenance", value: { enabled: false, message: null, until: null }, editable: true });
    expect(d).toEqual({ kind: "maintenance", enabled: false, message: "", until: "" });
    expect(valueOf({ kind: "maintenance", enabled: true, message: "  Back soon ", until: "" })).toEqual({
      ok: true,
      value: { enabled: true, message: "Back soon", until: null },
    });
  });
  it("days are whole numbers from 1 to 60", () => {
    expect(valueOf({ kind: "days", text: "7" })).toEqual({ ok: true, value: 7 });
    expect(valueOf({ kind: "days", text: "0" }).ok).toBe(false);
    expect(valueOf({ kind: "days", text: "2.5" }).ok).toBe(false);
  });
  it("the platform fee is a percentage from 0 to 100 with at most two decimals (BR-FIN-07, B-17)", () => {
    expect(draftOf({ ...base, key: "fees.platform_fee_percent", value: 0, editable: true, flag: "FF_PLATFORM_FEE" })).toEqual({ kind: "percent", text: "0" });
    expect(draftOf({ ...base, key: "fees.platform_fee_percent", value: 0, editable: false, flag: "FF_PLATFORM_FEE" })).toBeNull();
    expect(draftOf({ ...base, key: "orders.auto_cancel_days", value: 5, editable: true })).toEqual({ kind: "days", text: "5" });
    expect(valueOf({ kind: "percent", text: "0" })).toEqual({ ok: true, value: 0 });
    expect(valueOf({ kind: "percent", text: "2.5" })).toEqual({ ok: true, value: 2.5 });
    expect(valueOf({ kind: "percent", text: " 12.75 % " })).toEqual({ ok: true, value: 12.75 });
    expect(valueOf({ kind: "percent", text: "100" })).toEqual({ ok: true, value: 100 });
    for (const bad of ["100.01", "2.555", "-1", "", "abc", "1e2"]) expect(valueOf({ kind: "percent", text: bad }).ok, bad).toBe(false);
  });
  it("lists split on lines and commas; countries upper-cased and checked", () => {
    expect(valueOf({ kind: "list", text: "us, de\nbd", upper: true })).toEqual({ ok: true, value: ["US", "DE", "BD"] });
    expect(valueOf({ kind: "list", text: "USA", upper: true }).ok).toBe(false);
    expect(valueOf({ kind: "list", text: "10.0.0.0/8\n10.0.0.0/8", upper: false }).ok).toBe(false);
    expect(valueOf({ kind: "list", text: "", upper: false })).toEqual({ ok: true, value: [] });
  });
});

describe("settings sections (03 §E)", () => {
  const principal = (role: string): Principal =>
    ({ userId: "u", memberships: [], staffRoles: [role], twoFactorVerified: true, customPermissions: [] }) as unknown as Principal;
  it("Super Admin sees every section; Support none", () => {
    expect(keysForRole("staff.super_admin").size).toBeGreaterThan(0);
    expect(visibleSections(principal("super_admin")).map((s) => s.id)).toEqual(SETTINGS_SECTIONS.map((s) => s.id));
    expect(visibleSections(principal("support"))).toEqual([]);
  });
  it("Finance sees fees and currency, Operations sees orders", () => {
    const fin = visibleSections(principal("finance")).map((s) => s.id);
    expect(fin).toContain("marketplace");
    expect(fin).toContain("currency");
    expect(fin).not.toContain("roles");
    expect(visibleSections(principal("operations")).map((s) => s.id)).toContain("orders");
  });
});

describe("labels", () => {
  it("areas and events read as words", () => {
    expect(areaLabel("admin.finance")).toBe("Admin · Finance");
    expect(eventLabel("order.delivery_confirmed")).toBe("Order · Delivery confirmed");
    expect(groupByArea([{ key: "a.b.c", area: "a.b" }, { key: "a.b.d", area: "a.b" }, { key: "x.y.z", area: "x.y" }]).map(([a, k]) => [a, k.length])).toEqual([
      ["a.b", 2],
      ["x.y", 1],
    ]);
  });
});
