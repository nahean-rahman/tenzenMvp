// Who is looking at a gated discovery action (INQ-01 Send inquiry, SAVE-02/03 Save), decided on the server from the
// session and passed to the client islands. Hiding or disabling is only UX: INQ-01 and SAVE-* check the same keys on
// the server (`buyer.inquiries.write`, `account.saved.manage`). Pure and server-safe (type-only session import).
import { can } from "@tenzen/shared";
import type { SessionContext } from "@/server/session";

/**
 * - `guest`: no session. The action opens the auth prompt and resumes after sign-in (BR-AUTH-16).
 * - `allowed`: the caller may act. `workspaceKey` is the buyer workspace used for uploads; `ownSupplierIds` are the
 *   SUP- ids the caller belongs to (an inquiry to them is refused, D11d `self_action`).
 * - `denied`: signed in but not allowed (viewer role, supplier-only, staff, read-only "view as"); `reason` is shown
 *   with the disabled action.
 */
export type ActionViewer =
  | { kind: "guest" }
  | { kind: "allowed"; workspaceKey: string | null; ownSupplierIds: string[] }
  | { kind: "denied"; reason: string };

export const INQUIRY_REASONS = {
  impersonation: "You're viewing as another user. This view is read-only.",
  viewer: "Your buyer role is Viewer. Ask your company Owner for Manager access to send inquiries.",
  staff: "Staff accounts can't send inquiries. Sign in with a buyer account.",
  noBuyer: "Inquiries are sent from a buyer account. Set up a buyer account to contact suppliers.",
  ownCompany: "This is your own company. You can't send it an inquiry.",
} as const;

export const SAVE_REASONS = {
  impersonation: "You're viewing as another user. This view is read-only.",
  staff: "Staff accounts can't save items.",
  noBuyer: "Saving products and suppliers is part of a buyer account.",
} as const;

function ownSuppliers(ctx: SessionContext): string[] {
  return ctx.workspaces.flatMap((w) => (w.kind === "supplier" && w.companyId ? [w.companyId] : []));
}

function buyerWorkspaceKey(ctx: SessionContext): string | null {
  return ctx.workspaces.find((w) => w.kind === "buyer")?.key ?? null;
}

export const ORDER_REASONS = {
  impersonation: "You're viewing as another user. This view is read-only.",
  viewer: "Your buyer role is Viewer. Ask your company Owner for Manager access to request orders.",
  staff: "Staff accounts can't request orders. Sign in with a buyer account.",
  noBuyer:
    "Orders are requested from a buyer account. Set up a buyer account to order from suppliers.",
  ownCompany: "This is your own company. You can't order from it.",
} as const;

/** ORD-01 "Request order" `buyer.orders.place`: buyer Owner and Manager (CTO D6). */
export function orderViewerOf(ctx: SessionContext | null): ActionViewer {
  if (!ctx) return { kind: "guest" };
  if (ctx.impersonation) return { kind: "denied", reason: ORDER_REASONS.impersonation };
  if (can(ctx.principal, "buyer.orders.place")) {
    return {
      kind: "allowed",
      workspaceKey: buyerWorkspaceKey(ctx),
      ownSupplierIds: ownSuppliers(ctx),
    };
  }
  if (ctx.memberships.some((m) => m.companyKind === "buyer"))
    return { kind: "denied", reason: ORDER_REASONS.viewer };
  if (ctx.isStaff) return { kind: "denied", reason: ORDER_REASONS.staff };
  return { kind: "denied", reason: ORDER_REASONS.noBuyer };
}

/** INQ-01 `buyer.inquiries.write`: buyer Owner and Manager. */
export function inquiryViewerOf(ctx: SessionContext | null): ActionViewer {
  if (!ctx) return { kind: "guest" };
  if (ctx.impersonation) return { kind: "denied", reason: INQUIRY_REASONS.impersonation };
  if (can(ctx.principal, "buyer.inquiries.write")) {
    return {
      kind: "allowed",
      workspaceKey: buyerWorkspaceKey(ctx),
      ownSupplierIds: ownSuppliers(ctx),
    };
  }
  if (ctx.memberships.some((m) => m.companyKind === "buyer"))
    return { kind: "denied", reason: INQUIRY_REASONS.viewer };
  if (ctx.isStaff) return { kind: "denied", reason: INQUIRY_REASONS.staff };
  return { kind: "denied", reason: INQUIRY_REASONS.noBuyer };
}

/** SAVE-01..03 / RECV-02 `account.saved.manage`: buyer Owner, Manager and Viewer. */
export function saveViewerOf(ctx: SessionContext | null): ActionViewer {
  if (!ctx) return { kind: "guest" };
  if (ctx.impersonation) return { kind: "denied", reason: SAVE_REASONS.impersonation };
  if (can(ctx.principal, "account.saved.manage")) {
    return {
      kind: "allowed",
      workspaceKey: buyerWorkspaceKey(ctx),
      ownSupplierIds: ownSuppliers(ctx),
    };
  }
  if (ctx.isStaff) return { kind: "denied", reason: SAVE_REASONS.staff };
  return { kind: "denied", reason: SAVE_REASONS.noBuyer };
}
