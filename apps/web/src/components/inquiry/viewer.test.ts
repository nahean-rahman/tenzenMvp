import { describe, expect, it } from "vitest";
import type { MembershipRole, StaffRole } from "@tenzen/shared";
import type { SessionContext } from "@/server/session";
import {
  INQUIRY_REASONS,
  ORDER_REASONS,
  SAVE_REASONS,
  inquiryViewerOf,
  orderViewerOf,
  saveViewerOf,
} from "./viewer";

type M = { kind: "buyer" | "supplier"; role: MembershipRole; publicId: string };

/** The fields of SessionContext that the viewer decision reads (principal, memberships, workspaces, staff). */
function ctx(
  opts: { memberships?: M[]; staff?: StaffRole[]; impersonation?: boolean } = {},
): SessionContext {
  const ms = opts.memberships ?? [];
  const staff = opts.staff ?? [];
  return {
    user: { id: "u1" },
    isStaff: staff.length > 0,
    staffRoles: staff,
    impersonation: opts.impersonation ? ({ id: "i1" } as SessionContext["impersonation"]) : null,
    memberships: ms.map((m, i) => ({
      id: `m${i}`,
      companyKind: m.kind,
      role: m.role,
      companyId: `c${i}`,
    })),
    workspaces: ms.map((m) => ({
      key: `${m.kind}:${m.publicId}`,
      kind: m.kind,
      label: m.publicId,
      roleLabel: m.role,
      homePath: `/${m.kind}`,
      companyId: m.publicId,
    })),
    principal: {
      userId: "u1",
      staffRoles: staff,
      memberships: ms.map((m, i) => ({ companyKind: m.kind, companyId: `c${i}`, role: m.role })),
      twoFactorVerified: true,
      ...(opts.impersonation ? { impersonation: { readOnly: true as const } } : {}),
    },
  } as unknown as SessionContext;
}

describe("inquiryViewerOf (INQ-01 buyer.inquiries.write)", () => {
  it("guest → auth prompt", () => {
    expect(inquiryViewerOf(null)).toEqual({ kind: "guest" });
  });
  it("buyer owner and manager may send; the buyer workspace is used for uploads", () => {
    for (const role of ["owner", "manager"] as const) {
      expect(
        inquiryViewerOf(ctx({ memberships: [{ kind: "buyer", role, publicId: "BUY-2001" }] })),
      ).toEqual({
        kind: "allowed",
        workspaceKey: "buyer:BUY-2001",
        ownSupplierIds: [],
      });
    }
  });
  it("buyer viewer is denied with the role reason", () => {
    expect(
      inquiryViewerOf(
        ctx({ memberships: [{ kind: "buyer", role: "viewer", publicId: "BUY-2001" }] }),
      ),
    ).toEqual({
      kind: "denied",
      reason: INQUIRY_REASONS.viewer,
    });
  });
  it("supplier-only and staff are denied", () => {
    expect(
      inquiryViewerOf(
        ctx({ memberships: [{ kind: "supplier", role: "owner", publicId: "SUP-1001" }] }),
      ),
    ).toEqual({
      kind: "denied",
      reason: INQUIRY_REASONS.noBuyer,
    });
    expect(inquiryViewerOf(ctx({ staff: ["support"] }))).toEqual({
      kind: "denied",
      reason: INQUIRY_REASONS.staff,
    });
  });
  it("a buyer who also belongs to a supplier gets its SUP- id (own company is refused, D11d)", () => {
    const v = inquiryViewerOf(
      ctx({
        memberships: [
          { kind: "buyer", role: "owner", publicId: "BUY-2009" },
          { kind: "supplier", role: "owner", publicId: "SUP-1003" },
        ],
      }),
    );
    expect(v).toEqual({
      kind: "allowed",
      workspaceKey: "buyer:BUY-2009",
      ownSupplierIds: ["SUP-1003"],
    });
  });
  it("read-only view-as is denied even for a buyer owner", () => {
    expect(
      inquiryViewerOf(
        ctx({
          impersonation: true,
          memberships: [{ kind: "buyer", role: "owner", publicId: "BUY-2001" }],
        }),
      ),
    ).toEqual({ kind: "denied", reason: INQUIRY_REASONS.impersonation });
  });
});

describe("saveViewerOf (SAVE / RECV account.saved.manage)", () => {
  it("guest, buyer roles, supplier-only and staff", () => {
    expect(saveViewerOf(null)).toEqual({ kind: "guest" });
    for (const role of ["owner", "manager", "viewer"] as const) {
      expect(
        saveViewerOf(ctx({ memberships: [{ kind: "buyer", role, publicId: "BUY-2001" }] })).kind,
      ).toBe("allowed");
    }
    expect(
      saveViewerOf(
        ctx({ memberships: [{ kind: "supplier", role: "owner", publicId: "SUP-1001" }] }),
      ),
    ).toEqual({
      kind: "denied",
      reason: SAVE_REASONS.noBuyer,
    });
    expect(saveViewerOf(ctx({ staff: ["super_admin"] }))).toEqual({
      kind: "denied",
      reason: SAVE_REASONS.staff,
    });
  });
});

describe("orderViewerOf (ORD-01 Request order, buyer.orders.place; CTO D6)", () => {
  it("guest, Owner and Manager allowed, Viewer, supplier-only, staff and view-as denied with a reason", () => {
    expect(orderViewerOf(null)).toEqual({ kind: "guest" });
    for (const role of ["owner", "manager"] as const) {
      expect(
        orderViewerOf(ctx({ memberships: [{ kind: "buyer", role, publicId: "BUY-2001" }] })),
      ).toEqual({ kind: "allowed", workspaceKey: "buyer:BUY-2001", ownSupplierIds: [] });
    }
    expect(
      orderViewerOf(
        ctx({ memberships: [{ kind: "buyer", role: "viewer", publicId: "BUY-2001" }] }),
      ),
    ).toEqual({ kind: "denied", reason: ORDER_REASONS.viewer });
    expect(
      orderViewerOf(
        ctx({ memberships: [{ kind: "supplier", role: "owner", publicId: "SUP-1001" }] }),
      ),
    ).toEqual({ kind: "denied", reason: ORDER_REASONS.noBuyer });
    expect(orderViewerOf(ctx({ staff: ["operations"] }))).toEqual({
      kind: "denied",
      reason: ORDER_REASONS.staff,
    });
    expect(
      orderViewerOf(
        ctx({
          memberships: [{ kind: "buyer", role: "owner", publicId: "BUY-2001" }],
          impersonation: true,
        }),
      ),
    ).toEqual({ kind: "denied", reason: ORDER_REASONS.impersonation });
  });

  it("a member of a supplier company and a buyer company gets its own SUP- ids (own company disabled)", () => {
    const v = orderViewerOf(
      ctx({
        memberships: [
          { kind: "buyer", role: "owner", publicId: "BUY-2001" },
          { kind: "supplier", role: "owner", publicId: "SUP-1001" },
        ],
      }),
    );
    expect(v).toEqual({
      kind: "allowed",
      workspaceKey: "buyer:BUY-2001",
      ownSupplierIds: ["SUP-1001"],
    });
  });
});
