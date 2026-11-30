import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PERMISSION_DEFS,
  PERMISSION_KEYS,
  ROLE_PERMISSION_KEYS,
  can,
  effectiveKeys,
  isRfqQuotable,
  isRfqVisible,
  type PermissionKey,
  type Principal,
  type RoleCode,
} from "./permissions";

// The doc is the source of truth; these tests re-parse it so the encoded data can never drift.
const DOC = readFileSync(
  new URL("../../../docs/ROLES_AND_PERMISSIONS.md", import.meta.url),
  "utf8",
);

const ROLE_CODES = Object.keys(ROLE_PERMISSION_KEYS) as RoleCode[];
// Matrix column order in the doc.
const MATRIX_COLUMNS: RoleCode[] = [
  "staff.super_admin",
  "staff.verification",
  "staff.moderator",
  "staff.operations",
  "staff.finance",
  "staff.disputes",
  "staff.support",
  "supplier.owner",
  "supplier.manager",
  "supplier.sales",
  "supplier.logistics",
  "supplier.finance",
  "supplier.viewer",
  "buyer.owner",
  "buyer.manager",
  "buyer.viewer",
];

function section(title: string): string {
  const start = DOC.indexOf(`## ${title}`);
  if (start < 0) throw new Error(`missing section ${title}`);
  const next = DOC.indexOf("\n## ", start + 3);
  return DOC.slice(start, next < 0 ? undefined : next);
}

function tableRows(text: string): string[][] {
  return text
    .split("\n")
    .filter((l) => l.startsWith("| `"))
    .map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    );
}

const keyTable = tableRows(section("Permission keys"));
const matrix = tableRows(section("Role × permission matrix"));
const perRole = new Map<string, string[]>(
  section("Keys per role (for `packages/shared` seeding)")
    .split("\n")
    .filter((l) => l.startsWith("- `"))
    .map((l) => {
      const role = /^- `([^`]+)`/.exec(l)![1]!;
      const keys = [...l.slice(l.indexOf(":") + 1).matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
      return [role, keys];
    }),
);

const principal = (over: Partial<Principal>): Principal => ({
  userId: "u-1",
  staffRoles: [],
  memberships: [],
  twoFactorVerified: false,
  ...over,
});

const principalFor = (role: RoleCode): Principal => {
  const [kind, name] = role.split(".") as [string, string];
  if (kind === "staff")
    return principal({ staffRoles: [name as never], twoFactorVerified: true });
  return principal({
    memberships: [{ companyKind: kind as "buyer" | "supplier", companyId: "c-1", role: name as never }],
  });
};

describe("permission data matches docs/ROLES_AND_PERMISSIONS.md", () => {
  it("encodes exactly the 105 documented keys, in doc order", () => {
    expect(PERMISSION_KEYS).toHaveLength(105);
    expect(keyTable.map((r) => r[0]!.replace(/`/g, ""))).toEqual([...PERMISSION_KEYS]);
    expect(new Set(PERMISSION_KEYS).size).toBe(105);
  });

  it("grants each role exactly its 'Keys per role' list", () => {
    expect([...perRole.keys()].sort()).toEqual([...ROLE_CODES].sort());
    for (const role of ROLE_CODES) {
      expect([...ROLE_PERMISSION_KEYS[role]], role).toEqual(perRole.get(role));
    }
  });

  it("agrees with every Y / Y* / — cell of the role × permission matrix", () => {
    expect(matrix).toHaveLength(105);
    for (const row of matrix) {
      const key = row[0]!.replace(/`/g, "");
      const cells = row.slice(2, 2 + MATRIX_COLUMNS.length);
      MATRIX_COLUMNS.forEach((role, i) => {
        const granted = (ROLE_PERMISSION_KEYS[role] as readonly string[]).includes(key);
        expect(granted, `${key} × ${role}`).toBe(cells[i]!.startsWith("Y"));
      });
    }
  });

  it("agrees with the 'Roles granted' column of the key table", () => {
    for (const row of keyTable) {
      const key = row[0]!.replace(/`/g, "");
      const rolesCell = row[2]!;
      const expected = new Set<string>(
        /guest \+ all|any signed-in user/.test(rolesCell)
          ? ROLE_CODES
          : [...rolesCell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
      );
      const actual = new Set(
        ROLE_CODES.filter((r) => (ROLE_PERMISSION_KEYS[r] as readonly string[]).includes(key)),
      );
      expect([...actual].sort(), key).toEqual([...expected].sort());
      const scoped = [...rolesCell.matchAll(/`staff\.([a-z_]+)`\*/g)].map((m) => m[1]!);
      const def = PERMISSION_DEFS.find((d) => d.key === key)!;
      expect([...def.scopedRoles].sort(), `${key} scoped roles`).toEqual(scoped.sort());
    }
  });
});

