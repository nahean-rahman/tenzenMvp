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
    // Contract AUD-01/02 own-area lists (T5-13): FlagRule / FlagHit for Verification, ModerationAppeal for Moderator.
    for (const t of ["VerificationCase", "Document", "SupplierCompany", "FlagRule", "FlagHit"])
      expect(can(v, "admin.audit.view", { auditEntityType: t }), t).toBe(true);
    expect(can(v, "admin.audit.view", { auditEntityType: "ModerationAppeal" })).toBe(false);
    for (const t of ["Product", "ProductRevision", "ModerationAppeal", "Category", "CategoryAttribute"])
      expect(can(m, "admin.audit.view", { auditEntityType: t }), t).toBe(true);
    expect(can(m, "admin.audit.view", { auditEntityType: "FlagHit" })).toBe(false);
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

// ---- M3 trade keys (scope §6, docs/reviews/M3/scope.md; ROLES_AND_PERMISSIONS "M3 endpoint keys") ---------------
describe("M3 trade keys: holders per scope §6", () => {
  const holders: Record<string, RoleCode[]> = {
    "buyer.inquiries.view": ["buyer.owner", "buyer.manager", "buyer.viewer"],
    "buyer.inquiries.write": ["buyer.owner", "buyer.manager"],
    "buyer.rfqs.view": ["buyer.owner", "buyer.manager", "buyer.viewer"],
    "buyer.rfqs.write": ["buyer.owner", "buyer.manager"],
    "buyer.quotations.view": ["buyer.owner", "buyer.manager", "buyer.viewer"],
    "buyer.quotations.respond": ["buyer.owner", "buyer.manager"],
    "buyer.quotations.accept": ["buyer.owner", "buyer.manager"],
    "supplier.inquiries.view": [
      "supplier.owner",
      "supplier.manager",
      "supplier.sales",
      "supplier.logistics",
      "supplier.viewer",
    ],
    "supplier.inquiries.write": ["supplier.owner", "supplier.manager", "supplier.sales"],
    "supplier.rfqs.view": [
      "supplier.owner",
      "supplier.manager",
      "supplier.sales",
      "supplier.logistics",
      "supplier.viewer",
    ],
    "supplier.rfqs.write": ["supplier.owner", "supplier.manager", "supplier.sales"],
    "supplier.quotations.view": [
      "supplier.owner",
      "supplier.manager",
      "supplier.sales",
      "supplier.finance",
      "supplier.viewer",
    ],
    "supplier.quotations.write": ["supplier.owner", "supplier.manager", "supplier.sales"],
    "admin.trade.view": [
      "staff.super_admin",
      "staff.verification",
      "staff.moderator",
      "staff.operations",
      "staff.disputes",
      "staff.support",
    ],
    "admin.trade.flag": ["staff.super_admin", "staff.moderator", "staff.operations"],
    // CTO D6 (1 Dec 2026): moderator removed from ATRD-10.
    "admin.trade.manage": ["staff.super_admin", "staff.operations"],
  };

  it.each(Object.entries(holders))("%s is held by exactly its scope §6 roles", (key, roles) => {
    for (const role of ROLE_CODES)
      expect(can(principalFor(role), key as PermissionKey), `${role} ${key}`).toBe(roles.includes(role));
  });

  it("each key has the documented ownership rule", () => {
    const ownership = Object.fromEntries(PERMISSION_DEFS.map((d) => [d.key, d.ownership]));
    for (const key of Object.keys(holders)) {
      const expected = key.startsWith("buyer.")
        ? "buyer"
        : key.startsWith("supplier.rfqs.")
          ? "rfq_visible"
          : key.startsWith("supplier.")
            ? "supplier"
            : "staff";
      expect(ownership[key], key).toBe(expected);
    }
  });
});

describe("M3 trade keys: ownership (OWN_BUYER, OWN_SUPPLIER, RFQ_VISIBLE)", () => {
  const buyerA = principal({ memberships: [{ companyKind: "buyer", companyId: "buy-A", role: "manager" }] });
  const viewerA = principal({ memberships: [{ companyKind: "buyer", companyId: "buy-A", role: "viewer" }] });
  const supA = principal({ memberships: [{ companyKind: "supplier", companyId: "sup-A", role: "sales" }] });
  const future = "2026-12-20T00:00:00Z";
  const active = (level: "unverified" | "verified" | "verified_exporter" | "audited") => ({
    id: "sup-A",
    status: "active" as const,
    verificationLevel: level,
  });

  it("buyer A reads and writes its own RFQs, inquiries and quotations, never buyer B's (404 IDOR)", () => {
    for (const key of [
      "buyer.inquiries.view",
      "buyer.inquiries.write",
      "buyer.rfqs.view",
      "buyer.rfqs.write",
      "buyer.quotations.view",
      "buyer.quotations.respond",
      "buyer.quotations.accept",
    ] as const) {
      expect(can(buyerA, key, { buyerCompanyId: "buy-A" }), key).toBe(true);
      expect(can(buyerA, key, { buyerCompanyId: "buy-B" }), key).toBe(false);
    }
  });

  it("a buyer viewer reads but may not accept, respond or write (403)", () => {
    expect(can(viewerA, "buyer.quotations.view", { buyerCompanyId: "buy-A" })).toBe(true);
    expect(can(viewerA, "buyer.quotations.accept", { buyerCompanyId: "buy-A" })).toBe(false);
    expect(can(viewerA, "buyer.quotations.respond", { buyerCompanyId: "buy-A" })).toBe(false);
    expect(can(viewerA, "buyer.rfqs.write", { buyerCompanyId: "buy-A" })).toBe(false);
  });

  it("supplier keys follow OWN_SUPPLIER for inquiries and quotations", () => {
    for (const key of [
      "supplier.inquiries.view",
      "supplier.inquiries.write",
      "supplier.quotations.view",
      "supplier.quotations.write",
    ] as const) {
      expect(can(supA, key, { supplierCompanyId: "sup-A" }), key).toBe(true);
      expect(can(supA, key, { supplierCompanyId: "sup-B" }), key).toBe(false);
    }
  });

  it("supplier RFQ keys need RFQ_VISIBLE for the caller's own company", () => {
    const rfq = { status: "published", visibility: "all_verified" as const, deadline: future };
    expect(can(supA, "supplier.rfqs.view", { rfq, supplier: active("verified") })).toBe(true);
    expect(can(supA, "supplier.rfqs.write", { rfq, supplier: active("verified") })).toBe(true);
    // The supplier input must be the caller's company, and both inputs are required.
    expect(can(supA, "supplier.rfqs.view", { rfq, supplier: { ...active("verified"), id: "sup-B" } })).toBe(false);
    expect(can(supA, "supplier.rfqs.view", { rfq })).toBe(false);
    // A draft RFQ is never visible to suppliers.
    expect(can(supA, "supplier.rfqs.view", { rfq: { ...rfq, status: "draft" }, supplier: active("audited") })).toBe(
      false,
    );
    // A buyer never holds supplier RFQ keys.
    expect(can(buyerA, "supplier.rfqs.view", { rfq, supplier: active("verified") })).toBe(false);
  });

  it("impersonation is read-only on every M3 write key", () => {
    const viewAs = { ...buyerA, impersonation: { readOnly: true as const } };
    expect(can(viewAs, "buyer.rfqs.view", { buyerCompanyId: "buy-A" })).toBe(true);
    for (const key of ["buyer.rfqs.write", "buyer.quotations.accept", "buyer.inquiries.write"] as const)
      expect(can(viewAs, key, { buyerCompanyId: "buy-A" }), key).toBe(false);
  });
});

