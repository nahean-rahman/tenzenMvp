// BR-SUP-06 (B-25, approved D-31; FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS): members of a suspended supplier company can
// still sign in, but only active orders, shipments, disputes, finance and tickets stay writable. Everything else the
// company owns is read-only: no new or changed products, no quotations, no inquiry replies, no RFQ responses, and no
// company profile, team or verification changes.
//
// Where each area is enforced:
// - orders / shipments: order-access/order.ts `supplierOrderWriteAllowed` (from Accepted onward only, with B-90);
// - disputes, finance, tickets: never gated by supplier status;
// - quotations, inquiries, RFQ responses, saved replies, quotation templates, product submit: always refused while
//   suspended (the B-25 off-behaviour already refuses them, 403 `supplier_suspended`);
// - products, company profile, team and verification: refused here while the flag is on (403 `supplier_suspended`).
import type { SessionContext } from "../session";
import { getFlags } from "../flags";
import { forbidden } from "../http/errors";

/** Company areas BR-SUP-06 keeps writable for a suspended supplier. */
export const SUSPENDED_SUPPLIER_WRITABLE_AREAS = ["orders", "shipments", "disputes", "finance", "tickets"] as const;

/** Areas this gate refuses while the company is suspended and the flag is on. */
export type SuspendedReadOnlyArea = "products" | "company_profile" | "team" | "verification";

const MESSAGES: Record<SuspendedReadOnlyArea, string> = {
  products: "Your company is suspended, so products can't be added or changed.",
  company_profile: "Your company is suspended, so the company profile can't be changed.",
  team: "Your company is suspended, so the team can't be changed.",
  verification: "Your company is suspended, so verification documents can't be changed.",
};

/**
 * 403 `supplier_suspended` when the caller's supplier company is suspended and FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS
 * is on. The company status comes from the session's membership (read per request).
 */
export async function assertSuspendedSupplierMayWrite(ctx: SessionContext, area: SuspendedReadOnlyArea): Promise<void> {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m || m.companyStatus !== "suspended") return;
  if (!(await getFlags()).FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS) return;
  throw forbidden("supplier_suspended", MESSAGES[area]);
}
