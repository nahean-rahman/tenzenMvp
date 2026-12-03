// ADR-010 item 9 (order-access, buyer identity, CTO D5; spec 05 §10; T4-F6): order surfaces (SORD-01/02, WF-049/050,
// AORD-02, ASHP-02, order notifications and order messages) show the supplier the buyer company's name, country and
// contact person from order creation, including on a Convert-to-order Draft (D7).
//
// REVIEW RULE: quotation surfaces stay anonymous (BR-RFQ-13; M3 security M-1; T3-37). Quotation DTO builders
// (supplier-quotations.ts, supplier-rfqs.ts, rfq-responses.ts, trade-notify.ts quotation notices) must NOT import this
// file; they keep using trade-access. Importing it there is a blocking review finding.
import type { DbOrTx } from "@tenzen/db";
import type { OrderReadVia } from "./order";

/** The order columns identity reads. */
export interface OrderIdentityRow {
  buyerCompanyId: string;
  /** The buyer user who placed / submitted the order (T4-02). */
  placedByUserId: string | null;
  /** The user who created the order (the buyer on M3 accept and D6; the supplier on D7 Convert to order). */
  createdById: string;
  inquiryId: string | null;
}

export interface OrderBuyerInfo {
  company: { id: string; name: string; country: string | null; businessType: string | null; memberSince: string | null };
  contact: { name: string; email: string | null; phone: string | null } | null;
}

/**
 * components/schemas/OrderBuyerInfo. `via` is the result of the order access check (orderReadVia), so a caller cannot
 * build it without having passed that check. **Contact source (contract SORD-02, CTO ruling 2 Dec 2026, T4-03):** only
 * `orders.placed_by_user_id` (the buyer who submitted the order, ORD-03, or accepted the quotation, BQT-06), and only
 * while that user is still a member of the buyer company (a former member's details are never shown). Null otherwise:
 * a Convert-to-order Draft before the buyer submits it (D7), or a user removed later. Never derived from
 * `created_by_id`, the inquiry's sender, the company owner or the company contact block.
 */
export async function orderBuyerIdentity(db: DbOrTx, via: OrderReadVia, order: OrderIdentityRow): Promise<OrderBuyerInfo | null> {
  void via; // every reader of the order may see it (D5); the parameter proves the access check ran
  const company = await db.buyerCompany.findFirst({
    where: { id: order.buyerCompanyId },
    select: {
      publicId: true,
      name: true,
      country: true,
      businessType: true,
      createdAt: true,
    },
  });
  if (!company) return null;

  const person = order.placedByUserId
    ? ((
        await db.membership.findFirst({
          where: { userId: order.placedByUserId, companyKind: "buyer", buyerCompanyId: order.buyerCompanyId },
          select: { user: { select: { name: true, email: true, phone: true } } },
        })
      )?.user ?? null)
    : null;
  const contact = person?.name ? { name: person.name, email: person.email ?? null, phone: person.phone ?? null } : null;

  return {
    company: {
      id: company.publicId,
      name: company.name,
      country: company.country ?? null,
      businessType: company.businessType ?? null,
      memberSince: company.createdAt.toISOString().slice(0, 10),
    },
    contact,
  };
}