describe("RFQ_VISIBLE / RFQ_QUOTABLE: exporters-only, invites and BR-VER-13", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  const future = "2026-12-20T00:00:00Z";
  const sup = (
    verificationLevel: "unverified" | "verified" | "verified_exporter" | "audited",
    status: "pending" | "active" | "suspended" = "active",
  ) => ({ id: "s1", status, verificationLevel });

  it("all_verified: an Unverified active supplier sees the RFQ read-only but may not quote (BR-VER-13)", () => {
    const rfq = { status: "published", visibility: "all_verified" as const, deadline: future };
    expect(isRfqVisible(rfq, sup("unverified"))).toBe(true);
    expect(isRfqQuotable(rfq, sup("unverified"), now)).toBe(false);
    expect(isRfqQuotable(rfq, sup("verified"), now)).toBe(true);
    // A non-active company does not see all_verified RFQs.
    expect(isRfqVisible(rfq, sup("verified", "suspended"))).toBe(false);
    expect(isRfqVisible(rfq, sup("verified", "pending"))).toBe(false);
  });

  it("B-81 (approved D-31): a pending company that finished registration sees all_verified read-only", () => {
    const rfq = { status: "published", visibility: "all_verified" as const, deadline: future };
    const pending = (onboarded: boolean) => ({ ...sup("unverified", "pending"), onboarded });
    expect(isRfqVisible(rfq, pending(true))).toBe(true);
    expect(isRfqQuotable(rfq, pending(true), now)).toBe(false);
    expect(isRfqVisible(rfq, pending(false))).toBe(false);
    expect(isRfqVisible({ ...rfq, visibility: "exporters_only" as const }, pending(true))).toBe(false);
  });

  it("exporters_only: a Verified supplier neither sees nor quotes; Verified Exporter and Audited do", () => {
    const rfq = { status: "quotes_received", visibility: "exporters_only" as const, deadline: future };
    expect(isRfqVisible(rfq, sup("verified"))).toBe(false);
    expect(isRfqQuotable(rfq, sup("verified"), now)).toBe(false);
    for (const level of ["verified_exporter", "audited"] as const) {
      expect(isRfqVisible(rfq, sup(level)), level).toBe(true);
      expect(isRfqQuotable(rfq, sup(level), now), level).toBe(true);
    }
  });

  it("invited: only invited suppliers see it, and quoting still needs ≥ Verified", () => {
    const rfq = { status: "shortlisted", visibility: "invited" as const, invitedSupplierIds: ["s1"], deadline: future };
    expect(isRfqVisible(rfq, sup("verified"))).toBe(true);
    expect(isRfqQuotable(rfq, sup("verified"), now)).toBe(true);
    expect(isRfqQuotable(rfq, sup("unverified"), now)).toBe(false);
    expect(isRfqVisible({ ...rfq, invitedSupplierIds: [] }, sup("audited"))).toBe(false);
  });

  it("closed RFQs stay visible only to suppliers that quoted, and are never quotable", () => {
    for (const status of ["awarded", "closed", "expired", "cancelled", "removed"]) {
      const rfq = { status, visibility: "all_verified" as const, deadline: future };
      expect(isRfqVisible(rfq, sup("verified")), status).toBe(false);
      expect(isRfqVisible({ ...rfq, quotedSupplierIds: ["s1"] }, sup("verified")), status).toBe(true);
      expect(isRfqQuotable({ ...rfq, quotedSupplierIds: ["s1"] }, sup("verified"), now), status).toBe(false);
    }
  });

  it("the deadline is exclusive and a missing deadline is not quotable", () => {
    const rfq = { status: "published", visibility: "all_verified" as const };
    expect(isRfqQuotable({ ...rfq, deadline: now.toISOString() }, sup("verified"), now)).toBe(false);
    expect(isRfqQuotable({ ...rfq, deadline: null }, sup("verified"), now)).toBe(false);
  });
});