describe("can(): role check", () => {
  // Table-driven over the full matrix: every role principal holds exactly its keys (resource-free check).
  it.each(ROLE_CODES)("%s holds exactly its documented keys", (role) => {
    const p = principalFor(role);
    const held = effectiveKeys(p);
    for (const key of PERMISSION_KEYS) {
      const documented = (ROLE_PERMISSION_KEYS[role] as readonly string[]).includes(key);
      const baseKey = [
        "public.catalog.view",
        "account.profile.manage",
        "account.security.manage",
        "account.notifications.manage",
        "account.workspace.switch",
      ].includes(key);
      expect(held.has(key), `${role} ${key}`).toBe(documented || baseKey);
    }
  });

  it("a guest only browses the public catalog", () => {
    expect([...effectiveKeys(null)]).toEqual(["public.catalog.view"]);
  });

  it("a signed-in user without memberships holds only the account keys", () => {
    expect([...effectiveKeys(principal({}))].sort()).toEqual(
      [
        "account.notifications.manage",
        "account.profile.manage",
        "account.security.manage",
        "account.workspace.switch",
        "public.catalog.view",
      ].sort(),
    );
  });

  it("staff keys require 2FA verified in this session (STAFF_GLOBAL)", () => {
    const p = principal({ staffRoles: ["super_admin"], twoFactorVerified: false });
    expect(can(p, "console.admin.access")).toBe(false);
    expect(can({ ...p, twoFactorVerified: true }, "console.admin.access")).toBe(true);
    // Account keys stay available so the user can finish enrolment.
    expect(can(p, "account.security.manage")).toBe(true);
  });

  it("buyers never hold staff keys and staff never hold company keys", () => {
    expect(can(principalFor("buyer.owner"), "console.admin.access")).toBe(false);
    expect(can(principalFor("staff.super_admin"), "buyer.orders.view")).toBe(false);
    expect(can(principalFor("staff.super_admin"), "supplier.products.view")).toBe(false);
  });
});

describe("can(): ownership", () => {
  const buyer = principal({
    memberships: [{ companyKind: "buyer", companyId: "buy-A", role: "owner" }],
  });
  const supplier = principal({
    memberships: [{ companyKind: "supplier", companyId: "sup-A", role: "sales" }],
  });

  const cases: [string, Principal, PermissionKey, object, boolean][] = [
    ["own buyer company", buyer, "buyer.orders.view", { buyerCompanyId: "buy-A" }, true],
    ["other buyer company (IDOR)", buyer, "buyer.orders.view", { buyerCompanyId: "buy-B" }, false],
    ["own supplier company", supplier, "supplier.orders.update", { supplierCompanyId: "sup-A" }, true],
    ["other supplier company", supplier, "supplier.orders.update", { supplierCompanyId: "sup-B" }, false],
    ["sales may not decide orders", supplier, "supplier.orders.decide", { supplierCompanyId: "sup-A" }, false],
    ["own notification", buyer, "account.notifications.manage", { userId: "u-1" }, true],
    ["someone else's notification", buyer, "account.notifications.manage", { userId: "u-2" }, false],
    ["buyer key against a supplier resource", buyer, "buyer.orders.view", { supplierCompanyId: "buy-A" }, false],
  ];
  it.each(cases)("%s", (_label, p, key, resource, expected) => {
    expect(can(p, key, resource)).toBe(expected);
  });

  it("scoped staff keys apply only inside their area", () => {
    const v = principal({ staffRoles: ["verification"], twoFactorVerified: true });
    expect(can(v, "support.tickets.view", { ticketCategory: "Verification" })).toBe(true);
    expect(can(v, "support.tickets.view", { ticketCategory: "Payment" })).toBe(false);
    const m = principal({ staffRoles: ["moderator"], twoFactorVerified: true });
    expect(can(m, "support.tickets.work", { ticketCategory: "Product listing" })).toBe(true);
    expect(can(m, "admin.audit.view", { auditEntityType: "Product" })).toBe(true);
    expect(can(m, "admin.audit.view", { auditEntityType: "Settlement" })).toBe(false);
    const ops = principal({ staffRoles: ["operations"], twoFactorVerified: true });
    expect(can(ops, "admin.audit.view", { auditEntityType: "Settlement" })).toBe(true);
  });
});

describe("RFQ visibility rules", () => {
  const supplier = { id: "s1", status: "active" as const, verificationLevel: "verified" as const };
  const now = new Date("2026-11-29T00:00:00Z");
  const future = "2026-12-20T00:00:00Z";
  it.each([
    [{ status: "published", visibility: "all_verified" }, true],
    [{ status: "draft", visibility: "all_verified" }, false],
    [{ status: "awarded", visibility: "all_verified", quotedSupplierIds: ["s1"] }, true],
    [{ status: "published", visibility: "exporters_only" }, false],
    [{ status: "published", visibility: "invited", invitedSupplierIds: ["s1"] }, true],
    [{ status: "published", visibility: "invited", invitedSupplierIds: ["s2"] }, false],
  ] as const)("%o → %s", (rfq, expected) => {
    expect(isRfqVisible({ ...rfq, deadline: future }, supplier)).toBe(expected);
  });

  it("quotable needs an open RFQ before its deadline and a verified, active supplier", () => {
    const rfq = { status: "published", visibility: "all_verified" as const, deadline: future };
    expect(isRfqQuotable(rfq, supplier, now)).toBe(true);
    expect(isRfqQuotable({ ...rfq, deadline: "2026-11-01T00:00:00Z" }, supplier, now)).toBe(false);
    expect(isRfqQuotable(rfq, { ...supplier, verificationLevel: "unverified" }, now)).toBe(false);
    expect(isRfqQuotable(rfq, { ...supplier, status: "suspended" }, now)).toBe(false);
  });
});
