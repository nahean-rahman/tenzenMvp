import { describe, expect, it } from "vitest";
import type { Principal, StaffRole } from "@tenzen/shared";
import { describeLeft, errorRef } from "./format";
import { SIDEBARS, navFor } from "./nav-config";
import { searchShortcut } from "./shortcuts";

const staff = (role: StaffRole): Principal => ({
  userId: "u1",
  staffRoles: [role],
  memberships: [],
  twoFactorVerified: true,
});
const labels = (role: StaffRole, kind: "admin" | "support" = "admin") =>
  navFor(SIDEBARS[kind], staff(role)).flatMap((g) => g.items.map((i) => i.label));
const groups = (role: StaffRole) => navFor(SIDEBARS.admin, staff(role)).map((g) => g.label);

describe("staff console nav follows spec 12 (UX WF-110/115)", () => {
  it("super admin sees every admin group and item", () => {
    expect(groups("super_admin")).toEqual([
      "Overview",
      "Trust",
      "Marketplace",
      "Trade",
      "Operations",
      "Finance",
      "System",
    ]);
    expect(labels("super_admin")).toHaveLength(
      SIDEBARS.admin.reduce((n, g) => n + g.items.length, 0),
    );
  });
  it("finance sees Finance but not Verification, Moderation or Categories", () => {
    const l = labels("finance");
    expect(l).toContain("Finance");
    expect(l).not.toContain("Verification");
    expect(l).not.toContain("Moderation");
    expect(l).not.toContain("Categories");
    expect(l).toContain("Settings"); // marketplace fees (spec 12 Settings row)
  });
  it("verification staff do not see Finance, Shipments or Disputes", () => {
    const l = labels("verification");
    expect(l).toContain("Verification");
    expect(l).not.toContain("Finance");
    expect(l).not.toContain("Shipments");
    expect(l).not.toContain("Disputes");
    expect(groups("verification")).not.toContain("Finance");
  });
  it("support has no admin dashboard and no admin settings; disputes has no settings", () => {
    expect(labels("support")).not.toContain("Dashboard");
    expect(groups("support")).not.toContain("Overview");
    expect(labels("support")).not.toContain("Settings");
    expect(labels("disputes")).not.toContain("Settings");
  });
  it("support console: the dashboard only for roles with support.dashboard.view", () => {
    // T5-19 (D1, D8): New ticket, SLA & escalations and Disputes (→ /admin/disputes) join the support sidebar
    // (named "Disputes" like the admin sidebar and the WF-072/073 breadcrumbs since UX-M6-5).
    expect(labels("support", "support")).toEqual([
      "Dashboard",
      "Tickets",
      "New ticket",
      "SLA & escalations",
      "Customer lookup",
      "Disputes",
      "Knowledge base",
    ]);
    expect(labels("finance", "support")).toEqual(["Tickets", "Disputes", "Knowledge base"]);
  });
  it("staff without a verified second factor see nothing gated", () => {
    expect(navFor(SIDEBARS.admin, { ...staff("super_admin"), twoFactorVerified: false })).toEqual(
      [],
    );
  });
  it("leaves portal items without requirements untouched", () => {
    // T5-19: buyer Invoices (WF-028) is the one buyer item with a key (`buyer.finance.view`); every other buyer item has
    // none and always shows. A buyer owner holds the key, so the sidebar is unchanged for them.
    const none: Principal = {
      userId: "u",
      staffRoles: [],
      memberships: [],
      twoFactorVerified: false,
    };
    const owner: Principal = {
      ...none,
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "owner" }],
    };
    expect(navFor(SIDEBARS.buyer, owner)).toEqual(SIDEBARS.buyer);
    const hrefs = (gs: ReturnType<typeof navFor>) => gs.flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs(navFor(SIDEBARS.buyer, none))).toEqual(
      hrefs(SIDEBARS.buyer).filter((h) => h !== "/buyer/invoices"),
    );
  });
});

describe("error reference (WF-123)", () => {
  it("formats ERR- plus six characters of the digest", () => {
    expect(errorRef("2093445127")).toBe("ERR-209344");
    expect(errorRef("ab-cd_ef12")).toBe("ERR-ABCDEF");
    expect(errorRef("")).toBeNull();
    expect(errorRef(undefined)).toBeNull();
  });
});

describe("idle warning wording (A11Y-09)", () => {
  it("is a static, rounded phrase", () => {
    expect(describeLeft(120)).toBe("about 2 minutes");
    expect(describeLeft(75)).toBe("about 1 minute");
    expect(describeLeft(42.2)).toBe("43 seconds");
    expect(describeLeft(1)).toBe("1 second");
  });
});

describe("search shortcuts (A11Y-05, WCAG 2.1.4)", () => {
  const key = (
    k: string,
    mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {},
  ) => ({
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
    ...mods,
  });
  it("Ctrl+K and Cmd+K always open search", () => {
    expect(searchShortcut(key("k", { ctrlKey: true }), false)).toBe("modifier");
    expect(searchShortcut(key("K", { metaKey: true }), true)).toBe("modifier");
    expect(searchShortcut(key("k", { ctrlKey: true, shiftKey: true }), true)).toBeNull();
  });
  it('"/" works only while the preference is on', () => {
    expect(searchShortcut(key("/"), true)).toBe("slash");
    expect(searchShortcut(key("/"), false)).toBeNull();
    expect(searchShortcut(key("/", { ctrlKey: true }), true)).toBeNull();
    expect(searchShortcut(key("k"), true)).toBeNull();
  });
});
